# Weiss placement for the 13-course lute

Choose **Weiss comparison** below the tab in a saved 13-course arrangement. Vellum reconsiders eligible positions on courses 1–6, keeping the pitches, rhythm and existing bass positions. It checks the hands across the phrase. The comparison lists each changed pitch with its old and proposed course and fret. Use **Show change** or **Next change** to find it on the page. **Saved** returns to the stored positions.

To try just one grip, select a note or chord and choose a [shape](fingering.md#try-a-shape-and-save-a-version) beside **Saved shape**. Each comparison starts from the saved score. Playback and loops follow that version. Choose **Print** to try the visible proposal with the current marks. To adopt a proposal, choose **Review as new version**, check all changed positions, enter a rationale and choose **Save as new version** after validation.

For direct `engrave` calls, set `placement` to `weiss` on `baroque-lute-13` and supply pitch inputs wherever a change of course is welcome. Explicit positions stay fixed. The default `ergonomic` setting uses hand rules alone.

On the lute, a small change of position can change the tone. In the [placement test](../../src/lib/weiss.test.ts), the hand starts on course 1 at fret 5. For G4, Weiss placement stays at fret 5 on course 2. Ergonomic placement moves to fret 2 on course 1. An explicit left-hand slur keeps the note on the starting course in both modes.

## How closely did the planner match the tablature?

Each test withheld every piece in a key, then supplied just the upper pitches grouped by attack to both versions of the phrase planner. The six groups were A, B-flat, C, D and G major and E minor. A match required the complete set of courses and frets, regardless of input order. Only attacks with multiple possible placements count in the comparison.

| Method                                  | Exact matches out of 8,757 | Agreement |
| --------------------------------------- | -------------------------: | --------: |
| Previous ergonomic planner              |                      5,889 |     67.2% |
| First voicing from the instrument model |                      7,555 |     86.3% |
| Planner with Weiss placement            |                      7,840 |     89.5% |

Weiss placement improved on both comparisons in every key. B-flat major and E minor each have just one piece. All the pieces come from the same manuscript tradition. This measures agreement with written choices on the upper six courses. It tells us little about player comfort, performance tempo, other manuscripts or new repertoire. No player has rated the results.

## Source and exclusions

Tim Crawford, Michael Gale and David Lewis released the [ECOLM II metadata and editions database under CC0](https://github.com/DILewis/ECOLM2/tree/825c1a7ad3138216f2757ea6538ef6bbd1e31b38#readme). The source is the Haslemere Weiss manuscript, GB-HAdolmetsch MS II.B.2, source 99. These are raw manual TabCode encodings. The project rates one attribution to Silvius Leopold Weiss as confident and 33 as probable. The [extractor](../../scripts/weiss/extract.py) uses composer records and excludes all 16 tentative attributions. The rhythm font named “weiss” is irrelevant to authorship. Piece 319 had two current texts and the newer one was used once.

The extractor checks the baroque tuning, top pitch and seven bass intervals. It reads the six [fixed courses and TabCode fret alphabet](https://github.com/TimCrawford/ecolmeditor/blob/f83c4c485767501f2f5a8669c2a12b234425fe22/base.js) and leaves [bass groups](https://github.com/TimCrawford/ecolmeditor/blob/f83c4c485767501f2f5a8669c2a12b234425fe22/parser.js#L868-L920) out. It discards 13 malformed words and 133 uncertain attacks. Of the remaining 9,599 upper-course attacks, 148 had a written shape outside the [Vellum profile](../../instruments/baroque-lute-13.yaml). That leaves 10,522 note positions at 9,451 attacks. Rests, bass-only attacks, exclusions and piece boundaries break the chain. Unique placements can supply context but have no choice to predict.

## What Vellum learned

The [trainer](../../scripts/weiss/train.mjs) enumerates voicings from the pitches alone and merges equivalent assignments of a unison. A [conditional logit fit](../../scripts/weiss/fit.py) estimates costs for open courses, fret height, stretch, course span and movement between grips. During fitting, each choice is conditioned on its written neighbors. This is maximum pseudolikelihood. During evaluation and actual use the [planner](../../src/lib/lute-phrase.ts) searches the entire phrase without those written neighbors, scoring each grip and each transition once. Evaluation omits meter, precise durations, voice tags and finger marks. See the [per-key counts and edition IDs](../../scripts/weiss/results.json).

The shipped [coefficients](../../src/lib/weiss-weights.ts) use all 34 pieces. The bass preference, playability, ties, locks and plucking priorities still come first. Individual fingers, substitutions and damping remain editorial suggestions. The learned cost can change the course under a finger and therefore change the hand plan. It has no labels for which finger Weiss used.

## Reproduce the fit

Run from the Vellum root with the project JavaScript dependencies installed. The recorded run used Node 20.20.2, Python 3.14.4, NumPy 2.5.5 and SciPy 1.18.1. The statistical packages are training dependencies only.

```sh
work=$(mktemp -d)
curl -fsSL https://raw.githubusercontent.com/DILewis/ECOLM2/825c1a7ad3138216f2757ea6538ef6bbd1e31b38/ecolm-II-complete.sql -o "$work/ecolm.sql"
uv venv --python 3.14.4 "$work/venv"
uv pip install --python "$work/venv/bin/python" numpy==2.5.5 scipy==1.18.1
PATH="$work/venv/bin:$PATH" node scripts/weiss/train.mjs "$work/ecolm.sql"
```

The extractor verifies the dump's SHA-256 before reading the selected tables as text. It never executes SQL. The trainer writes only the weights and aggregate report. The app needs neither the database nor network access to score placements.
