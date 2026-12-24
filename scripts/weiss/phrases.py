"""Count written texture and bar endings in the CC0 ECOLM II Haslemere selection."""

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path
from typing import NamedTuple

from extract import ATTACK, DIVISION, SHA256, WORD, extract, selected


class Frame(NamedTuple):
    flag: str
    upper: tuple
    bass: str

    @property
    def width(self):
        return len(self.upper) + bool(self.bass)


def read_bars(body):
    """Keep all delimiters so a rejected last bar never promotes the previous one."""
    flag = meter = ""
    frames = []
    started = rejected = False
    for token in WORD.finditer(body):
        word = token[0]
        if word.startswith("{") or word == "}":
            # Titles precede the first attack. Layout breaks carry no pitches.
            # Drop entire annotated bars, even when the editor omitted '?'.
            if started and word not in ("{^}", "{>}"):
                rejected = True
                flag = ""
            continue
        if word in ("|", "||"):
            usable = not rejected and any(f.width for f in frames)
            yield word, meter, frames if usable else []
            frames = []
            rejected = False
            continue
        if DIVISION.fullmatch(word):
            meter = word
            flag = ""
            continue
        started = True
        match = ATTACK.fullmatch(word)
        if not match:
            rejected = True
            flag = ""
            continue
        upper = match["upper"]
        if len(set(upper[1::2])) != len(upper[1::2]):
            rejected = True
        if word[0] in "WHQEST":
            flag = word[:2] if word[1:2] == "." else word[0]
        if not flag:
            rejected = True
        positions = tuple(sorted(zip(upper[1::2], upper[::2])))
        frames.append(Frame(flag, positions, word.partition("X")[2]))
    if frames:
        raise ValueError("Missing final barline")


def texture(frames):
    sounding = [f for f in frames if f.width]
    bass = [f.bass for f in sounding if f.bass]
    # The numeric signs and slash counts identify courses. A change of
    # fret on the same diapason does not count as a change of course.
    courses = [b if b.isdigit() else b[1:] for b in bass]
    return Counter(
        bars=1,
        attacks=len(sounding),
        single=sum(f.width == 1 for f in sounding),
        bassOnly=sum(bool(f.bass) and not f.upper for f in sounding),
        bassWithUpper=sum(bool(f.bass and f.upper) for f in sounding),
        endingsWithChord=int(sounding[-1].width > 1),
        endingsWithBass=int(bool(sounding[-1].bass)),
        bassMoves=sum(a != b for a, b in zip(courses, courses[1:])),
        bassTransitions=len(courses[1:]),
    )


def summarize(pieces):
    groups = {kind: Counter() for kind in ("ordinary", "section", "final", "all")}
    counts = Counter(
        pieces=0,
        repeatedBars=0,
        changedBassReturns=0,
        excludedBars=0,
        ornamentComments=0,
        uncertainOrnamentComments=0,
    )
    for item in pieces:
        extract(*item)  # Apply the placement trainer's tuning and header checks.
        body = item[-1].partition("}")[2]
        counts["pieces"] += 1
        for token in WORD.finditer(body):
            if token[0].startswith("{") and "ornament" in token[0].lower():
                counts["ornamentComments"] += 1
                counts["uncertainOrnamentComments"] += int("?" in token[0])

        first = {}
        bars = list(read_bars(body))
        for pos, (delimiter, meter, frames) in enumerate(bars):
            if not frames:
                counts["excludedBars"] += 1
                continue
            if pos == len(bars) - 1:
                group = "final"
            else:
                group = "section" if delimiter == "||" else "ordinary"
            observation = texture(frames)
            groups[group].update(observation)
            groups["all"].update(observation)

            # Include every slot, even rests. Avoid matching all-bass bars
            # to each other on the strength of their rhythm alone.
            if any(f.upper for f in frames):
                signature = (meter, tuple((f.flag, f.upper) for f in frames))
                bass = tuple(f.bass for f in frames)
                if signature in first:
                    counts["repeatedBars"] += 1
                    counts["changedBassReturns"] += int(bass != first[signature])
                else:
                    first[signature] = bass
    return {**counts, "ornaments": None, **groups}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dump", type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    data = args.dump.read_bytes()
    if hashlib.sha256(data).hexdigest() != SHA256:
        parser.error("Wrong SHA-256 for the pinned ECOLM II database")
    result = summarize(selected(data.decode("utf-8").split("\n")))
    literal = re.sub(r'"(\w+)":', r"\1:", json.dumps(result, indent=2))
    literal = re.sub(r"\n(?= *})", ",\n", literal)
    output = (
        "// Generated from CC0 ECOLM II by scripts/weiss/phrases.py. Written barlines only.\n"
        f"export const weissPhrases = {literal} as const;\n"
    )
    target = Path(__file__).resolve().parents[2] / "src/lib/weiss-phrases.ts"
    if args.check:
        if target.read_text() != output:
            parser.error("Weiss phrase data differs from the checked-in counts")
    else:
        target.write_text(output)


if __name__ == "__main__":
    main()
