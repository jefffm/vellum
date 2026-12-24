import { describe, expect, it } from "vitest";
import type { HandNote, LeftFinger } from "./lute-hands.js";
import { enumerateLeft, leftTransition } from "./lute-left.js";

const open: HandNote = { pitch: "F4", course: 1, fret: 0 };
const high: HandNote = { pitch: "G4", course: 1, fret: 2 };
const low: HandNote = { pitch: "B3", course: 3, fret: 2 };
const middle: HandNote = { pitch: "F4", course: 2, fret: 3 };

function shape(note: HandNote, left?: LeftFinger) {
  return enumerateLeft([{ ...note, left }])[0];
}

describe("lute left hand", () => {
  it("keeps open courses unassigned and rejects contradictory pins", () => {
    const shapes = enumerateLeft([open]);
    expect(shapes).toHaveLength(1);
    expect(shapes[0].fingers).toEqual([undefined]);
    expect(shapes[0].position).toBeUndefined();
    expect(enumerateLeft([{ ...open, left: 1 }])).toEqual([]);
    expect(enumerateLeft([open, high])).toEqual([]);
  });

  it("retains finger choices for phrase planning and respects increasing fret order", () => {
    expect(
      enumerateLeft([high])
        .map((s) => s.fingers[0])
        .sort()
    ).toEqual([1, 2, 3, 4]);
    const shapes = enumerateLeft([
      middle,
      { ...high, left: 2 },
      { ...open, course: 4, pitch: "F3" },
    ]);
    expect(shapes.map((s) => s.fingers)).toEqual([
      [3, 2, undefined],
      [4, 2, undefined],
    ]);
    expect(shapes[0].position).toBe(1);
    expect(
      enumerateLeft([
        { ...high, left: 3 },
        { ...middle, left: 2 },
      ])
    ).toEqual([]);
  });

  it("offers a minimal partial barré under a higher stop without requiring one", () => {
    const shapes = enumerateLeft([high, middle, low]);
    expect(shapes[0].barre).toBeUndefined();
    const barred = shapes.find((s) => s.barre?.finger === 1);
    expect(barred?.barre).toEqual({ from: 1, to: 3, fret: 2, finger: 1 });
    expect(barred?.fingers).toEqual([1, 2, 1]);
    expect(
      enumerateLeft([
        { ...high, left: 2 },
        { ...low, left: 2 },
      ])[0].barre?.finger
    ).toBe(2);
  });

  it("never covers a lower stop or open course with a barré", () => {
    for (const fret of [0, 1]) {
      const between = { course: 2, fret, pitch: fret ? "Eb4" : "D4" };
      const shapes = enumerateLeft([low, between, high]);
      expect(shapes.length).toBeGreaterThan(0);
      expect(shapes.every((s) => !s.barre)).toBe(true);
      expect(enumerateLeft([{ ...low, left: 2 }, between, { ...high, left: 2 }])).toEqual([]);
    }
  });

  it("prices blocked ornament fingers without vetoing the player's choice", () => {
    const trill = { ...high, ornament: "trill" };
    expect(shape(trill, 4).cost[0]).toBeGreaterThan(shape(trill, 2).cost[0]);
    const mordent = { ...high, ornament: "mordent" };
    expect(shape(mordent, 1).cost[0]).toBeGreaterThan(shape(mordent, 2).cost[0]);
  });

  it("costs a substitution on the same held course and rejects a blocked swap", () => {
    expect(leftTransition(shape(high, 1), shape(high, 2), [[0, 0]], false)?.[0]).toBe(1);
    expect(leftTransition(shape(high, 1), shape(low, 1), [[0, 0]], false)).toBeUndefined();
    const first = enumerateLeft([
      { ...low, left: 1 },
      { ...high, left: 2 },
    ])[0];
    const swap = enumerateLeft([
      { ...low, left: 2 },
      { ...high, left: 1 },
    ])[0];
    expect(
      leftTransition(
        first,
        swap,
        [
          [0, 0],
          [1, 1],
        ],
        false
      )
    ).toBeUndefined();
    const shift = enumerateLeft([
      { ...low, left: 2 },
      { ...high, left: 3 },
    ])[0];
    expect(
      leftTransition(
        first,
        shift,
        [
          [0, 0],
          [1, 1],
        ],
        false
      )?.[0]
    ).toBe(2);
  });

  it("measures position and finger movement in frets and courses", () => {
    expect(leftTransition(shape(high, 2), shape(middle, 2), [], false)).toEqual([0, 1, 1, 1]);
    expect(leftTransition(shape(open), shape(high, 1), [], false)).toEqual([0, 0, 0, 0]);
  });

  it("requires a realizable hammer or pull for explicit left-hand slurs", () => {
    const upper = { ...high, fret: 3, pitch: "Ab4" };
    expect(leftTransition(shape(open), shape(high, 2), [], true)).toBeDefined();
    expect(leftTransition(shape(high, 2), shape(open), [], true)).toBeDefined();
    expect(leftTransition(shape(upper, 3), shape(high, 2), [], true)).toBeDefined();
    expect(leftTransition(shape(high, 2), shape(upper, 2), [], true)).toBeUndefined();
    expect(leftTransition(shape(high, 2), shape(upper, 1), [], true)).toBeUndefined();
    expect(leftTransition(shape(high, 2), shape(middle, 3), [], true)).toBeUndefined();
    expect(leftTransition(shape(high, 2), shape(middle, 3), [], false)).toBeDefined();
  });
});
