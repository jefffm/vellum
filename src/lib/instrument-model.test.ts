import { describe, expect, it } from "vitest";
import { loadProfile } from "../server/profiles.js";
import type { TabPosition } from "../types.js";
import { createBaroqueLuteInstance } from "./instrument-instance.js";
import { InstrumentModel } from "./instrument-model.js";

type PositionCase = {
  instrument: string;
  pitch: string;
  expected: TabPosition[];
};

const positionCases: PositionCase[] = [
  {
    instrument: "baroque-lute-13",
    pitch: "F4",
    expected: [{ course: 1, fret: 0, quality: "open" }],
  },
  {
    instrument: "baroque-lute-13",
    pitch: "G4",
    expected: [{ course: 1, fret: 2, quality: "low_fret" }],
  },
  {
    instrument: "baroque-lute-13",
    pitch: "A2",
    expected: [{ course: 6, fret: 0, quality: "open" }],
  },
  {
    instrument: "baroque-lute-13",
    pitch: "G2",
    expected: [{ course: 7, fret: 0, quality: "diapason" }],
  },
  {
    instrument: "baroque-guitar-5",
    pitch: "D4",
    expected: [
      { course: 2, fret: 3, quality: "low_fret" },
      { course: 4, fret: 0, quality: "open" },
    ],
  },
  {
    instrument: "baroque-guitar-5",
    pitch: "A3",
    expected: [
      { course: 3, fret: 2, quality: "low_fret" },
      { course: 5, fret: 0, quality: "open" },
    ],
  },
];

describe("InstrumentModel", () => {
  it.each(positionCases)(
    "finds positions for $instrument $pitch",
    ({ instrument, pitch, expected }) => {
      const model = modelFor(instrument);

      expect(model.positionsForPitch(pitch)).toEqual(expect.arrayContaining(expected));
    }
  );

  it("maps positions back to sounding pitches", () => {
    const lute = modelFor("baroque-lute-13");
    const guitar = modelFor("baroque-guitar-5");

    expect(lute.pitchAtPosition(1, 2)).toBe("G4");
    expect(lute.pitchAtPosition(7, 0)).toBe("G2");
    expect(guitar.soundingPitch(4, 0)).toBe("D4");
    expect(guitar.isReentrant(4)).toBe(true);
  });

  it("reports course constraints", () => {
    const lute = modelFor("baroque-lute-13");
    const guitar = modelFor("baroque-guitar-5");

    expect(lute.courseCount()).toBe(13);
    expect(lute.frettedCourseCount()).toBe(11);
    expect(lute.maxFrets()).toBe(8);
    expect(lute.maxStretch()).toBe(4);
    expect(lute.isFretted(6)).toBe(true);
    expect(lute.isDiapason(7)).toBe(true);
    expect(guitar.maxStretch()).toBe(3);
    expect(guitar.isDiapason(5)).toBe(false);
  });

  it("allows stopping diapasons through 11 and keeps 12 and 13 open only", () => {
    const lute = modelFor("baroque-lute-13");
    for (const course of [7, 8, 9, 10, 11]) {
      expect(lute.isDiapason(course)).toBe(true);
      const pitch = lute.pitchAtPosition(course, 1);
      expect(lute.positionsForPitch(pitch)).toContainEqual({
        course,
        fret: 1,
        quality: "fretted_diapason",
      });
    }
    for (const course of [12, 13]) {
      expect(() => lute.pitchAtPosition(course, 1)).toThrow(/diapason/i);
    }
    expect(lute.positionsForPitch("B1")).toEqual([]);
    expect(() => modelFor("theorbo-14").pitchAtPosition(7, 1)).toThrow(/diapason/i);
  });

  it("keeps the exact six-stoppable-course instance separate from the player profile", () => {
    const lute = InstrumentModel.fromProfile(
      loadProfile("baroque-lute-13"),
      createBaroqueLuteInstance()
    );
    expect(lute.frettedCourseCount()).toBe(6);
    expect(lute.isFretted(7)).toBe(false);
    expect(lute.isDiapason(7)).toBe(true);
    expect(() => lute.soundingPitch(7, 1)).toThrow(/diapason/);
    expect(lute.positionsForPitch("Ab2")).toEqual([]);
  });

  it("prefers a playable shape on ordinary courses even if stopping a bass reduces stretch", () => {
    const lute = modelFor("baroque-lute-13");
    const shapes = lute.voicingsForChord(["B2", "A4"]);
    expect(shapes[0].positions[0]).toMatchObject({ course: 6, fret: 2 });
    expect(shapes[0].stretch).toBeGreaterThan(0);
    expect(shapes.some((s) => s.stretch === 0 && s.positions[0].course === 7)).toBe(true);
    expect(lute.voicingsForChord(["B2", "A4"], 0)[0].positions[0].quality).toBe("fretted_diapason");
  });

  it("switches diapason schemes", () => {
    const lute = modelFor("baroque-lute-13");

    expect(lute.diapasonPitches().get(8)).toBe("F2");
    lute.setDiapasonScheme("d_major");

    expect(lute.diapasonPitches().get(8)).toBe("F#2");
    expect(lute.positionsForPitch("F#2")[0]).toEqual({ course: 8, fret: 0, quality: "diapason" });
    expect(() => lute.setDiapasonScheme("unknown")).toThrow(/unknown diapason scheme/i);
  });

  it("enumerates playable chord voicings without same-course conflicts", () => {
    const lute = modelFor("baroque-lute-13");
    const voicings = lute.voicingsForChord(["D3", "A3", "D4", "F4"], 4);

    expect(voicings.length).toBeGreaterThanOrEqual(1);
    expect(voicings[0]?.positions).toEqual([
      { course: 5, fret: 0, quality: "open" },
      { course: 3, fret: 0, quality: "open" },
      { course: 2, fret: 0, quality: "open" },
      { course: 1, fret: 0, quality: "open" },
    ]);

    for (const voicing of voicings) {
      const courses = voicing.positions.map((position) => position.course);
      expect(new Set(courses).size).toBe(courses.length);
      expect(voicing.stretch).toBeLessThanOrEqual(4);
    }
  });

  it("detects playability violations", () => {
    const lute = modelFor("baroque-lute-13");

    expect(
      lute
        .isPlayable([
          { course: 1, fret: 1, quality: "low_fret" },
          { course: 3, fret: 7, quality: "high_fret" },
        ])
        .violations.map((violation) => violation.type)
    ).toContain("stretch");

    expect(
      lute
        .isPlayable([
          { course: 1, fret: 2, quality: "low_fret" },
          { course: 1, fret: 3, quality: "low_fret" },
        ])
        .violations.map((violation) => violation.type)
    ).toContain("same_course");
  });

  it("rejects a six-fret baroque-guitar chord span", () => {
    const guitar = modelFor("baroque-guitar-5");

    expect(
      guitar.isPlayable([
        { course: 1, fret: 1, quality: "low_fret" },
        { course: 5, fret: 6, quality: "high_fret" },
      ])
    ).toMatchObject({
      ok: false,
      violations: [expect.objectContaining({ type: "stretch" })],
    });
  });

  it("loads profiles via the static factory", async () => {
    const model = await InstrumentModel.load("baroque-guitar-5");

    expect(model.positionsForPitch("E4")).toContainEqual({ course: 1, fret: 0, quality: "open" });
  });
});

function modelFor(id: string): InstrumentModel {
  return InstrumentModel.fromProfile(loadProfile(id));
}
