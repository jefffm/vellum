import { expect, it } from "vitest";
import type { ChordEvent } from "../../src/lib/engrave-schema.js";
import type { FingeringEvent } from "../../src/lib/lute-hands.js";
import { lyNote, lyRest, serializeLeafInline } from "../../src/lib/ly-tree.js";
import { engrave } from "../../src/server/lib/engrave.js";
import { applyLuteMarks } from "../../src/server/lib/lute-marks.js";
import type { CompileResult } from "../../src/types.js";
import { TestServer } from "../lib/test-server.js";

it("keeps clean tab unmarked and follows per-hand editorial flags", () => {
  const event: FingeringEvent = {
    bar: 1,
    event: 1,
    attack: "together",
    notes: [{ course: 1, fret: 2, pitch: "G4", left: 2, right: "m", showRight: true }],
  };
  const marked = (mode: "clean" | "editorial" | "study") => {
    const leaf = lyNote("g'", "1");
    applyLuteMarks([leaf], [event], mode);
    return serializeLeafInline(leaf);
  };
  expect(marked("clean")).toBe("g'1");
  expect(marked("editorial")).toContain('(1 "" "m")');
  expect(marked("study")).toContain('(1 "2" "m")');
});

it("attaches cues before bar checks and preserves substitutions even on hidden tied frets", () => {
  const held = lyNote("g'", "1", [{ kind: "bar_check" }]);
  const rest = lyRest("1");
  const slur = lyNote("g'", "1");
  applyLuteMarks(
    [held, rest, slur],
    [
      {
        bar: 1,
        event: 1,
        attack: "together",
        shift: 2,
        notes: [{ course: 1, fret: 2, pitch: "G4", left: 1, held: true, substituteFrom: 2 }],
      },
      { bar: 2, event: 1, attack: "together", notes: [], prepare: 8, damp: [7, 9] },
      {
        bar: 3,
        event: 1,
        attack: "together",
        notes: [{ course: 1, fret: 2, pitch: "G4", left: 2, slur: true, showLeft: true }],
      },
    ],
    "editorial"
  );
  expect(serializeLeafInline(held)).toContain('"pos. 2" "c1 2→1")) |');
  expect(serializeLeafInline(held)).not.toContain("lute-fingers");
  expect(serializeLeafInline(rest)).toContain('"prep p 8" "damp 7,9"');
  expect(serializeLeafInline(slur)).toContain('(1 "2" "")');
  expect(serializeLeafInline(slur)).toContain('"slur"');
});

it("keeps thumb preparation and damping on the tab rests only", () => {
  const { source } = engrave({
    instrument: "baroque-lute-13",
    template: "tab-and-staff",
    fingering: "editorial",
    bars: [
      {
        events: [
          { type: "rest", duration: "4" },
          { type: "note", input: "position", course: 8, fret: 0, duration: "2", right: "p" },
          { type: "rest", duration: "4" },
        ],
      },
    ],
  });
  const [notation, tab] = source.split("\\new TabStaff");
  expect(notation).not.toMatch(/lute-actions|lute-fingers|luteActionLayout/);
  expect(tab).toContain('r4 _#(lute-actions \'("prep p 8"))');
  expect(tab).toContain('r4 _#(lute-actions \'("damp 8")) |');
});

it("prints both hands beside their own frets and keeps action cues below the French tab", async () => {
  // Repeat an isolated grip, changing only the attack.
  const positions: ChordEvent["positions"] = [
    { input: "position", course: 11, fret: 1, left: 1, right: "p" },
    { input: "position", course: 2, fret: 2, left: 2, right: "i" },
    { input: "position", course: 1, fret: 2, left: 2, right: "m" },
  ];
  const { source } = engrave({
    instrument: "baroque-lute-13",
    template: "french-tab",
    fingering: "study",
    bars: [
      {
        events: [
          { type: "chord", duration: "2", positions, attack: "roll" },
          { type: "chord", duration: "2", positions, attack: "broken" },
        ],
      },
    ],
  });
  expect(source.match(/lute-fingers/g)).toHaveLength(2);
  expect(source.match(/lute-actions/g)).toHaveLength(2);
  expect(source).not.toContain("\\new Staff");
  expect(source).toContain('\\remove "Note_performer"');

  const server = await TestServer.start();
  try {
    const response = await server.post("/api/compile", { source });
    const result = (response.data as { data: CompileResult }).data;
    expect(result.errors).toEqual([]);
    expect(result).toMatchObject({ barCount: 1, voiceCount: 1 });
    const labels = [
      ...result.svg!.matchAll(
        /<g transform="translate\(([\d.]+), ([\d.]+)\)">\s*<text[^>]*>\s*<tspan>([^<]+)<\/tspan>/g
      ),
    ]
      .map(([, x, y, label]) => ({ x: Number(x), y: Number(y), label }))
      .sort((a, b) => a.x - b.x);
    const first = (label: string) => labels.find((item) => item.label === label)!;
    expect(first("1").x).toBeLessThan(first("4b").x);
    expect(first("p").x).toBeGreaterThan(first("4b").x);
    expect(first("m").y).toBeLessThan(first("i").y);
    expect(first("i").y).toBeLessThan(first("p").y);
    expect(first("barré 2 · 1–2 (2)").y).toBeGreaterThan(first("4b").y);
    expect(first("roll 11→2→1").x).toBeLessThan(first("broken 11→2→1").x);
  } finally {
    await server.stop();
  }
});
