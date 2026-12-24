# Fingering for the 13-course lute

[Import MusicXML](README.md#from-musicxml-to-the-stand) and choose **13-course baroque lute**. The saved arrangement opens directly in **Study**. Check the tuning and fretted courses above the score. New guided arrangements allow stops on 1–11. Earlier versions saved with frets on 1–6 keep all seven diapasons open.

## Reading and printing

- **Study** shows the full suggested fingering. **Editorial** keeps selected cues such as finger substitutions, position changes and unusual thumb use. **Clean** hides both hands and action cues.
- **Left hand** and **Right hand** control the finger marks independently. **Shifts** includes position changes, barrés and spread attacks. Thumb preparation appears with both **Shifts** and **Right hand** enabled. **Damping** names the courses to silence.
- **Ornaments** works in every mode, including **Clean**. The MusicXML import recognizes trills, mordents, inverted mordents and turns. The lute part takes the first supported mark from the principal voice at an attack. Hiding a mark leaves the underlying fingering plan intact.
- **Course 13** lets you display `13`, `6` or `?`. New guided scores use `13`. Older scores can open with `?`. This choice affects the sign alone and makes no claim about a manuscript’s practice.
- Choose **Print** or press **Ctrl+P** (**⌘P** on Mac). Pick a printer or **Save as PDF**. The complete part uses the current placements, mode, layers and course 13 sign. You can print a proposed change for a trial at the instrument before saving it. Choose **Saved** first to print the stored positions.

The six lines run from course 1 at the top to course 6 at the bottom. The letter `a` means open and `b` means first fret. Read simultaneous basses below the staff from higher to lower course. Open courses 7–12 use `a`, `/a`, `//a`, `///a`, `4` and `5`. For example, `4b` means course 11 stopped at the first fret.

A diamond marks a whole note and a plain stem a half note. One flag means a quarter, two an eighth and three a sixteenth. Carry the last written value through repeated attacks until the next sign. The rhythm is restated at the start of each bar and after a rest.

## Phrasing and cadences

Choose **Phrasing** on a saved lute arrangement. Select a phrase or click a grip. **Show arrival** finds the last sounding attack. **Play as** lets you interpret a close as a breath between phrases, a section boundary, a return or a final cadence. The guide identifies rests, section headings, double bars and written repeats. A terminal interlude suggests a possible return. Only the actual score controls playback. Older imports retain their notes, but recovering previously discarded headings requires a new import.

Try the [D-minor MusicXML](../../test/fixtures/hopkins-1863-d-minor.musicxml) of the melody and lowest accompaniment line from [Hopkins’s 1863 printing, pp. 12–13](https://hymnary.org/hymn/CHS1863/12). Compare the second statement in bars 5–8 with bars 1–4. At bar 15 the A–D bass supports a dominant reading, though these two parts omit the third of the preceding chord. At bar 32 the B-flat–F bass suggests a local close in the relative major. Try changing the interlude from **Return** to **Final** and compare the available cues.

Check a cue to add it in italics below the tab. A **tenue** calls attention to a written hold. A **possible suspension** requires preparation, a dissonance over a changed bass and a step down on the same course. **Spread** calls attention to a grip whose voices can be distinguished. The guide checks the current hand for a **tremblement** (trill), **pincé** (lower ornament), **port de voix** (lower approach) or **coulé** (connection). The checks cover aspects of reach and finger availability. Test the exact ornament, speed and release at the instrument. The [French ornament vocabulary](https://pages.stolaf.edu/performinghistory/ornamentation-and-style-in-the-music-of-17th-18th-century-france/) supplies editorial terms. [Weiss comparison data](weiss.md) describes observed texture and written bar endings. It supplies no ornament assignments.

Use **Study** or **Editorial** and leave the guide open for **Print**. **Clean** or closing the guide hides these editorial marks. **Ornaments** controls the optional graces as well as the imported signs. The browser remembers choices for this arrangement version. Cues depend on the displayed grip, so changing placement can hide a mark. These notes stay local to the reader and its native printout. The saved arrangement, literal playback and separate LilyPond download are unchanged.

## Try a shape and save a version

1. Click one note or chord, or focus it and press **Enter** or **Space**. Compare **Saved shape** with the available alternatives. Read courses across the diagram and frets down. Circles mark open courses and digits show the left fingers. **Reach**, **Sustain** and **Top line** describe the stretch, what can ring and how the upper voice moves between courses.
2. Choose a shape to try it in the score. Each shape starts from the saved positions and passes a check across the phrase. Changing the selection ends a single-shape preview. [Weiss comparison](weiss.md) considers upper-course placements throughout the score. Use **Saved** to return at any time.
3. **Playback and loops follow the saved version.** Drag across a passage or Shift-click its last event to extend a selection. Use **Loop selection** to repeat it and **Practice & mix** for speed and levels. **Selection tools** opens the **Inspector** for actions such as editing or recording a playtest. **Chat & projects** opens the project and conversation panel.
4. To keep changed course and fret positions, choose **Review as new version**. Inspect the proposed changes, expand **Edit exact positions and sounding strings** if needed and enter a rationale. Resolve any blocking findings, then choose **Save as new version**. Vellum reruns the Preservation Audit and opens the new version. The parent remains available. **Discard staged edits** closes the review without saving.

## Reading a mark

| Mark                                      | Meaning                                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Small digit to the left of the fret       | Left index through little finger, 1 to 4. An open course needs no left finger.                                                   |
| Italic letter to the right                | Right thumb, index, middle or ring finger, _p i m a_.                                                                            |
| pos. 3                                    | Move to third position. The cue may appear during an open course so you can move early.                                          |
| barré 2 · 1–3 (1)                         | Cover courses 1 through 3 at fret 2 with finger 1.                                                                               |
| c3 1→2                                    | On course 3 replace finger 1 with 2 while sustaining the note.                                                                   |
| hold 3 (2)                                | Keep finger 2 on course 3. Do not pluck again.                                                                                   |
| slur                                      | Sound the destination with the left hand.                                                                                        |
| prep p 8                                  | Rest the thumb on course 8 in advance of its attack.                                                                             |
| damp 8                                    | Silence course 8. A rest stroke may already stop the previous course in a descending bass.                                       |
| roll or broken followed by course numbers | Follow the listed order within the chord. These are performance cues. For precise rhythmic offsets, enter separate timed events. |

A short curve marks a hold or left-hand slur. Action cues can spell out the hold, substitution or playing order. These are Vellum’s editorial conventions. The player decides how much resonance and articulation suits the passage.

## Directing the planner

For direct engraving, supply the whole phrase to `engrave`, set `instrument` to `baroque-lute-13` and choose the `diapason_scheme`. The optional `fingering` field defaults to `clean`. Choose `editorial` or `study` for marked tab. The returned `fingering` plan includes one entry per event, including rests, in every mode. Bar and event numbers start at one. Notes stay in input order.

Use `course_13_sign` for the printed bass sign. The optional `lute_layers` fields are `left`, `right`, `shifts`, `damping` and `ornaments`. Set a field to `false` to hide that layer. When the agent compiles the returned engraving reference, the preview’s **Fingering** menu switches between the three modes.

- Use pitch entries to let the planner choose courses. Use position entries when a particular course and fret matter. Set `role` on a note or chord member to `bass`, `melody` or `inner` to carry the source voice across a register change.
- Optional `left` and `right` fields lock individual fingers. Ask for a correction by bar, event and course. An open course cannot take a left finger. A tied or left-slurred continuation cannot take a fresh right-hand pluck.
- Set `tie` on the outgoing note or chord member and repeat it at the next event, even across a barline. A chord-level tie sustains every member. The planner keeps each tied course and fret fixed. It can change the finger when a substitution is possible.
- Set `left_slur` on the destination of a hammer-on or pull-off between single notes. This is independent of the phrase marks `slur_start` and `slur_end`.
- A chord’s `attack` defaults to `together`. For `roll` or `broken`, list members in playing order. In `check_playability`, use the same attack for the onset. Both spread types still require a feasible left-hand shape.

## What the search knows

The [phrase planner](../../src/lib/lute-phrase.ts) searches paths through both hands together. It first tries the fewest fretted diapasons available at each event. If that cannot satisfy the phrase, it searches the other playable shapes too. Courses 7–13 are retunable diapasons. The player profile allows stops on 7–11 as a fallback. Courses 12–13 are always open. Each new stopped bass is identified in the engraving warnings.

The [left hand](../../src/lib/lute-left.ts) accounts for continued contact, available fingers for ornaments, changes of position and a contiguous barré per shape. The [right hand](../../src/lib/lute-right.ts) uses the voice roles, meter, plucking order, alternation, crossings and thumb travel. Actual plucking preferences can be overridden. Preparation and damping are suggested after the fingering path is chosen. Explicit ties protect intentional sustains.

For an explicit [Weiss comparison](weiss.md), set `placement` to `weiss` on a pitch-based engraving. Vellum learned how to rank course and fret choices on courses 1–6 from 34 Weiss-attributed settings. The default `ergonomic` option uses hand rules alone. Both modes use the same [playing practice](idiom-sources.md) for the individual fingers. A player still needs to judge reach, tempo, damping and tone. Manual corrections apply to the current engraving.

## Screen, print and manuscript editions

The [responsive SVG reader](../../src/lute-sheet.ts) reflows the tab as the window or zoom changes. Selection and playback markers stay linked to the score events. Print uses the same vector letters and reflows the entire piece for paper, independent of screen zoom, chat and selection. Each system stays together, including the basses and action cues. Switch off browser headers and footers in the print dialog if you see a URL or date.

Guided 13-course scores open and print without running an external compiler. Vellum retains the source with the saved version. For the separate [LilyPond](../../instruments/baroque-lute-13.ily) layout, choose **Inspector → Download LilyPond PDF**. This optional export needs the LilyPond sandbox and can have different line breaks and letterforms.

The MEI edition workspace uses Verovio. In a local check with Verovio `6.2.0-43f8060`, changing course 11 from open to first fret in a copy of the [diapason fixture](../../src/lib/mei-edition-fixtures.ts) produced the same SVG glyph reference, `EBE4`, in both cases. The arrangement reader and PDF distinguish `4` from `4b`.
