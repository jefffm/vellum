#!/usr/bin/env python3
"""Music21-backed theory helper for Vellum.

Subcommands read MusicXML from stdin and write JSON to stdout.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from dataclasses import dataclass
from fractions import Fraction
from itertools import combinations
from typing import Any, Iterable

try:
    from music21 import chord, converter, interval, key, meter, note, roman, stream
except Exception as exc:  # pragma: no cover - exercised when music21 is unavailable
    print(json.dumps({"error": f"music21 is required: {exc}"}), file=sys.stderr)
    sys.exit(2)


@dataclass(frozen=True)
class TimedPitch:
    pitch: Any
    bar: int
    beat: float
    voice: str
    start: Fraction
    end: Fraction
    tied_forward: bool


def main() -> int:
    parser = argparse.ArgumentParser(description="Vellum music21 theory engine")
    subcommands = parser.add_subparsers(dest="command", required=True)
    subcommands.add_parser("chordify", help="Reduce MusicXML to chord-per-beat sonorities")
    subcommands.add_parser("analyze", help="Analyze key, voice ranges, and Roman numerals")
    subcommands.add_parser("lint", help="Check basic voice-leading rules")

    args = parser.parse_args()

    try:
        score = parse_stdin_score()
        if args.command == "chordify":
            print_json(chordify(score))
        elif args.command == "analyze":
            print_json(analyze(score))
        elif args.command == "lint":
            print_json(lint(score))
        else:  # pragma: no cover - argparse prevents this
            raise ValueError(f"Unknown command: {args.command}")
        return 0
    except Exception as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        return 1


def parse_stdin_score() -> stream.Score:
    source = sys.stdin.read()
    if not source.strip():
        raise ValueError("No MusicXML input on stdin")
    try:
        parsed = converter.parseData(source, format="musicxml")
    except Exception as exc:
        raise ValueError(f"Invalid MusicXML: {exc}") from exc
    if not isinstance(parsed, stream.Score):
        parsed = parsed.makeNotation(inPlace=False)
    return parsed


def chordify(score: stream.Score) -> dict[str, Any]:
    return {"chords": [chord_summary(ch) for ch in iter_chords(score)]}


def analyze(score: stream.Score) -> dict[str, Any]:
    analyzed_key = safe_analyze_key(score)
    return {
        "key": format_key(analyzed_key) if analyzed_key else "unknown",
        "confidence": key_confidence(analyzed_key) if analyzed_key else None,
        "timeSignature": first_time_signature(score),
        "voices": voice_ranges(score),
        "events": list(source_events(score)),
        "chords": [roman_summary(ch, analyzed_key) for ch in iter_chords(score)],
    }


def scientific_pitch(pitch: Any) -> str:
    # music21 spells flats with a dash. Convert the name separately from the octave.
    return pitch.name.replace("-", "b") + str(pitch.octave)


def beat_number(element: Any) -> float:
    beat = float(element.beat)
    return beat if math.isfinite(beat) else float(element.offset) + 1


def voice_id(element: Any) -> str:
    site = element.activeSite
    return str(site.id) if isinstance(site, stream.Voice) else "1"


def source_events(score: stream.Score) -> Iterable[dict[str, Any]]:
    for index, part in enumerate(score.parts):
        name = part_name(part, index)
        for event in part.recurse().notesAndRests:
            measure = event.getContextByClass(stream.Measure)
            timing = {
                "part": name,
                "partIndex": index,
                "voice": voice_id(event),
                "bar": measure_number(event),
                "beat": beat_number(event),
                "onset": float(event.getOffsetInHierarchy(measure) if measure else event.offset),
                "duration": float(event.duration.quarterLength),
            }
            if event.isRest:
                yield {**timing, "type": "rest"}
                continue
            # A tie belongs to an individual chord member, not to the whole chord.
            for member in (event.notes if isinstance(event, chord.Chord) else [event]):
                if isinstance(member, note.Note):
                    item = {**timing, "type": "note", "pitch": scientific_pitch(member.pitch)}
                    if member.tie:
                        item["tie"] = member.tie.type
                    yield item


def sounding_pairs(upper: list[TimedPitch], lower: list[TimedPitch]) -> Iterable[tuple[TimedPitch, TimedPitch]]:
    """Walk overlapping sounding intervals. A sustained note may span several attacks."""
    i = j = 0
    while i < len(upper) and j < len(lower):
        up, lo = upper[i], lower[j]
        if max(up.start, lo.start) < min(up.end, lo.end):
            yield up, lo
        if up.end <= lo.end:
            i += 1
        if lo.end <= up.end:
            j += 1


def lint(score: stream.Score) -> dict[str, Any]:
    voices = extract_voice_lines(score)
    analyzed_key = safe_analyze_key(score)
    violations: list[dict[str, Any]] = []

    for upper_index, lower_index in combinations(range(len(voices)), 2):
        upper = voices[upper_index]
        lower = voices[lower_index]
        previous = None
        for up, lo in sounding_pairs(upper, lower):
            attack = max(up, lo, key=lambda event: event.start)
            if lo.pitch.ps > up.pitch.ps:
                violations.append(violation(attack, "voice_crossing", f"{lo.voice} crosses above {up.voice}", [up.voice, lo.voice]))

            if upper_index < len(voices) - 2 and lower_index == upper_index + 1:
                semitones = abs(up.pitch.ps - lo.pitch.ps)
                if semitones > 12:
                    violations.append(
                        violation(attack, "spacing", f"Spacing between {up.voice} and {lo.voice} exceeds an octave", [up.voice, lo.voice])
                    )

            if previous is None or min(previous[0].end, previous[1].end) != attack.start:
                previous = (up, lo)
                continue
            start_upper, start_lower = previous
            end_upper, end_lower = previous = (up, lo)
            start_interval = harmonic_interval(start_upper, start_lower)
            end_interval = harmonic_interval(end_upper, end_lower)
            motion = motion_direction(start_upper.pitch.ps, end_upper.pitch.ps) * motion_direction(start_lower.pitch.ps, end_lower.pitch.ps)

            if motion > 0 and is_perfect_fifth(start_interval) and is_perfect_fifth(end_interval):
                violations.append(
                    violation(end_upper, "parallel_fifths", f"Parallel fifths between {start_upper.voice} and {start_lower.voice}", [start_upper.voice, start_lower.voice])
                )

            if motion > 0 and is_octave(start_interval) and is_octave(end_interval):
                violations.append(
                    violation(end_upper, "parallel_octaves", f"Parallel octaves between {start_upper.voice} and {start_lower.voice}", [start_upper.voice, start_lower.voice])
                )

            if motion > 0 and (is_octave(end_interval) or is_perfect_fifth(end_interval)):
                upper_leap = abs(end_upper.pitch.ps - start_upper.pitch.ps)
                if upper_leap > 2 and not (is_octave(start_interval) or is_perfect_fifth(start_interval)):
                    violations.append(
                        violation(end_upper, "direct_octaves", f"Similar motion into a perfect interval between {start_upper.voice} and {start_lower.voice}", [start_upper.voice, start_lower.voice])
                    )

    if analyzed_key is not None:
        for voice_line in voices:
            violations.extend(unresolved_leading_tones(voice_line, analyzed_key))

    return {"violations": dedupe_violations(violations)}


def iter_chords(score: stream.Score) -> Iterable[chord.Chord]:
    chordified = score.chordify()
    for ch in chordified.recurse().getElementsByClass(chord.Chord):
        if ch.pitches:
            yield ch


def chord_summary(ch: chord.Chord) -> dict[str, Any]:
    return {
        "bar": measure_number(ch),
        "beat": beat_number(ch),
        "pitches": [scientific_pitch(p) for p in ch.pitches],
        "name": chord_name(ch),
        "duration": float(ch.duration.quarterLength),
    }


def roman_summary(ch: chord.Chord, analyzed_key: key.Key | None) -> dict[str, Any]:
    try:
        rn = roman.romanNumeralFromChord(ch, analyzed_key)
        figure = rn.figure
    except Exception:
        figure = None

    return {
        **chord_summary(ch),
        "roman": figure,
        "notes": [p.name.replace("-", "b") for p in ch.pitches],
    }


def chord_name(ch: chord.Chord) -> str:
    root = ch.root()
    if root is None:
        return ch.commonName
    name = root.name.replace("-", "b")
    if ch.isMajorTriad():
        return f"{name} major"
    if ch.isMinorTriad():
        return f"{name} minor"
    if ch.isDiminishedTriad():
        return f"{name} diminished"
    if ch.isAugmentedTriad():
        return f"{name} augmented"
    if ch.isDominantSeventh():
        return f"{name} dominant seventh"
    return ch.commonName


def measure_number(element: Any) -> int:
    number = getattr(element, "measureNumber", None)
    if number is not None:
        return int(number)
    measure = element.getContextByClass(stream.Measure)
    return int(getattr(measure, "measureNumber", 0) or 0)


def format_key(analyzed_key: key.Key) -> str:
    return f"{analyzed_key.tonic.name.replace('-', 'b')} {analyzed_key.mode}"


def key_confidence(analyzed_key: key.Key) -> float | None:
    confidence = getattr(analyzed_key, "correlationCoefficient", None)
    return float(confidence) if confidence is not None else None


def first_time_signature(score: stream.Score) -> str:
    signatures = score.recurse().getElementsByClass(meter.TimeSignature)
    if len(signatures) == 0:
        return "unknown"
    return signatures[0].ratioString


def voice_ranges(score: stream.Score) -> list[dict[str, str]]:
    result: list[dict[str, str]] = []
    for index, part in enumerate(score.parts):
        pitches = [p for n in part.recurse().notes for p in n.pitches]
        if not pitches:
            continue
        lowest = min(pitches, key=lambda p: p.ps)
        highest = max(pitches, key=lambda p: p.ps)
        result.append({"name": part_name(part, index), "lowest": scientific_pitch(lowest), "highest": scientific_pitch(highest)})
    return result


def extract_voice_lines(score: stream.Score) -> list[list[TimedPitch]]:
    lines: list[list[TimedPitch]] = []
    for index, part in enumerate(score.parts):
        name = part_name(part, index)
        voices: dict[str, list[TimedPitch]] = {}
        for n in part.recurse().notes:
            if not n.pitches or n.duration.quarterLength == 0:
                continue
            voice = voice_id(n)
            label = f"{name} ({voice})" if isinstance(n.activeSite, stream.Voice) else name
            start = Fraction(n.getOffsetInHierarchy(score))
            end = start + Fraction(n.duration.quarterLength)
            selected = max(n.notes, key=lambda member: member.pitch.ps) if isinstance(n, chord.Chord) else n
            voices.setdefault(voice, []).append(TimedPitch(
                selected.pitch, measure_number(n), beat_number(n), label, start, end,
                bool(selected.tie and selected.tie.type in {"start", "continue"}),
            ))
        lines.extend(voices.values())
    return lines


def part_name(part: stream.Part, index: int) -> str:
    return str(part.partName or part.partAbbreviation or part.id or f"Voice {index + 1}")


def harmonic_interval(upper: TimedPitch, lower: TimedPitch) -> interval.Interval:
    return interval.Interval(noteStart=lower.pitch, noteEnd=upper.pitch)


def is_perfect_fifth(ivl: interval.Interval) -> bool:
    return ivl.simpleName == "P5"


def is_octave(ivl: interval.Interval) -> bool:
    return ivl.simpleName in {"P1", "P8"}


def motion_direction(start: float, end: float) -> int:
    if end > start:
        return 1
    if end < start:
        return -1
    return 0


def violation(source: TimedPitch, violation_type: str, description: str, voices: list[str]) -> dict[str, Any]:
    return {"bar": source.bar, "beat": source.beat, "type": violation_type, "description": description, "voices": voices}


def safe_analyze_key(score: stream.Score) -> key.Key | None:
    try:
        return score.analyze("key")
    except Exception:
        return None


def unresolved_leading_tones(line: list[TimedPitch], analyzed_key: key.Key) -> list[dict[str, Any]]:
    leading_pitch = analyzed_key.pitchFromDegree(7).pitchClass
    result: list[dict[str, Any]] = []
    for current, following in zip(line, line[1:]):
        if current.tied_forward or current.end != following.start:
            continue
        if current.pitch.pitchClass == leading_pitch and following.pitch.ps - current.pitch.ps not in (1, 2):
            result.append(
                violation(
                    following,
                    "unresolved_leading_tone",
                    f"Leading tone {scientific_pitch(current.pitch)} in {current.voice} does not resolve upward",
                    [current.voice],
                )
            )
    return result


def dedupe_violations(violations: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen: set[tuple[Any, ...]] = set()
    result: list[dict[str, Any]] = []
    for item in violations:
        key_tuple = (item["bar"], item["beat"], item["type"], item["description"], tuple(item["voices"]))
        if key_tuple not in seen:
            seen.add(key_tuple)
            result.append(item)
    return result


def print_json(value: dict[str, Any]) -> None:
    print(json.dumps(value, separators=(",", ":")))


if __name__ == "__main__":
    sys.exit(main())
