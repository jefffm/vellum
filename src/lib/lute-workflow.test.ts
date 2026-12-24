import { describe, expect, it } from "vitest";
import { diapasonsTool } from "../diapasons.js";
import { engrave, EngraveValidationError } from "../server/lib/engrave.js";
import { checkPlayabilityTool, tabulateTool, voicingsTool } from "../tools.js";
import type { PassageNote } from "../types.js";
import type { ChordEvent, EngraveParams } from "./engrave-schema.js";

const instrument = "baroque-lute-13";
const lute = { instrument, template: "french-tab" };
const course8 = { course: 8, fret: 0, quality: "diapason" } as const;
const openF = { pitch: "F4", position: { course: 1, fret: 0, quality: "open" } } as const;

async function check(notes: PassageNote[], diapason_scheme?: string) {
  const result = await checkPlayabilityTool.execute("check", {
    instrument,
    diapason_scheme,
    bars: [{ bar: 1, notes }],
  });
  return result.details.violations;
}

describe("13-course lute tuning", () => {
  const bass: EngraveParams["bars"] = [
    { events: [{ type: "note", input: "position", course: 8, fret: 0, duration: "1" }] },
  ];

  it("uses the selected bass course consistently through French tab", async () => {
    const lookup = await diapasonsTool.execute("lookup", { instrument, key: "D major" });
    const tuning = { instrument, diapason_scheme: lookup.details.schemeName };
    expect(lookup.content[0]).toMatchObject({ text: expect.stringContaining("d_major") });
    const mapped = await tabulateTool.execute("map", { ...tuning, pitch: "F#2" });
    expect(mapped.details.positions[0]).toEqual(course8);
    const voiced = await voicingsTool.execute("voice", { ...tuning, notes: ["F#2", "F4"] });
    expect(voiced.details.voicings[0].positions[0]).toEqual(course8);
    expect(await check([{ pitch: "F#2", position: course8 }], tuning.diapason_scheme)).toEqual([]);
    const result = engrave({ ...lute, ...tuning, bars: bass });
    expect(result.source).toContain(`additionalBassStrings = ${lookup.details.lilypondSyntax}`);
    expect(result.source).toMatch(/fis,1\s*\\8/);
    expect(
      (await tabulateTool.execute("map", { instrument, pitch: "F#2" })).details.positions[0]
    ).toEqual({ course: 8, fret: 1, quality: "fretted_diapason" });
  });

  it("pins a pitch to the chosen course and flags only the stopped alternative", () => {
    const bars: EngraveParams["bars"] = [
      { events: [{ type: "note", input: "pitch", pitch: "C#2", duration: "1" }] },
    ];
    const stopped = engrave({ ...lute, bars });
    expect(stopped.source).toMatch(/cis,1\s*\\11/);
    expect(stopped.warnings).toContain("Bar 1, event 1: fretted diapason on course 11, fret 1");
    const open = engrave({ ...lute, bars, diapason_scheme: "d_major" });
    expect(open.source).toMatch(/cis,1\s*\\11/);
    expect(open.warnings).toEqual([]);
  });

  it("keeps a fixed course and prefers an ordinary fingering for a simultaneous pitch", () => {
    const chord: ChordEvent = {
      type: "chord",
      positions: [
        { input: "pitch", pitch: "B2" },
        { input: "position", course: 1, fret: 4 },
      ],
      duration: "1",
    };
    const result = engrave({ ...lute, bars: [{ events: [chord] }] });
    expect(result.source).toContain("<b,\\6 a'\\1>1");
    expect(result.warnings).toEqual([]);
  });

  it("rejects an unrecognized scheme instead of silently using a different one", async () => {
    const params = { ...lute, diapason_scheme: "unknown" };
    expect(
      (await tabulateTool.execute("map", { ...params, pitch: "F2" })).content[0]
    ).toMatchObject({ text: expect.stringMatching(/unknown diapason scheme/i) });
    expect(() => engrave({ ...params, bars: bass })).toThrow(EngraveValidationError);
  });
});

describe("13-course lute playability", () => {
  it("accepts a stopped eleventh course with the selected tuning and rejects stops beyond it", async () => {
    const stop = { course: 11, fret: 1, quality: "fretted_diapason" } as const;
    expect(await check([{ pitch: "C#2", position: stop }])).toEqual([]);
    expect(await check([{ pitch: "D2", position: stop }], "d_major")).toEqual([]);
    for (const course of [12, 13]) {
      const [violation] = await check([{ pitch: "B1", position: { ...stop, course } }]);
      expect(violation.type).toBe("out_of_range");
    }
  });

  it("checks sounding pitch and accepts enharmonic spellings", async () => {
    const [mismatch] = await check([{ pitch: "F4", position: course8 }]);
    expect(mismatch.type).toBe("pitch_mismatch");
    expect(mismatch.description).toContain("F2");
    expect(await check([{ pitch: "Gb2", position: course8 }], "d_major")).toEqual([]);
  });

  it("checks possible courses jointly including specified positions", async () => {
    expect((await check([{ pitch: "B4" }, { pitch: "C5" }]))[0].type).toBe("same_course");
    expect((await check([openF, { pitch: "C5" }]))[0].type).toBe("same_course");
    expect(await check([{ pitch: "F4" }, { pitch: "C5" }])).toEqual([]);
  });

  it("releases a course at the end of a note and reserves it throughout the hold", async () => {
    const attack = { ...openF, onset: 1.5 };
    expect(await check([attack, { ...openF, onset: 0, duration: "4." }])).toEqual([]);
    expect((await check([attack, { ...openF, onset: 0, duration: 2 }]))[0].type).toBe(
      "same_course"
    );
  });

  it("keeps a pitch-only hold on one course across attacks, considering all alternatives", async () => {
    const held = { pitch: "F#4", duration: 2 };
    const later = { ...openF, onset: 1 };
    expect(await check([held, later])).toEqual([]);
    const other = { pitch: "D4", position: { course: 2, fret: 0, quality: "open" } } as const;
    expect((await check([held, other, later]))[0].type).toBe("same_course");
  });

  it.each<ChordEvent["positions"]>([
    [
      { input: "position", course: 1, fret: 6 },
      { input: "position", course: 1, fret: 7 },
    ],
    [
      { input: "pitch", pitch: "B4" },
      { input: "pitch", pitch: "C5" },
    ],
    [
      { input: "position", course: 1, fret: 6 },
      { input: "pitch", pitch: "C5" },
    ],
  ])("rejects impossible simultaneous attacks before engraving", (...positions) => {
    const chord: ChordEvent = { type: "chord", positions, duration: "1" };
    expect(() => engrave({ ...lute, bars: [{ events: [chord] }] })).toThrow(/course/i);
  });
});
