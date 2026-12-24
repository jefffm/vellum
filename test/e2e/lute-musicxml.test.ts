import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadBrowserProfile } from "../../src/lib/browser-profiles.js";
import type { EngraveParams, EngraveResult } from "../../src/lib/engrave-schema.js";
import { InstrumentModel } from "../../src/lib/instrument-model.js";
import { parseLilyPondDuration } from "../../src/lib/music-utils.js";
import { noteToMidi, scientificToLilyPond, transposeNote } from "../../src/lib/pitch.js";
import type { AnalysisResult, CompileResult } from "../../src/types.js";
import { loadMusicXMLFixture } from "../lib/fixtures.js";
import { TestServer } from "../lib/test-server.js";

let server: TestServer;

beforeAll(async () => {
  server = await TestServer.start();
});

afterAll(async () => {
  await server.stop();
});

describe("MusicXML to baroque lute", () => {
  it("keeps every soprano attack and duration when moving the SATB fixture into lute range", async () => {
    const source = loadMusicXMLFixture("bach-chorale-cmaj");
    const analysis = await post<AnalysisResult>("/api/analyze", { source });
    expect(analysis.key).toBe("C major");
    expect(analysis.timeSignature).toBe("4/4");
    expect(analysis.voices).toHaveLength(4);
    expect(analysis.events).toHaveLength(32);
    expect(analysis.chords.map((chord) => chord.duration)).toEqual(Array(8).fill(4));

    // Keep the original key and bass. Bring the soprano down an octave.
    const semitones = -12;
    const soprano = analysis.events!.filter((event) => event.part === "Soprano");
    expect(soprano).toHaveLength(8);
    const instrument = "baroque-lute-13";
    const model = InstrumentModel.fromProfile(loadBrowserProfile(instrument));
    model.setDiapasonScheme("a_minor");
    const positions = soprano.map((event, index) => {
      expect(event).toMatchObject({ bar: index + 1, voice: "1", onset: 0, duration: 4 });
      if (event.type !== "note") throw new Error(`Unexpected rest at bar ${event.bar}`);
      expect(model.positionsForPitch(event.pitch)).toEqual([]);
      const [position] = model.positionsForPitch(transposeNote(event.pitch, semitones));
      expect(position, `No position for ${event.pitch} at bar ${event.bar}`).toBeDefined();
      const pitch = model.soundingPitch(position.course, position.fret);
      expect(noteToMidi(pitch)).toBe(noteToMidi(event.pitch) + semitones);
      return position;
    });

    const params: EngraveParams = {
      instrument,
      template: "french-tab",
      diapason_scheme: "a_minor",
      time: analysis.timeSignature,
      key: { tonic: "c", mode: "major" },
      bars: positions.map(({ course, fret }) => ({
        events: [{ type: "note", input: "position", course, fret, duration: "1" }],
      })),
    };
    const engraved = await post<EngraveResult>("/api/engrave", params);
    const tab = [...engraved.source.matchAll(/([a-g][a-z]*[',]*)(\d+\.*)\s*\\(\d+)\s*\|/g)];
    expect(tab).toHaveLength(soprano.length);
    tab.forEach(([, pitch, duration, course], index) => {
      const position = positions[index];
      expect(Number(course)).toBe(position.course);
      expect(pitch).toBe(scientificToLilyPond(model.soundingPitch(position.course, position.fret)));
      const { numerator, denominator } = parseLilyPondDuration(duration).quarters;
      expect(numerator / denominator).toBe(soprano[index].duration);
    });

    const compiled = await post<CompileResult>("/api/compile", {
      source: engraved.source,
      format: "svg",
    });
    expect(compiled.errors).toEqual([]);
    expect(compiled.svg).toContain("<svg");
    expect(compiled.barCount).toBe(soprano.length);
    expect(compiled.voiceCount).toBe(1);

    // Keep both source voices flexible and ask the planner for the hands.
    const bass = analysis.events!.filter((event) => event.part === "Bass");
    const outerVoices: EngraveParams = {
      ...params,
      fingering: "study",
      bars: soprano.map((top, i) => {
        const low = bass[i];
        if (top.type !== "note" || low.type !== "note" || low.bar !== top.bar) {
          throw new Error("Expected aligned outer voices");
        }
        return {
          events: [
            {
              type: "chord",
              duration: "1",
              positions: [
                { input: "pitch", pitch: transposeNote(top.pitch, semitones), role: "melody" },
                { input: "pitch", pitch: low.pitch, role: "bass" },
              ],
            },
          ],
        };
      }),
    };
    const study = await post<EngraveResult>("/api/engrave", outerVoices);
    expect(study.fingering).toHaveLength(soprano.length);
    for (const { bar, notes } of study.fingering!) {
      const sourceChord = outerVoices.bars[bar - 1].events[0];
      if (sourceChord.type !== "chord") throw new Error("Expected outer voices");
      expect(notes[1].right).toBe("p");
      expect(["i", "m"]).toContain(notes[0].right);
      for (const [index, note] of notes.entries()) {
        const member = sourceChord.positions[index];
        if (member.input !== "pitch") throw new Error("Expected pitch input");
        expect(noteToMidi(model.soundingPitch(note.course, note.fret))).toBe(
          noteToMidi(member.pitch)
        );
        expect(Boolean(note.left)).toBe(note.fret !== 0);
        expect(note.fret && model.isDiapason(note.course)).toBeFalsy();
      }
    }
    const print = await post<CompileResult>("/api/compile", {
      source: study.source,
      format: "svg",
    });
    expect(print.errors).toEqual([]);
    expect(print.svg?.match(/<tspan>p<\/tspan>/g)).toHaveLength(bass.length);
    expect(print.barCount).toBe(soprano.length);
  });
});

async function post<T>(path: string, body: object): Promise<T> {
  const response = await server.post(path, body);
  expect(response.status, response.text).toBe(200);
  const result = response.data as { ok: boolean; data: T };
  expect(result.ok).toBe(true);
  return result.data;
}
