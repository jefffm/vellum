import { describe, expect, it } from "vitest";
import { loadBrowserProfile } from "./browser-profiles.js";
import type { HandNote, RightFinger } from "./lute-hands.js";
import { enumerateRight, rightTransition } from "./lute-right.js";

const notes: HandNote[] = loadBrowserProfile("baroque-lute-13").tuning!.map((open) => ({
  course: open.course!,
  fret: 0,
  pitch: open.note,
}));
const [treble, second, third, fourth, fifth] = notes;
const lowest = notes[notes.length - 1];

function pluck(note: HandNote, right: RightFinger) {
  return enumerateRight([{ ...note, right }], [], "together", false, false)[0];
}

describe("13-course lute right hand", () => {
  it("follows a high bass, varies melody accent and keeps alternatives available", () => {
    const chord: HandNote[] = [
      { ...treble, role: "melody" },
      { ...second, role: "bass" },
    ];
    const strong = enumerateRight(chord, [], "together", true, false);
    expect(strong[0].fingers).toEqual(["m", "p"]);
    expect(strong.every((shape) => new Set(shape.fingers).size === chord.length)).toBe(true);
    expect(enumerateRight(chord, [], "together", false, false)[0].fingers).toEqual(["i", "p"]);
    expect(enumerateRight([chord[1]], [], "together", false, false)[0].fingers).toEqual(["p"]);
    expect(enumerateRight([lowest], [], "together", false, false)[0].fingers).toEqual(["p"]);
    expect(pluck(chord[1], "a").fingers).toEqual(["a"]);
  });

  it("keeps simultaneous fingers distinct and orders them by course, independently of input order", () => {
    const chord = [second, lowest, third, treble];
    expect(enumerateRight(chord, [], "together", true, false)[0].fingers).toEqual([
      "m",
      "p",
      "i",
      "a",
    ]);
    expect(enumerateRight([...chord, fourth], [], "together", true, false)).toEqual([]);
    const sustained = enumerateRight([...chord, fourth], [4], "together", true, false);
    expect(sustained[0].fingers).toEqual(["m", "p", "i", "a", undefined]);
  });

  it("never plucks held or slurred continuations, including conflicting explicit locks", () => {
    const locked: HandNote = { ...treble, right: "m" };
    const slur = enumerateRight([treble], [], "together", false, true);
    expect(slur[0].fingers).toEqual([undefined]);
    expect(rightTransition(pluck(treble, "m"), slur[0]).every((cost) => cost === 0)).toBe(true);
    expect(enumerateRight([locked], [], "together", false, true)).toEqual([]);
    expect(enumerateRight([locked], [0], "together", false, false)).toEqual([]);
    expect(enumerateRight([treble, second], [], "together", false, true)).toEqual([]);
  });

  it("only allows finger reuse within a requested spread and keeps the requested order", () => {
    const locked: HandNote[] = [fifth, fourth, third, treble, second].map((note) => ({
      ...note,
      right: "i",
    }));
    expect(enumerateRight(locked, [], "together", true, false)).toEqual([]);
    const [roll] = enumerateRight(locked, [], "roll", true, false);
    const [broken] = enumerateRight(locked, [], "broken", true, false);
    for (const shape of [roll, broken]) {
      expect(shape.notes).toEqual(locked);
      expect(shape.fingers).toEqual(locked.map((note) => note.right));
    }
    expect(roll.attack).toBe("roll");
    expect(broken.attack).toBe("broken");
    expect(broken.cost[3]).toBe(locked.length - 1);
    expect(roll.cost[3]).toBe(0);
  });

  it("counts repeated treble fingers, awkward crossings and thumb travel separately", () => {
    const index = pluck(second, "i");
    const middle = pluck(treble, "m");
    expect(rightTransition(index, middle)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(rightTransition(index, index)).toEqual([0, 0, 0, 1, 0, 0, 0]);
    expect(rightTransition(pluck(second, "m"), pluck(treble, "i"))).toEqual([0, 0, 0, 0, 1, 0, 0]);
    const from = pluck(lowest, "p");
    const to = pluck(fifth, "p");
    expect(rightTransition(from, to)).toEqual([0, 0, 0, 0, 0, 0, lowest.course - fifth.course]);
  });

  it("keeps one best interior per spread boundary and measures travel between its thumb attacks", () => {
    const spread = notes.map((note) => ({ ...note }));
    spread[1].right = "p";
    spread[4].right = "p";
    const choices = enumerateRight(spread, [], "broken", false, false);
    const boundaries = choices.map(({ fingers }) =>
      [fingers[0], fingers.at(-1), fingers.indexOf("p"), fingers.lastIndexOf("p")].join("/")
    );
    expect(new Set(boundaries).size).toBe(choices.length);
    const middle = choices.find(
      ({ fingers }) => fingers.indexOf("p") === 1 && fingers.lastIndexOf("p") === 4
    )!;
    expect(middle.cost[6]).toBe(fifth.course - second.course);
    expect(rightTransition(pluck(lowest, "p"), middle)[6]).toBe(lowest.course - second.course);
    expect(rightTransition(middle, pluck(lowest, "p"))[6]).toBe(lowest.course - fifth.course);
  });
});
