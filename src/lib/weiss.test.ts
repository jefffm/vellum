import { describe, expect, it } from "vitest";
import { engrave } from "../server/lib/engrave.js";
import { loadBrowserProfile } from "./browser-profiles.js";
import { InstrumentModel } from "./instrument-model.js";
import { noteToMidi } from "./pitch.js";
import { placement, upperTuning, weissCost } from "./weiss.js";
import { weissWeights } from "./weiss-weights.js";
import type { EngraveMusicEvent, EngraveParams, PositionNote } from "./engrave-schema.js";

const lute = { instrument: "baroque-lute-13", template: "french-tab" };
const lock = (fret: number): PositionNote => ({
  type: "note",
  input: "position",
  course: 1,
  fret,
  duration: "4",
});
const probe: EngraveMusicEvent = { type: "note", input: "pitch", pitch: "G4", duration: "4" };

function plan(events: EngraveMusicEvent[], style?: EngraveParams["placement"]) {
  return engrave({ ...lute, placement: style, bars: [{ events }] }).fingering!;
}

describe("Weiss upper-course placement", () => {
  it("matches the fixed tuning even when the diapasons change", () => {
    const profile = loadBrowserProfile(lute.instrument);
    const model = InstrumentModel.fromProfile(profile);
    for (const scheme of Object.keys(profile.diapason_schemes!)) {
      model.setDiapasonScheme(scheme);
      expect(upperTuning.map((_, i) => noteToMidi(model.soundingPitch(i + 1, 0)))).toEqual(
        upperTuning
      );
    }
  });

  it("learns when to stay at fret five and offers the previous rule-based plan", () => {
    const events = [lock(5), probe];
    const learned = plan(events, "weiss");
    expect(plan(events)).toEqual(plan(events, "ergonomic"));
    expect(learned[1].notes[0]).toMatchObject({ course: 2, fret: 5 });
    expect(plan(events, "ergonomic")[1].notes[0]).toMatchObject({ course: 1, fret: 2 });
    expect(plan([lock(1), probe], "weiss")[1].notes[0]).toMatchObject({ course: 1, fret: 2 });
    expect(
      plan([lock(5), { type: "rest", duration: "4" }, probe], "weiss")[2].notes[0].course
    ).toBe(1);
  });

  it("respects explicit courses, fingers and left-hand slurs over learned preferences", () => {
    const pinned = plan([lock(5), { ...lock(2), left: 1, right: "i" }], "weiss");
    expect(pinned[1].notes[0]).toMatchObject({ course: 1, fret: 2, left: 1, right: "i" });
    const slur = plan([lock(5), { ...probe, left_slur: true }], "weiss");
    expect(slur[1].notes[0]).toMatchObject({ course: 1, fret: 2, slur: true });
  });

  it("ignores held notes, basses and input order in the fitted cost", () => {
    const grip = [
      { course: 1, fret: 2 },
      { course: 3, fret: 0 },
    ];
    const full = [{ course: 7, fret: 1 }, ...grip, { course: 2, fret: 2 }];
    expect(placement(full, [3])).toEqual(placement([...grip].reverse()));
    expect(weissCost(weissWeights, placement(grip), placement(full, [1, 2, 3]))).toBe(0);
  });

  it("rejects placement styles on another instrument", () => {
    expect(() =>
      engrave({
        ...lute,
        instrument: "classical-guitar-6",
        placement: "weiss",
        bars: [{ events: [probe] }],
      })
    ).toThrow(/baroque-lute-13/);
  });
});
