"""Pipe observations from ECOLM II's CC0 database to the local trainer.

Source: https://github.com/DILewis/ECOLM2/tree/825c1a7ad3138216f2757ea6538ef6bbd1e31b38
Credit Tim Crawford, Michael Gale and David Lewis. Keep only trained aggregates.
"""

import argparse
import hashlib
import json
import re
import sys
from pathlib import Path
from xml.etree import ElementTree

SHA256 = "e108ef0f2fe1bf302c45ba79a834f2bec3e06a7afe1f2a7632b13e83642f2d8f"

# Read only the pinned dump's literal INSERT values. Never run any SQL.
FIELD = re.compile(r"'((?:[^'\\]|\\.)*)'|(-?\d+|NULL)")


def rows(lines, table):
    prefix = f"INSERT INTO `{table}` VALUES "
    for line in lines:
        if not line.startswith(prefix):
            continue
        pos = len(prefix)
        while line[pos] == "(":
            row = []
            pos += 1
            while True:
                match = FIELD.match(line, pos)
                if not match:
                    raise ValueError(f"Invalid {table} field")
                row.append(match[1] if match[1] is not None else match[2])
                pos = match.end()
                separator = line[pos]
                pos += 1
                if separator == ")":
                    break
                if separator != ",":
                    raise ValueError(f"Invalid {table} separator")
            yield row
            if line[pos] == ";":
                break
            if not line.startswith(",(", pos):
                raise ValueError(f"Invalid {table} row")
            pos += 1


def selected(lines):
    # The Haslemere manuscript includes other composers and conflicting titles.
    # The 'weiss' rhythm font in the header says nothing about authorship.
    confidence = {
        row[1]: row[4]
        for row in rows(lines, "Piece_People")
        if row[2] == "128"  # Silvius Leopold Weiss in People
        and row[3] == "Composer"
        and row[4] in ("Confident", "Probable")
    }
    keys = {
        row[0]: row[6]
        for row in rows(lines, "Pieces")
        if row[0] in confidence and row[1] == "99" and row[8] == "French"
    }
    editions = {
        edition: piece
        for _, piece, edition in rows(lines, "Piece_Editions")
        if piece in keys
    }
    latest = {}
    for row in rows(lines, "Edition_Texts"):
        piece = editions.get(row[1])
        if piece is None or row[4] != "TabCode" or row[7] != "0":
            continue
        # Piece 319 has two non-replaced editions. Use the most recently dated.
        if piece not in latest or row[2] > latest[piece][2]:
            latest[piece] = row
    if len(confidence) != 34 or not (confidence.keys() == keys.keys() == latest.keys()):
        raise ValueError("Expected the 34 probable or confident Haslemere attributions")
    for piece in sorted(latest, key=int):
        row = latest[piece]
        # The only MySQL escapes in these selected TabCode fields are newlines.
        text = row[9].replace(r"\n", "\n")
        if "\\" in text:
            raise ValueError(f"Unexpected escape in piece {piece}")
        yield int(piece), keys[piece], confidence[piece], int(row[0]), text


FRETS = "abcdefghikl"
# Only the word forms present in this source. A flag alone is a rest.
# Validate the whole bass suffix as well, even though we train on courses 1–6.
ATTACK = re.compile(
    rf"(?:[WHQEST]\.?)?(?P<upper>(?:[{FRETS}][1-6])*)"
    rf"(?:X(?:[{FRETS}]/{{0,3}}|[456]))?"
)
DIVISION = re.compile(r"\|\|?|M(?:\((?:C/?|\d+(?::\d+)?)\)|\d+:\d+)")
WORD = re.compile(r"\{[^{}]*\}?|\}|[^{}\s]+")


def extract(piece, key, confidence, edition, text):
    """Count discarded words, not resets. Rests and bass-only attacks are valid."""
    header, end, body = text.partition("}")
    if not end or not header.startswith("{<rules>") or "<rules>" in body:
        raise ValueError(f"Missing or changing rules in piece {piece}")
    rules = ElementTree.fromstring(header[1:])
    if (
        rules.findtext("tuning_named") != "baroque"
        or rules.findtext("pitch") != "65"
        or not re.fullmatch(
            r"\(-[1-9]\d*(?:\s+-[1-9]\d*){6}\)", rules.findtext("bass_tuning", "")
        )
    ):
        raise ValueError(f"Unexpected 13-course tuning in piece {piece}")

    events = []
    discarded = 0
    previous_attack = False
    for match in WORD.finditer(body):
        word = match[0]
        if word.startswith("{") or word == "}":
            # A '?' annotation qualifies the preceding word. An unclosed
            # comment consumes through the next opening brace (351) or EOF
            # (430, 506). Never reinterpret words inside it as positions.
            if "?" in word and previous_attack:
                events[-1] = None
                discarded += 1
            elif "?" in word or word == "}" or not word.endswith("}"):
                if events and events[-1] is not None:
                    events.append(None)
            previous_attack = False
            continue

        previous_attack = False
        if DIVISION.fullmatch(word):
            continue
        attack = ATTACK.fullmatch(word)
        if not attack:
            # Do not salvage a plausible prefix from a malformed word.
            discarded += 1
            events.append(None)
            continue
        upper = attack["upper"]
        if not upper:  # Rest or bass-only attack
            events.append(None)
            continue
        positions = [
            (int(course), FRETS.index(fret))
            for fret, course in zip(upper[::2], upper[1::2])
        ]
        if len({course for course, _ in positions}) != len(positions):
            discarded += 1
            events.append(None)
            continue
        events.append(positions)
        previous_attack = True

    return {
        "id": piece,
        "key": key,
        "confidence": confidence,
        "editionText": edition,
        "discarded": discarded,
        "events": events,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("dump", type=Path)
    args = parser.parse_args()
    data = args.dump.read_bytes()
    if hashlib.sha256(data).hexdigest() != SHA256:
        parser.error("Wrong SHA-256 for the pinned ECOLM II database")
    works = [extract(*item) for item in selected(data.decode("utf-8").split("\n"))]
    json.dump(works, sys.stdout, separators=(",", ":"))


if __name__ == "__main__":
    main()
