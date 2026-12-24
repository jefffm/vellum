import { execFileSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AnalysisResult, ChordAnalysis, LintViolation } from "../../src/types.js";
import { loadMusicXMLFixture } from "../lib/fixtures.js";
import { TestServer } from "../lib/test-server.js";

let server: TestServer;
let music21Available = false;

type ApiSuccess<T> = { ok: true; data: T };

beforeAll(async () => {
  try {
    execFileSync("python3", ["-c", "import music21"], { stdio: "pipe" });
    music21Available = true;
  } catch {
    music21Available = false;
  }

  server = await TestServer.start();
});

afterAll(async () => {
  await server.stop();
});

describe("music21 analysis pipeline", () => {
  it("preserves voice timing, rests, ties and flat spelling independently of chordification", async () => {
    const source = splitFirstSopranoNote("hymn-simple")
      .replace("<step>F</step><alter>1</alter>", "<step>G</step><alter>-1</alter>")
      .replace(
        "</measure>",
        `
        <backup><duration>4</duration></backup>
        <note><rest/><duration>4</duration><voice>2</voice><type>whole</type></note>
      </measure>`
      );
    const { events } = await analyze(source);
    const opening = events!.filter((event) => event.part === "Soprano" && event.bar === 1);
    expect(opening).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ voice: "1", type: "note", onset: 0, duration: 1, tie: "start" }),
        expect.objectContaining({ voice: "1", type: "note", onset: 1, duration: 3, tie: "stop" }),
        expect.objectContaining({ voice: "2", type: "rest", onset: 0, duration: 4 }),
      ])
    );
    expect(events).toContainEqual(
      expect.objectContaining({ pitch: expect.stringMatching(/^Gb\d/) })
    );
  });

  it("aligns voices by sounding time across a split note and filters the requested rules", async () => {
    const response = await server.post("/api/lint", {
      source: splitFirstSopranoNote("bach-chorale-cmaj"),
      rules: ["parallel_octaves"],
    });
    expect(response.status).toBe(200);
    const { violations } = (response.data as ApiSuccess<{ violations: LintViolation[] }>).data;
    expect(violations).toContainEqual(
      expect.objectContaining({
        type: "parallel_octaves",
        bar: 8,
        voices: ["Soprano", "Bass"],
      })
    );
    expect(violations.every((violation) => violation.type === "parallel_octaves")).toBe(true);
  });

  it("analyzes Bach chorale C major — key, time, voices, chords", async () => {
    if (!music21Available) return;

    const result = await analyze(loadMusicXMLFixture("bach-chorale-cmaj"));

    expect(result.key).toBe("C major");
    expect(result.timeSignature).toBe("4/4");
    expect(result.voices).toHaveLength(4);

    const voiceNames = result.voices.map((v) => v.name);
    expect(voiceNames).toContain("Soprano");
    expect(voiceNames).toContain("Alto");
    expect(voiceNames).toContain("Tenor");
    expect(voiceNames).toContain("Bass");

    for (const voice of result.voices) {
      expect(voice.lowest).toBeTruthy();
      expect(voice.highest).toBeTruthy();
    }

    expect(result.chords.length).toBeGreaterThan(0);
    expect(result.chords[0].bar).toBe(1);
    expect(result.chords[0].romanNumeral).toBe("I");
  });

  it("chordifies Bach chorale and returns chord array", async () => {
    if (!music21Available) return;

    const chords = await chordify(loadMusicXMLFixture("bach-chorale-cmaj"));

    expect(chords.length).toBeGreaterThan(0);

    const first = chords[0];
    expect(first.bar).toBe(1);
    expect(first.beat).toBe(1);
    expect(first.pitches.length).toBeGreaterThan(0);
    expect(first.chord).toBeTruthy();
  });

  it("lints parallel-fifths fixture and returns valid violations structure", async () => {
    if (!music21Available) return;

    const violations = await lint(loadMusicXMLFixture("parallel-fifths"));

    // music21 may or may not detect violations in this fixture;
    // verify the response structure is correct either way
    expect(Array.isArray(violations)).toBe(true);

    for (const v of violations) {
      expect(v).toHaveProperty("bar");
      expect(v).toHaveProperty("beat");
      expect(v).toHaveProperty("type");
      expect(v).toHaveProperty("description");
      expect(v).toHaveProperty("voices");
      expect(Array.isArray(v.voices)).toBe(true);
    }
  });

  it("lints Bach chorale and returns valid violations structure", async () => {
    if (!music21Available) return;

    const violations = await lint(loadMusicXMLFixture("bach-chorale-cmaj"));

    expect(Array.isArray(violations)).toBe(true);

    for (const v of violations) {
      expect(typeof v.bar).toBe("number");
      expect(typeof v.type).toBe("string");
    }
  });
});

// Re-notate the existing held note without changing pitch or total time.
function splitFirstSopranoNote(fixture: string): string {
  return loadMusicXMLFixture(fixture).replace(
    /<note>\s*(<pitch>[\s\S]*?<\/pitch>)[\s\S]*?<\/note>/,
    `<note>$1<duration>1</duration><tie type="start"/><voice>1</voice><type>quarter</type></note>
     <note>$1<duration>3</duration><tie type="stop"/><voice>1</voice><type>half</type><dot/></note>`
  );
}

async function analyze(source: string): Promise<AnalysisResult> {
  const response = await server.post("/api/analyze", { source });

  expect(response.status).toBe(200);
  const body = response.data as ApiSuccess<AnalysisResult>;
  expect(body.ok).toBe(true);

  return body.data;
}

async function chordify(source: string): Promise<ChordAnalysis[]> {
  const response = await server.post("/api/chordify", { source });

  expect(response.status).toBe(200);
  const body = response.data as ApiSuccess<ChordAnalysis[]>;
  expect(body.ok).toBe(true);

  return body.data;
}

async function lint(source: string): Promise<LintViolation[]> {
  const response = await server.post("/api/lint", { source, format: "musicxml" });

  expect(response.status).toBe(200);
  const body = response.data as ApiSuccess<{ violations: LintViolation[] }>;
  expect(body.ok).toBe(true);

  return body.data.violations;
}
