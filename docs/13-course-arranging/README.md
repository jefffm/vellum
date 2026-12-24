# Arranging for the 13-course Baroque lute in Vellum

## From MusicXML to the stand

1. Upload a `.musicxml`, `.xml` or `.mxl` file in guided import. Choose **13-course baroque lute** under **Output format(s)** and clear the guitar if you only want lute. If you create several arrangements, use **Output** to switch to the lute.
2. The saved score opens in **Study** with both hands marked. Check the tuning, the seven diapason pitches and the fretted courses above the tab. New guided arrangements start in D minor with frets on courses 1–11. Vellum favors open diapasons and uses stops on 7–11 as a fallback. Courses 12–13 are open only. Earlier scores saved with frets on 1–6 retain that setup.
3. Select a note or chord to compare playable shapes, or choose **Weiss comparison** to reconsider upper-course placements across the score. **Playback and loops follow the saved score.** Try the suggested fingering on your lute as the passage repeats. Choose **Saved** to restore the original placements.
4. Choose **Print** to send the current reading to your printer or save it as a PDF. The printout includes any previewed placements, visible marks and your course 13 sign. To keep changed positions, choose **Review as new version**, check the changes, enter a rationale and choose **Save as new version** after validation. The previous version remains available.

See [Fingering for the 13-course lute](fingering.md) for the signs, practice controls and print options. [Weiss placement](weiss.md) explains what the comparison learned and how to repeat the training.

## Working with the agent

A useful request is “Keep the soprano rhythm and bass motion. Compare staying in the original key with moving the tune to avoid retuning. Show me where you had to thin the texture.”

- The browser keeps score attachments local and sends only the instruction for the authorization step. The agent can pass `attachment:<filename>` to analysis or lint. Analysis returns timed, named parts with rests, ties and individual chord pitches. Lint is optional and accepts MusicXML only. It still follows the highest member of a chord within a single voice.
- Direct `engrave` calls start in `clean`. Set `fingering` to `study` for the full hand plan on the page. The engraving warnings identify stopped diapasons.
- Use the same `diapason_scheme` with transposition, position lookup, voicing, playability and engraving. The checker verifies pitches, keeps held courses occupied and checks simultaneous fingering choices together. Onsets count quarter notes from the start of each bar. Split cross-bar holds at the barline, retaining the course. Individual chord members can tie into the following event.
- The agent can compile the exact engraving using the source reference returned by the tool. The preview follows the latest request and labels stale output on failure.
- The [MusicXML test](../../test/e2e/lute-musicxml.test.ts) keeps C major and lowers the soprano by an octave, checks every position and duration and compiles the eight bars with LilyPond. The [sustain test](../../test/e2e/lute-sustain.test.ts) checks a held retuned bass.

## Original review of `db8784b` · 24 December 2026

The findings below describe that revision. The main question was how to preserve the tune, bass motion and voice timing through fingering and engraving while giving the player control over the phrase.

## What the player should see before the first draft

The [current SATB fixture](../../test/fixtures/bach-chorale-cmaj.xml) has simultaneous soprano and bass attacks at the start of each measure. The [fit probe](fit.mjs) checks all eight attacks against the player profile.

| Choice                            | Attacks with a joint fingering | What changes                                      |
| --------------------------------- | -----------------------------: | ------------------------------------------------- |
| C major, written registers        |                         0 of 8 | The soprano is above the lute’s range.            |
| C major, soprano down one octave  |                         8 of 8 | Outer voices keep their order.                    |
| C major, soprano down two octaves |                         8 of 8 | The soprano ceases to be above the bass in bar 2. |
| D major, soprano down one octave  |                         7 of 8 | The last grip is unavailable.                     |

For this test the C cases use the natural bass pitches in `a_minor`. The D case uses `d_major`. These counts describe simultaneous shapes. They leave the inner voices and transitions for the player to judge.

The original conversion test at `db8784b` takes the top pitch of the first four sonorities, filters out unmappable pitches and returns early if none remain. **All four disappeared here.** Even a surviving pitch is written as a quarter note, while each source sonority lasts three beats. This test can pass without attempting to engrave or compile.

## Repair the path from source to stand

### Keep a readable source alongside an editable arrangement

