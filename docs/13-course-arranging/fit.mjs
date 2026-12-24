// Measure the outer voices of Vellum's own hymn fixture. No score or audio is generated.
import { execFileSync } from "node:child_process";
import { Note } from "tonal";
import { createServer } from "vite";

const parts = JSON.parse(
  execFileSync(
    "python3",
    [
      "-B",
      "-c",
      `
import json
from music21 import converter
score = converter.parse("test/fixtures/bach-chorale-cmaj.xml")
print(json.dumps({
    part.partName: {str(n.offset): n.pitch.midi for n in part.flatten().notes}
    for part in score.parts
}))
`,
    ],
    { encoding: "utf8" }
  )
);

const vite = await createServer({
  server: { middlewareMode: true, hmr: false, watch: null },
  appType: "custom",
  logLevel: "error",
});
try {
  const { InstrumentModel } = await vite.ssrLoadModule("/src/lib/instrument-model.ts");
  const { loadBrowserProfile } = await vite.ssrLoadModule("/src/lib/browser-profiles.ts");
  const lute = InstrumentModel.fromProfile(loadBrowserProfile("baroque-lute-13"));
  // The fixture has a single soprano and bass attack together at each measure start.
  const onsets = Object.keys(parts.Soprano);
  function assess(key, scheme, transpose, melodyOctaves) {
    lute.setDiapasonScheme(scheme);
    const failures = [];
    const notAbove = [];
    for (const [index, t] of onsets.entries()) {
      const hi = parts.Soprano[t] + transpose + 12 * melodyOctaves;
      const lo = parts.Bass[t] + transpose;
      if (!lute.voicingsForChord([Note.fromMidi(hi), Note.fromMidi(lo)]).length)
        failures.push(index + 1);
      if (hi <= lo) notAbove.push(index + 1);
    }
    return {
      key,
      scheme,
      melodyOctaves,
      shapes: onsets.length - failures.length,
      total: onsets.length,
      failures,
      notAbove,
    };
  }
  // Compare retaining the original key with moving C major up to D major.
  // Octave placement here is a case study, never a default for other scores.
  console.table([
    assess("C", "a_minor", 0, 0),
    assess("C", "a_minor", 0, -1),
    assess("C", "a_minor", 0, -2),
    assess("D", "d_major", 2, -1),
  ]);
} finally {
  await vite.close();
}
