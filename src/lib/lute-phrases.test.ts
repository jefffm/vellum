import { describe, expect, it } from "vitest";
import { engrave } from "../server/lib/engrave.js";
import type { ChordEvent, EngraveParams } from "./engrave-schema.js";
import { analyzeLutePhrases, luteMelodyIndex, type LuteForm } from "./lute-phrases.js";

// J. H. Hopkins, Jr., Three Kings of Orient (1863), pp. 12–13.
// Excerpts in the D-minor transposition used in the 13-course reading.
function grip(duration: string, bass: string, melody: string, inner?: string): ChordEvent {
  const event: ChordEvent = {
    type: "chord",
    duration,
    positions: [
      { input: "pitch", pitch: bass, role: "bass" },
      { input: "pitch", pitch: melody, role: "melody" },
    ],
  };
  if (inner) event.positions.push({ input: "pitch", pitch: inner, role: "inner" });
  return event;
}
const rest = { type: "rest" as const, duration: "8" };
function analyze(bars: EngraveParams["bars"], form?: LuteForm[]) {
  const params: EngraveParams = {
    instrument: "baroque-lute-13",
    template: "french-tab",
    key: { tonic: "d", mode: "minor" },
    bars,
  };
  const hands = engrave(params).fingering!;
  return analyzeLutePhrases(params, hands, [], form);
}

describe("lute phrase evidence", () => {
  it("distinguishes the fuller approach in bars 14–15 from the two-voice reduction", () => {
    const verse = (inner?: string) => [
      { events: [grip("4", "A2", "F4"), grip("8", "A2", "E4", inner)] },
      { events: [grip("4", "D3", "D4"), rest] },
    ];
    const [outer] = analyze(verse());
    expect(outer).toMatchObject({
      first: 0,
      last: 2,
      kind: "final",
      cadence: "Dominant bass · A → D",
    });
    expect(outer.detail).toContain("open fifth");
    expect(analyze(verse("C#4"))[0].detail).toContain("includes the leading tone");
  });

  it("uses the written repeat sign separately from an interlude reading", () => {
    const pickup = grip("8", "A2", "G4");
    pickup.positions[0].tie = true;
    const closing = [
      { events: [pickup, grip("8", "A2", "F4"), grip("8", "A2", "E4")] },
      { events: [grip("4.", "D2", "D4")] },
    ];
    expect(analyze(closing)[0].kind).toBe("final");
    const [link] = analyze(closing, [{ sectionLabel: "Interlude" }]);
    expect(link.kind).toBe("return");
    expect(link.detail).toContain("may lead back");
    const [repeat] = analyze(closing, [{}, { returnAfter: true }]);
    expect(repeat.kind).toBe("return");
    expect(repeat.detail).toContain("marks a return");
  });

  it("recognizes the repeated chorus after the lead-in despite an extra inner pluck", () => {
    const lead = grip("4", "C3", "E4");
    lead.positions[0].tie = true;
    const words = { events: [grip("4", "F3", "F4"), grip("8", "F3", "F4")] };
    const wonder = { events: [grip("4", "F3", "F4"), grip("8", "F3", "C4")] };
    const beauty = { events: [grip("4", "Bb2", "F4"), grip("8", "Bb2", "D4")] };
    const night = { events: [grip("4", "F2", "F4"), rest] };
    const start = grip("8", "F3", "F4");
    for (const member of start.positions) member.tie = true;
    const broken = { events: [start, grip("8", "F3", "F4", "C4"), grip("8", "F3", "F4")] };
    const bars = [
      { events: [lead, grip("8", "C3", "G4")] },
      words,
      wonder,
      beauty,
      night,
      broken,
      wonder,
      beauty,
      night,
    ];
    const [first, second] = analyze(bars, [{ sectionLabel: "Chorus" }]);
    expect(first).toMatchObject({
      kind: "phrase",
      label: "Chorus",
      cadence: "Plagal bass · B♭ → F",
      endBar: 5,
    });
    expect(second).toMatchObject({ repeatOf: 2, startBar: 6, endBar: 9 });
    // Treating a tie as another attack really changes the rhythm.
    start.positions[1].tie = false;
    expect(analyze(bars)[1].repeatOf).toBeUndefined();
  });

  it("does not infer the principal from note order in an unlabelled chord", () => {
    const event = grip("4.", "D2", "D4");
    const hands = engrave({
      instrument: "baroque-lute-13",
      template: "french-tab",
      bars: [{ events: [event] }],
    }).fingering!;
    expect(luteMelodyIndex(event, hands[0])).toBe(1);
    for (const position of event.positions) delete position.role;
    expect(luteMelodyIndex(event, hands[0])).toBe(-1);
  });
});
