import { expect, it } from "vitest";
import { loadBrowserProfile } from "./browser-profiles.js";
import { InstrumentModel } from "./instrument-model.js";
import { createBaroqueLuteInstance } from "./instrument-instance.js";
import type { EngraveParams, ChordEvent } from "./engrave-schema.js";
import { engrave } from "../server/lib/engrave.js";
import { analyzeLutePhrases } from "./lute-phrases.js";
import { phraseStudy } from "./lute-expression.js";

const model = InstrumentModel.fromProfile(
  loadBrowserProfile("baroque-lute-13"),
  createBaroqueLuteInstance("d_minor", { stoppedCourseCount: 11 })
);
// Hopkins, Three Kings of Orient (1863), pp. 12–13. The last two grips
// of the verse in D minor and the first bar of the interlude.
function study(events: ChordEvent[]) {
  const params: EngraveParams = {
    instrument: "baroque-lute-13",
    template: "french-tab",
    key: { tonic: "d", mode: "minor" },
    time: "3/8",
    bars: [{ events }],
  };
  const hands = engrave(params).fingering!;
  const phrase = analyzeLutePhrases(params, hands, [])[0];
  return phraseStudy(events, hands, new Map(), model, phrase);
}
const verse = (left: 1 | 4): ChordEvent[] => [
  {
    type: "chord",
    duration: "8",
    positions: [
      { input: "position", course: 2, fret: 2, role: "melody", left },
      { input: "position", course: 6, fret: 0, role: "bass" },
    ],
  },
  {
    type: "chord",
    duration: "4",
    positions: [
      { input: "position", course: 2, fret: 0, role: "melody" },
      { input: "position", course: 5, fret: 0, role: "bass" },
    ],
  },
];

it("withholds an upper gesture on a pinned fourth finger or a marked melody", () => {
  const open = verse(1);
  expect(study(open).cues.map((c) => c.name)).toContain("Tremblement");
  expect(study(verse(4)).cues.map((c) => c.name)).not.toContain("Tremblement");
  open[0].ornament = "mordent";
  expect(study(open).cues.some((c) => c.index === 0)).toBe(false);
});
it("a held bass frees the moving line for a connection without implying a suspension", () => {
  const passage: ChordEvent[] = [
    {
      type: "chord",
      duration: "4",
      positions: [
        { input: "position", course: 1, fret: 4, left: 3, role: "melody" },
        { input: "position", course: 4, fret: 0, tie: true, role: "bass" },
      ],
    },
    {
      type: "chord",
      duration: "8",
      positions: [
        { input: "position", course: 1, fret: 2, left: 1, role: "melody" },
        { input: "position", course: 4, fret: 0, role: "bass" },
      ],
    },
  ];
  const observed = study(passage);
  expect(observed.texture).toContain("1 of 2 attacks");
  expect(observed.cues.map((c) => c.name)).toEqual(expect.arrayContaining(["Tenue", "Coulé"]));
  expect(observed.cues.map((c) => c.name)).not.toContain("Possible suspension");
  expect(observed.harmony).toContain("no consecutive changes");
});
