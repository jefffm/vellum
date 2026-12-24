# Fingering for the 13-course lute

Import MusicXML in the guided workflow and select the 13-course Baroque lute. Click **Fingering** in the score preview to open a separate view. The saved arrangement, playback and selection stay intact.

- **Clean** shows the tab alone.
- **Editorial** highlights pinned fingers, shifts, barrés, ornaments, unusual thumb use and other decisions.
- **Study** shows the full plan.
- **Compare Weiss placement on courses 1–6** lets the planner try alternative placements for the same pitches. The bass courses remain fixed. Clear the checkbox to return to the saved placements.

The same view modes are available for a structured 13-course engraving compiled using its returned reference. Direct engraving keeps explicit position inputs fixed.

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

These are Vellum’s editorial conventions. The player decides how much resonance and articulation suits the passage.

## Directing the planner

Supply the whole phrase to `engrave` with `instrument: "baroque-lute-13"` and the chosen `diapason_scheme`. The optional `fingering` field accepts `clean` (the default), `editorial` or `study`. The response includes one entry per event, including rests, in `fingering`. Bar and event numbers start at one. Notes stay in input order. Other instruments retain their ordinary engraving path.

- Use pitch entries to let the planner choose courses. Use position entries when a particular course and fret matter. Set `role` on a note or chord member to `bass`, `melody` or `inner` to carry the source voice across a register change.
- Optional `left` and `right` fields lock individual fingers. Ask for a correction by bar, event and course. An open course cannot take a left finger. A tied or left-slurred continuation cannot take a fresh right-hand pluck.
- Set `tie` on the outgoing note or chord member and repeat it at the next event, even across a barline. A chord-level tie sustains every member. The planner keeps each tied course and fret fixed. It can change the finger when a substitution is possible.
- Set `left_slur` on the destination of a hammer-on or pull-off between single notes. This is independent of the phrase marks `slur_start` and `slur_end`.
- A chord’s `attack` defaults to `together`. For `roll` or `broken`, list members in playing order. In `check_playability`, use the same attack for the onset. Both spread types still require a feasible left-hand shape.

## What the search knows

The [phrase planner](../../src/lib/lute-phrase.ts) searches paths through both hands together. It first tries the fewest fretted diapasons available at each event. If that cannot satisfy the phrase, it searches the other playable shapes too. In the player profile, courses 7–11 are available as a fallback. The existing guided instrument instance keeps all seven basses open. Courses 12–13 are always open. Each new stopped bass is identified in the engraving warnings.

The [left hand](../../src/lib/lute-left.ts) accounts for continued contact, available fingers for ornaments, changes of position and a contiguous barré per shape. The [right hand](../../src/lib/lute-right.ts) uses the voice roles, meter, plucking order, alternation, crossings and thumb travel. Actual plucking preferences can be overridden. Preparation and damping are suggested after the fingering path is chosen. Explicit ties protect intentional sustains.

For an explicit [Weiss comparison](weiss.md), set `placement: "weiss"` on a pitch-based engraving. Vellum learned how to rank course and fret choices on courses 1–6 from 34 Weiss-attributed settings. The default `ergonomic` option uses hand rules alone. Both modes use the same [playing practice](idiom-sources.md) for the individual fingers. A player still needs to judge reach, tempo, damping and tone. Manual corrections apply to the current engraving.
