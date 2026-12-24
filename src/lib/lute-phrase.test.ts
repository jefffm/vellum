import { Value } from "@sinclair/typebox/value";
import { describe, expect, it } from "vitest";
import { engrave, EngraveValidationError } from "../server/lib/engrave.js";
import {
  EngraveParamsSchema,
  EngraveResultSchema,
  type EngraveMusicEvent,
  type EngraveParams,
  type PositionNote,
} from "./engrave-schema.js";

// Isolated grip, hold and motion diagnostics, independent of repertoire.
const lute = { instrument: "baroque-lute-13", template: "french-tab" };
const stop = (course: number, fret: number): PositionNote => ({
  type: "note",
  input: "position",
  course,
  fret,
  duration: "4",
});
function plan(...events: EngraveMusicEvent[]) {
  return engrave({ ...lute, bars: [{ events }] }).fingering!;
}

describe("13-course hand planning through engrave", () => {
  it("retains source IDs and accepts exact arrangement durations", () => {
    const result = engrave({
      ...lute,
      bars: [
        {
          events: [
            { ...stop(1, 0), duration: "4*1/3", event_id: "attack.a", measure_id: "bar.a" },
            { type: "rest", duration: "128" },
          ],
        },
      ],
    });
    expect(result.fingering).toHaveLength(2);
    expect(result.source).toContain('data-arrangement-event-id . "attack.a"');
    expect(result.source).toContain('data-measure-id . "bar.a"');
    expect(result.source).toContain("f'4*1/3 \\1");
  });

  it("uses a later locked course to choose a pitch-only tie across bars", () => {
    const params: EngraveParams = {
      ...lute,
      fingering: "study",
      bars: [
        { events: [{ type: "note", input: "pitch", pitch: "F4", duration: "1", tie: true }] },
        // The pinned pluck disambiguates which member of the unison is tied.
        {
          events: [
            {
              type: "chord",
              duration: "1",
              positions: [
                { input: "position", course: 1, fret: 0, right: "m" },
                { input: "position", course: 2, fret: 3, left: 2 },
              ],
            },
          ],
        },
      ],
    };
    const result = engrave(params);
    expect(Value.Check(EngraveResultSchema, result)).toBe(true);
    const [before, after] = result.fingering!;
    expect(before.notes[0]).toMatchObject({ course: 2, fret: 3, left: 2 });
    expect(after.notes[0].right).toBe("m");
    expect(after.notes[1]).toMatchObject({ held: true, left: 2 });
    expect(after.notes[1].right).toBeUndefined();
    expect(result.source).toMatch(/f'1~\s*\\2/);
  });

  it("uses a stopped bass only when required to keep a later pinned hold", () => {
    const [first, second] = plan(
      { type: "note", input: "pitch", pitch: "G2", duration: "4", tie: true },
      stop(8, 2)
    );
    expect(first.notes[0]).toMatchObject({ course: 8, fret: 2 });
    expect(second.notes[0].held).toBe(true);
    expect(second.damp).toBeUndefined();
  });

  it("anticipates a locked plucking finger and a shift during an open course", () => {
    const [a, b, c] = plan({ ...stop(1, 1), left: 1 }, stop(1, 0), {
      ...stop(1, 7),
      left: 1,
      right: "m",
    });
    expect(b.shift).toBe(7);
    expect(c.shift).toBeUndefined();
    expect([a, b, c].map((e) => e.notes[0].right)).toEqual(["m", "i", "m"]);
    const [lead] = plan(stop(1, 0), { ...stop(1, 0), right: "m" });
    expect(lead.notes[0].right).toBe("i");
  });

  it("keeps an explicit bass on a high course and prepares it in the gap", () => {
    const [a, b] = plan(stop(1, 0), { ...stop(2, 0), role: "bass" });
    expect(a.prepare).toBe(2);
    expect(b.notes[0]).toMatchObject({ right: "p", showRight: true });
    expect(plan(stop(2, 0), { ...stop(2, 0), role: "bass" })[0].prepare).toBeUndefined();
  });

  it("distinguishes an adjacent rest stroke from a bass needing damping", () => {
    expect(plan(stop(8, 0), stop(7, 0))[1].damp).toEqual([8]);
    expect(plan(stop(7, 0), stop(8, 0))[1].damp).toBeUndefined();
    expect(plan(stop(8, 0), { type: "rest", duration: "4" })[1].damp).toEqual([8]);
    const tied = plan({ ...stop(8, 0), tie: true }, stop(8, 0))[1];
    expect(tied.damp).toBeUndefined();
    expect(tied.notes[0].right).toBeUndefined();
  });

  it("keeps a held finger or marks a deliberate substitution without a second pluck", () => {
    const start = { ...stop(1, 3), left: 1, tie: true } as const;
    const [_, end] = plan(start, { ...stop(1, 3), left: 3 });
    expect(end.notes[0]).toMatchObject({ held: true, left: 3, substituteFrom: 1 });
    expect(end.notes[0].right).toBeUndefined();
    expect(plan(start, stop(1, 3))[1].notes[0].left).toBe(1);
    expect(() => plan(start, stop(2, 6))).toThrow(/bar 1, event 2.*tie/i);
    expect(() => plan(start, { ...stop(1, 3), right: "p" })).toThrow(/tie/i);
    expect(() => plan(start)).toThrow(/continuation/i);
  });

  it("distinguishes a technical slur from a phrase mark", () => {
    const [first, second] = plan(stop(1, 1), { ...stop(1, 3), left_slur: true });
    expect(second.notes[0].slur).toBe(true);
    expect(second.notes[0].left).toBeGreaterThan(first.notes[0].left!);
    expect(second.notes[0].right).toBeUndefined();
    expect(
      plan({ ...stop(1, 1), slur_start: true }, { ...stop(1, 3), slur_end: true })[1].notes[0].right
    ).toBeDefined();
    expect(() => plan(stop(1, 1), { ...stop(2, 3), left_slur: true })).toThrow(/same course/);
  });

  it("checks both hands on the same shape and allows a specified spread", () => {
    const grip = {
      type: "chord",
      duration: "1",
      positions: [1, 2, 3, 4, 5].map((course) => stop(course, 0)),
    } as const;
    expect(() => plan(grip)).toThrow(/roll/);
    for (const attack of ["roll", "broken"] as const) {
      const [shape] = plan({ ...grip, attack });
      expect(shape.attack).toBe(attack);
      expect(shape.notes.every((n) => n.right)).toBe(true);
    }
    expect(() => plan({ ...stop(1, 0), left: 1 })).toThrow(EngraveValidationError);
    expect(() =>
      plan({
        ...grip,
        positions: [
          { ...stop(1, 1), right: "i" },
          { ...stop(2, 2), right: "i" },
        ],
      })
    ).toThrow(/fingering/i);
  });

  it("keeps all three displays on the same feasible hand plan", () => {
    const bars = [{ events: [{ ...stop(1, 2), left: 2 as const }, stop(1, 2)] }];
    const [clean, editorial, study] = (["clean", "editorial", "study"] as const).map((fingering) =>
      engrave({ ...lute, bars, fingering })
    );
    expect(clean.fingering).toEqual(editorial.fingering);
    expect(study.fingering).toEqual(editorial.fingering);
    expect(clean.source).not.toContain("lute-fingers");
    expect(editorial.source.match(/lute-fingers/g)).toHaveLength(1);
    expect(study.source.match(/lute-fingers/g)).toHaveLength(2);
    expect(() =>
      engrave({ ...lute, bars, instrument: "classical-guitar-6", fingering: "study" })
    ).toThrow(/baroque-lute-13/);
    for (const bad of [{ left: 5 }, { right: "x" }]) {
      expect(
        Value.Check(EngraveParamsSchema, {
          ...lute,
          bars: [{ events: [{ ...stop(1, 1), ...bad }] }],
        })
      ).toBe(false);
    }
  });
});
