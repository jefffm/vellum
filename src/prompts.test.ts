import { describe, expect, it } from "vitest";
import { loadAllBrowserProfiles, loadBrowserProfile } from "./lib/browser-profiles.js";
import { buildSystemPrompt } from "./prompts.js";

describe("buildSystemPrompt", () => {
  it("includes all required sections with instrument profiles", () => {
    const profiles = loadAllBrowserProfiles();
    const prompt = buildSystemPrompt(profiles);

    // Role description
    expect(prompt).toContain("Vellum");
    expect(prompt).toContain("music arrangement specialist");

    // All tool names
    for (const tool of [
      "tabulate",
      "voicings",
      "check_playability",
      "alfabeto_lookup",
      "engrave",
      "compile",
      "analyze",
      "lint",
      "theory",
      "transpose",
      "diapasons",
      "fretboard",
    ]) {
      expect(prompt).toContain(`\`${tool}\``);
    }

    // Instrument profiles
    expect(prompt).toContain("baroque-lute-13");
    expect(prompt).toContain("baroque-guitar-5");

    // Workflow steps
    expect(prompt).toContain("source file");
    expect(prompt).toContain("MusicXML");

    // Source-file-first warning
    expect(prompt).toContain("working from memory");
    expect(prompt).toContain("verify the pitches against a reference score");
  });

  it("includes engrave-first tablature workflow", () => {
    const prompt = buildSystemPrompt([]);

    expect(prompt).toContain("structured musical data");
    expect(prompt).toContain("EngraveParams");
    expect(prompt).toContain("Never write raw LilyPond syntax for tab instruments");
    expect(prompt).toContain("solo-tab");
    expect(prompt).toContain("french-tab");
    expect(prompt).toContain("tab-and-staff");
    expect(prompt).toContain("voice-and-tab");
    expect(prompt).not.toContain("unsupported v2 templates");
    expect(prompt).toContain("maintained template");
    expect(prompt).toContain("grand-staff");
    expect(prompt).toContain("alfabeto_lookup");
    expect(prompt).toContain("alfabeto_chord");
    expect(prompt).toContain('chord_name: "G major"');
    expect(prompt).toContain("When converting an existing LilyPond file");
    expect(prompt).toContain("do not hand-write replacement TabStaff LilyPond");
    expect(prompt).toContain("For small edits to an existing LilyPond file");
  });

  it("keeps right-hand advice out of the 13-course lute's physical constraints", () => {
    const lute = loadBrowserProfile("baroque-lute-13");
    const prompt = buildSystemPrompt([lute]);

    expect(lute.constraints.join(" ")).not.toMatch(/thumb|campanella/i);
    expect(prompt).not.toMatch(/thumb-under|thumb plays courses 4-13/i);
    expect(prompt).toContain("thumb outside");
    expect(prompt).toContain("damping");
  });

  it("includes the fail-closed authorized alfabeto workflow", () => {
    const prompt = buildSystemPrompt([]);

    expect(prompt).toContain("Baroque Guitar Arrangement — Authorized Alfabeto");
    expect(prompt).toContain("exact activated chart release");
    expect(prompt).toContain("`review_required` as a terminal authority result");
    expect(prompt).toContain("There is no built-in historical chart default");
    expect(prompt).not.toContain("Tyler Universal chart is the default");
    expect(prompt).not.toContain('chart_id: "foscarini"');
  });

  it("includes profile-scoped continuo reasoning", () => {
    const prompt = buildSystemPrompt([]);

    expect(prompt).toContain("Figured Bass and Continuo");
    expect(prompt).toContain("every figure");
    expect(prompt).toContain("supported 4-3 suspension");
    expect(prompt).toContain("explicit Realization Profile");
    expect(prompt).toContain("Continuo Reduction");
    expect(prompt).toContain("separate semantic playback parts");
  });

  it("includes imitative counterpoint preservation reasoning", () => {
    const prompt = buildSystemPrompt([]);

    expect(prompt).toContain("Imitative Counterpoint and Intabulation");
    expect(prompt).toContain("ordered subject entries");
    expect(prompt).toContain("interval-rhythm shape");
    expect(prompt).toContain("course collisions");
    expect(prompt).toContain("source-voice lineage");
  });

  it("includes mandatory compile and bounded retry policy", () => {
    const prompt = buildSystemPrompt([]);

    expect(prompt).toContain("immediately call the `compile` tool with SVG output");
    expect(prompt).toContain("without asking the user for permission");
    expect(prompt).toContain('Do not send interim text like "I\'ll do that next"');
    expect(prompt).toContain("missing LilyPond");
    expect(prompt).toContain("do not create a final artifact");
    expect(prompt).toContain("at most 3 compile attempts");
    expect(prompt).toContain('Never say variants of "proceed and I will compile/fix it"');
    expect(prompt).toContain("Only report success after `compile` returns an SVG or PDF artifact");
    expect(prompt).toContain("tab-first validated generation");
    expect(prompt).toContain("No string for pitch");
  });

  it("works with an empty instrument list", () => {
    const prompt = buildSystemPrompt([]);

    expect(prompt).toContain("Vellum");
    expect(prompt).toContain("`compile`");
    expect(prompt).toContain("`engrave`");
    expect(prompt).toContain("`lint`");
    expect(prompt).not.toContain("## Instruments");
  });

  it("stays within rough token budget", () => {
    const profiles = loadAllBrowserProfiles();
    const prompt = buildSystemPrompt(profiles);
    const roughTokens = prompt.length / 4;

    expect(roughTokens).toBeLessThan(8000);
  });
});