- **Get the request through.** In a local probe, an ordinary user message survived, while a `user-with-attachments` message became an empty array, losing both the instruction and document. [Agent setup](../../src/main.ts#L92-L103) uses the core converter. The current proxy authorizes text separately. Preserve the attachment for local tools without folding score bytes into the owner’s request. The stock picker advertises `.xml`, but omits `.musicxml`, `.mxl` and `.ly`. Give score files a real import path with clear feedback about formats.
- **Parse once.** The [analysis helper](../../src/server/theory.py#L70-L78) returns ranges and chord summaries. Even the duration available from `chordify` disappears in [route normalization](../../src/server/lib/theory-route.ts#L140-L151). Retain source event IDs, part and voice, measure, exact onset and release, spelled pitch, rests and ties. Keep analysis as annotations. A chord label cannot distinguish a held bass from a repeated attack.
- **Make edits local.** Give the arrangement its own revision and link each note to the source where applicable. Record octave moves, omitted doublings, shortened sustains and added material. Pin decisions the player likes. Let them compare alternate fingerings or undo a phrase without regenerating the surrounding music. The [existing save API](../../src/server/lib/arrangement-route.ts#L73-L96) accepts metadata alongside LilyPond. Expose save and reopen in the workbench and restore these decisions with the score.

### Give every tool the same instrument and the same clock

- **Tuning is a choice for the piece.** The D-major lookup gives F♯2 on open course 8. `tabulate` finds no F♯2, and resolving an engraving with `diapason_scheme: "d_major"` still returns F2. [The model already supports switching](../../src/lib/instrument-model.ts#L147-L177). [Resolution](../../src/server/lib/engrave.ts#L95-L102) and [the template](../../src/server/lib/template-strategies.ts#L244-L255) use defaults. Resolve a single tuning per revision and use it for candidate search, checking, display and output. Show the player only the courses that need retuning. A key change alone should never silently retune a string.
- **Check notes that sound together.** [The checker](../../src/tools.ts#L193-L241) groups a whole bar as simultaneous. It flags repeated use of a course even if the player intends successive notes. Conversely, it accepted F4 on open course 13, which sounds A1. It also accepted a pitch-only B4 and C5 together, even though both require course 1 and `voicings` returns no shape. Verify that each position sounds the requested pitch. Solve overlapping notes jointly, including sustained notes across barlines. Distinguish an intentional early release from a conflict.
- **Keep independent voices through engraving.** [A chord shares one duration and tie](../../src/lib/engrave-schema.ts#L47-L65) and [the French template](../../src/server/lib/template-strategies.ts#L42-L63) emits one tab voice. Model the attacks for the rhythm signs separately from how long each course should ring. Reuse [simultaneous containers](../../src/lib/ly-tree.ts#L113-L143). The [handwritten diapason fixture](../../test/fixtures/diapason-test.ly) already demonstrates independent voices, but bypasses the structured input.

### Let code carry the score through rendering

[The prompt](../../src/prompts.ts#L49-L57) asks the model to pass the engraved source to `compile`. The [engrave tool](../../src/server-tools.ts#L49-L70) puts it in UI details. The default provider sees a success message and warnings. Compile the exact returned source automatically. Give the model the revision, diagnostics and a way to inspect a passage. The preview, save and export should all refer to that revision.

A real one-bar French-tab rest probe got an SVG and a report of **three bars and three voices**. [The counters](../../src/server/lib/compile-route.ts#L258-L267) include the rhythm and hidden playback staves. Use the score for musical counts. The same engraved source failed `lint` with HTTP 500. [The endpoint](../../src/server/lib/theory-route.ts#L58-L68) discards format and rule selection. [The Python checker](../../src/server/theory.py#L55-L112) tries to parse the LilyPond as input and pairs voices by note index. Check the timed draft directly and report when a check did not run.

## Where the model should have freedom

The [quality criteria](../../SPEC.md#L1342-L1354) reward keeping every playable note and eliminating parallels. For a new piece this can penalize the very features the player wants to preserve. A doubled line can be the hook. A reachable inner note can get in the way of a suspension. Keep physical impossibilities and explicit player locks binding. Make stretch comfort, density, open-string color and style-specific counterpoint advice explainable preferences.

| Give the model this question                         | What the tools should calculate                                                                                                                                       |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which key and register keep the tune intact?         | Compare the actual phrase under candidate tunings. Name the bars with missing basses, crossings, octave breaks and retunings.                                         |
| What can I thin without losing the harmony?          | Identify doublings, inversions, suspensions and resolutions against the bass. Let the model choose which color or moving line matters. Show exactly what was removed. |
| Can I keep this note ringing through the next shape? | Search successive positions with the held course reserved. Explain where a shift, a new course or an early release changes the result.                                |
| Can I make this passage lighter?                     | Compare a sparse outer-voice version with a broken texture. Show changes to attacks, sustain and hand movement while respecting locked notes.                         |

Keep the individual lookup tools available for inspection. Today [transpose](../../src/transpose.ts#L48-L68) compares only range endpoints, returns a fixed key list and omits the transposed pitches from the model’s text. The [campanella score](../../src/lib/instrument-model.ts#L120-L144) cannot break a tie. Valid assignments for the same chord already have the same number of distinct courses and open strings were ranked first. Ringing across **successive** attacks is where the choice matters.

## What everystate found

I modeled a single preview with two successful compile requests in one assistant turn, the smallest case where responses can overtake each other. The proposed policy is that once the latest request is displayed it stays displayed until the player changes the selection. [Vellum’s listener](../../src/main.ts#L341-L356) paints every successful completion.

The real agent and listener with a scripted assistant, mock HTTP responses and a minimal DOM produced this trace.

> Request A → request B → B finishes and is shown → A finishes and replaces B. The transcript still lists A, B.

Everystate matched all five observations including the initial state and found the violation of `LatestRemains`. The [guarded model](Filter.cfg) passes both completion orders. The updated preview uses the active call ID. A fresh implementation trace matched all five observations under the guarded model, with B still displayed after A finished. Failed renders leave the previous preview labeled as an older result. The experiment covers successful overlapping calls within a turn. Use direct tests for pitch, duration and tuning, and a player’s judgment for phrasing.

## What to collect

See [13-course playing practice](idiom-sources.md) for matched score and tablature sources, examples of alternative bass choices, and the evidence behind Vellum’s fingering and damping advice.

**Start with an evaluation set.** The existing fixtures can already expose source loss, tuning mismatches and broken sustain. For musical judgment, retain source passages the player can use, the accepted 13-course version, the rejected alternative and the reason for the choice. Include tuning, voice priorities, course choices, release decisions and what felt awkward at playing tempo. An accepted edit paired with “this cut off the bass” tells Vellum something a pile of final scores cannot.

For idiom, index appropriate historical passages by the problem they solve, such as carrying a suspension over a bass change or thinning a cadence. Keep provenance, permitted uses, instrument and actual tuning with each example. The [Lute Society catalogue](https://www.lutesociety.org/lute-portal/annotated-catalogue-of-historical-lute-manuscripts) identifies 13-course French tablature such as the Rosani manuscript and distinguishes sources with mixed course counts. [ECOLM](https://www.doc.gold.ac.uk/isms/ecolm/) is useful for studying encoding. Neither establishes paired examples of how this player wants new music arranged.

Use held-out pieces to compare drafts with and without retrieved examples. Look for fewer corrections at the instrument and better preservation of the intended lines. Broad collection and fine-tuning can wait until examples demonstrably help.

## The first workflow worth shipping

Import the hymn from the UI. Identify the soprano and bass from their parts. Compare the options above and let the player choose. Preserve every selected attack and duration under the chosen shifts, or surface the exact unresolved event. Verify each course against the chosen tuning. Render French tab from that same draft. Revise a selected passage, reopen it and confirm the other decisions and the displayed revision stayed intact. Use the independent bass fixture to check sustain, which the hymn’s aligned attacks cannot exercise.

## Reproducing the review

From the Vellum root with project dependencies installed and the sibling everystate checkout available, run the following. The fit probe reads the bundled fixture and prints counts only. The preview probe uses no live provider. The [recorded trace](trace.jsonl) captures the original bug. The live probe exercises the fixed listener.

```sh
nix develop
d=docs/13-course-arranging
node "$d/fit.mjs"
trace=$(mktemp)
node "$d/repro.mjs" > "$trace"
checker=../everystate/bin/everystate.mjs
node "$checker" conform -behavior -trace "$d/trace.jsonl" "$d/Preview.tla"
node "$checker" -config "$d/Filter.cfg" "$d/Preview.tla"
node "$checker" conform -config "$d/Filter.cfg" -behavior -trace "$trace" "$d/Preview.tla"
rm "$trace"
```

The first conformance command intentionally reports an invariant violation. The following commands check the guarded [model](Preview.tla) and compare the live implementation trace with it. The review used everystate `28fd7c5`, LilyPond 2.24.4 and music21 9.7.1. No live model, player trial or training run was involved.
