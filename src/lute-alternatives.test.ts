import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import type { EngraveMusicEvent, EngraveParams, PositionNote } from "./lib/engrave-schema.js";
import { createBaroqueLuteInstance } from "./lib/instrument-instance.js";
import { noteToMidi } from "./lib/pitch.js";
import { luteAlternatives, mountLuteAlternatives } from "./lute-alternatives.js";

const exact = createBaroqueLuteInstance("d_major", { stoppedCourseCount: 11 });
const position = (course: number, fret: number) => ({ input: "position" as const, course, fret });
const note = (course: number, fret: number): PositionNote => ({
  type: "note",
  duration: "4",
  ...position(course, fret),
});
const score = (...events: EngraveMusicEvent[]): EngraveParams => ({
  instrument: "baroque-lute-13",
  template: "french-tab",
  diapason_scheme: "d_major",
  instrument_instance_digest: exact.contentDigest,
  bars: events.map((event) => ({ events: [event] })),
});

describe("lute shape comparison", () => {
  it("reopens saved placements while preserving sounding pitches, the retuned bass and event identity", () => {
    const params = score(
      note(2, 2),
      {
        type: "chord",
        duration: "4",
        event_id: "attack.2",
        measure_id: "bar.2",
        positions: [
          { ...position(2, 3), role: "melody" },
          { ...position(8, 0), role: "bass" },
        ],
      },
      note(1, 2)
    );
    const original = structuredClone(params);
    const result = luteAlternatives(params, 1, 0, { saved: true })!;
    expect(result.shapes.length).toBeGreaterThan(1);
    const [saved, open] = result.shapes;
    expect(saved.params).toBe(params);
    expect(open.params.bars[0]).toBe(params.bars[0]);
    expect(open.params.bars[2]).toBe(params.bars[2]);
    expect(open.params.bars[1].events[0]).toMatchObject({
      duration: "4",
      event_id: "attack.2",
      measure_id: "bar.2",
      positions: [
        { ...position(1, 0), role: "melody" },
        { ...position(8, 0), role: "bass" },
      ],
    });
    expect(open.motion).toContain("c2 → c1 → c1");
    expect(open.reach).toBe("All open");
    expect(open.notes[1].pitch).toBe("F#2");
    for (const shape of result.shapes) {
      expect(shape.notes.map((n) => noteToMidi(n.pitch))).toEqual(
        saved.notes.map((n) => noteToMidi(n.pitch))
      );
      expect(shape.notes[1]).toMatchObject({ course: 8, fret: 0 });
    }
    expect(params).toEqual(original);
    expect(luteAlternatives(params, 1, 0)!.shapes).toHaveLength(1);
    expect(luteAlternatives(params, 1, 0, { saved: true, locked: [0] })!.shapes).toHaveLength(1);
  });

  it("keeps both ends of a cross-bar hold or slur, fixed fingers and open basses", () => {
    const hold = score({ ...note(2, 3), tie: true }, note(2, 3));
    const slur = score(note(2, 3), { ...note(2, 2), left_slur: true });
    for (const i of [0, 1]) {
      const result = luteAlternatives(hold, i, 0, { saved: true })!;
      expect(result.shapes).toHaveLength(1);
      expect(result.shapes[0].sustain).toBe("Hold c2");
      expect(luteAlternatives(slur, i, 0, { saved: true })!.shapes).toHaveLength(1);
    }
    for (const event of [
      { ...note(2, 3), left: 2 as const },
      note(6, 0),
      note(7, 0),
      note(13, 0),
    ]) {
      expect(luteAlternatives(score(event), 0, 0, { saved: true })!.shapes).toHaveLength(1);
    }
  });

  it("checks physical reach in the selected instance before offering a shape", () => {
    const choices = (fret: number) =>
      luteAlternatives(
        score({
          type: "chord",
          duration: "4",
          positions: [position(2, 0), position(4, fret)],
        }),
        0,
        0,
        { saved: true, locked: [1] }
      )!.shapes;
    // Moving the open D to course 3 at fret 5 is too far from fret 1 on the saved scale.
    expect(choices(1)).toHaveLength(1);
    expect(choices(2)[1].reach).toMatch(/Frets 2–5 · \d+ mm/);
  });

  it("previews only on activation, with a way back to the original score", () => {
    const host = new JSDOM("<section></section>").window.document.querySelector("section")!;
    const params = score({ type: "note", duration: "4", input: "pitch", pitch: "F4" });
    const preview = vi.fn();
    mountLuteAlternatives(host, params, 0, 0, preview);
    expect(preview).not.toHaveBeenCalled();
    const [original, other] = host.querySelectorAll("button");
    expect(other.querySelectorAll(".lute-course")).toHaveLength(13);
    expect(other.querySelectorAll(".lute-bass")).toHaveLength(7);
    other.click();
    expect(other.getAttribute("aria-pressed")).toBe("true");
    expect(preview.mock.calls[0][0].bars[0].events[0]).toEqual(note(2, 3));
    original.click();
    expect(preview.mock.calls[1][0]).toBe(params);
    mountLuteAlternatives(host, score({ type: "rest", duration: "1" }), 0, 0, preview);
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).toMatch(/Select a note/);
    mountLuteAlternatives(host, { ...params, diapason_scheme: "d_minor" }, 0, 0, preview);
    expect(host.querySelector("button")).toBeNull();
    expect(host.textContent).toMatch(/do not match/);
  });
});
