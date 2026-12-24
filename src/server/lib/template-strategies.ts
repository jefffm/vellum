import type { EngraveBar, EngraveMusicEvent, EngraveParams } from "../../lib/engrave-schema.js";
import { assertAuthorityPathRuntime } from "../../lib/authority-path-runtime.js";
import type { InstrumentLyVars, EngraveTemplateId } from "../../lib/instrument-registry.js";
import {
  escapeLilyPondString,
  type LyContainer,
  type LyIndicator,
  type LyLeaf,
  type LyVariable,
  lyContainer,
  lyLyrics,
  lyNote,
  lyRest,
  lyRhythmicStaff,
  lyStaff,
  lyTabStaff,
  lyTabVoice,
  lyVoice,
  serializeLeafInline,
} from "../../lib/ly-tree.js";
import { parseTimeSignature } from "../../lib/music-utils.js";
import { scientificToLilyPond } from "../../lib/pitch.js";

export type TemplateResult = {
  scoreChildren: (LyLeaf | LyContainer)[];
  variables?: LyVariable[];
  warnings?: string[];
};

export function buildSoloStaff(
  musicLeaves: LyLeaf[],
  _vars: InstrumentLyVars,
  _params: EngraveParams,
  notationVoiceLeaves?: Array<{ id: string; leaves: LyLeaf[] }>
): TemplateResult {
  const voices = notationVoiceLeaves?.length
    ? notationVoiceLeaves.map((voice) => lyVoice(voice.id, stripTabStringIndicators(voice.leaves)))
    : [lyVoice("notation", stripTabStringIndicators(musicLeaves))];
  return {
    scoreChildren: [
      lyStaff(voices, {
        simultaneous: voices.length > 1,
        indicators: [{ kind: "literal", text: '\\clef "treble_8"', site: "before" }],
      }),
    ],
  };
}

export function buildSoloTab(
  musicLeaves: LyLeaf[],
  vars: InstrumentLyVars,
  _params: EngraveParams,
  diapasonTuning?: string
): TemplateResult {
  const withBlock = buildTabStaffWithBlock(vars, diapasonTuning);

  return {
    scoreChildren: [lyTabStaff([lyTabVoice("music", musicLeaves)], { withBlock })],
  };
}

export function buildFrenchTab(
  musicLeaves: LyLeaf[],
  vars: InstrumentLyVars,
  params: EngraveParams,
  diapasonTuning?: string
): TemplateResult {
  const withBlock = buildTabStaffWithBlock(vars, diapasonTuning);
  const rhythmLeaves = eventsToRhythmLeaves(params.bars, params);
  const lute = params.instrument === "baroque-lute-13";
  const noBeams: LyIndicator = { kind: "literal", text: "\\autoBeamOff", site: "before" };
  if (lute) {
    withBlock.push("\\luteFrenchStaff");
    musicLeaves.at(-1)?.indicators.push({ kind: "literal", text: "\\luteEnd", site: "after" });
  }

  return {
    scoreChildren: [
      lyRhythmicStaff(
        [
          lyVoice("rhythm", rhythmLeaves, {
            withBlock: ['\\remove "Note_performer"'],
            indicators: lute ? [noBeams] : [],
          }),
        ],
        {
          withBlock: [
            "\\override StaffSymbol.line-count = 0",
            '\\remove "Time_signature_engraver"',
            '\\remove "Clef_engraver"',
            ...(lute ? ["\\luteRhythmStaff"] : []),
          ],
          indicators: lute ? [] : [noBeams],
        }
      ),
      lyTabStaff([lyTabVoice("music", musicLeaves)], { withBlock }),
    ],
  };
}

export function buildTabAndStaff(
  musicLeaves: LyLeaf[],
  vars: InstrumentLyVars,
  _params: EngraveParams,
  diapasonTuning?: string
): TemplateResult {
  const withBlock = buildTabStaffWithBlock(vars, diapasonTuning);

  return {
    scoreChildren: [
      lyStaff([lyVoice("notation", stripTabStringIndicators(musicLeaves))], {
        indicators: [{ kind: "literal", text: '\\clef "treble_8"', site: "before" }],
      }),
      lyTabStaff([lyTabVoice("tab", musicLeaves)], { withBlock }),
    ],
  };
}

export function buildVoiceAndTab(
  musicLeaves: LyLeaf[],
  vars: InstrumentLyVars,
  params: EngraveParams,
  diapasonTuning?: string
): TemplateResult {
  const withBlock = buildTabStaffWithBlock(vars, diapasonTuning);
  const melodyLeaves = buildMelodyLeaves(params);
  const lyricsContent = buildLyricsContent(params);

  const variables: LyVariable[] = [
    {
      name: "melody",
      body: serializeLeavesInlineArray(melodyLeaves),
    },
  ];

  if (lyricsContent) {
    variables.push({
      name: "lyricsText",
      body: `\\lyricmode { ${lyricsContent} }`,
      braces: false,
    });
  }

  variables.push({
    name: "lute",
    body: serializeLeavesInlineArray(musicLeaves),
  });

  const scoreChildren: (LyLeaf | LyContainer)[] = [
    lyContainer("Staff", {
      name: "voice",
      simultaneous: true,
      children: [
        lyVoice("melody", [], {
          indicators: [{ kind: "literal", text: "\\melody", site: "before" }],
        }),
      ],
    }),
  ];

  if (lyricsContent) {
    scoreChildren.push(
      lyLyrics("melody", [], {
        indicators: [{ kind: "literal", text: "\\lyricsText", site: "before" }],
      })
    );
  }

  scoreChildren.push(
    lyTabStaff(
      [
        lyTabVoice("tab", [], {
          indicators: [{ kind: "literal", text: "\\lute", site: "before" }],
        }),
      ],
      { withBlock }
    )
  );

  return { scoreChildren, variables };
}

export function dispatchTemplate(
  templateId: EngraveTemplateId,
  musicLeaves: LyLeaf[],
  vars: InstrumentLyVars,
  params: EngraveParams,
  diapasonTuning?: string,
  notationVoiceLeaves?: Array<{ id: string; leaves: LyLeaf[] }>
): TemplateResult {
  assertAuthorityPathRuntime("authority.compiler.editorial-layout", "production");
  switch (templateId) {
    case "solo-staff":
      return buildSoloStaff(musicLeaves, vars, params, notationVoiceLeaves);
    case "solo-tab":
      return buildSoloTab(musicLeaves, vars, params, diapasonTuning);
    case "french-tab":
      return buildFrenchTab(musicLeaves, vars, params, diapasonTuning);
    case "tab-and-staff":
      return buildTabAndStaff(musicLeaves, vars, params, diapasonTuning);
    case "voice-and-tab":
      return buildVoiceAndTab(musicLeaves, vars, params, diapasonTuning);
    default:
      throw new Error(`Unknown template strategy: ${String(templateId)}`);
  }
}

/**
 * Build leading indicators (time/key/pickup) for a leaf position.
 */
export function buildLeadingIndicators(
  params: EngraveParams,
  bar: EngraveBar,
  isFirstLeaf: boolean,
  isFirstBar: boolean,
  isFirstInBar: boolean
): LyIndicator[] {
  const indicators: LyIndicator[] = [];

  if (isFirstLeaf) {
    if (params.pickup) {
      indicators.push({ kind: "partial", duration: params.pickup });
    }
    if (params.key) {
      indicators.push({ kind: "key_signature", tonic: params.key.tonic, mode: params.key.mode });
    }
    if (params.time) {
      indicators.push({ kind: "time_signature", ...parseTimeSignature(params.time) });
    }
  }

  if (isFirstInBar && !isFirstBar) {
    if (bar.key) {
      indicators.push({ kind: "key_signature", tonic: bar.key.tonic, mode: bar.key.mode });
    }
    if (bar.time) {
      indicators.push({ kind: "time_signature", ...parseTimeSignature(bar.time) });
    }
  }

  return indicators;
}

export function eventIdentityIndicators(event: EngraveMusicEvent): LyIndicator[] {
  if (!event.event_id) return [];
  const attributes = [
    `(class . "vellum-score-event")`,
    `(data-arrangement-event-id . "${escapeLilyPondString(event.event_id)}")`,
    ...(event.measure_id
      ? [`(data-measure-id . "${escapeLilyPondString(event.measure_id)}")`]
      : []),
  ].join(" ");
  const override = (grob: "NoteHead" | "TabNoteHead" | "Rest") => ({
    kind: "literal" as const,
    text: `\\once \\override ${grob}.output-attributes = #'(${attributes})`,
    site: "before" as const,
  });
  return event.type === "rest"
    ? [override("Rest")]
    : [override("NoteHead"), override("TabNoteHead")];
}

// Both voices must enter and leave written tuplets at the same instant.
export function tupletIndicators(event: EngraveMusicEvent): LyIndicator[] {
  const indicators: LyIndicator[] = [];
  if (event.tuplet_start) {
    const { actual_notes, normal_notes } = event.tuplet_start;
    indicators.push({
      kind: "literal",
      text: `\\tuplet ${actual_notes}/${normal_notes} {`,
      site: "before",
    });
  }
  if (event.tuplet_end) indicators.push({ kind: "literal", text: "}", site: "after" });
  return indicators;
}

/** Lute signs govern following attacks of the same length within a bar. */
export function eventsToRhythmLeaves(bars: EngraveBar[], params: EngraveParams): LyLeaf[] {
  const leaves: LyLeaf[] = [];
  const lute = params.instrument === "baroque-lute-13";
  let isFirstLeaf = true;

  for (let barIdx = 0; barIdx < bars.length; barIdx++) {
    const bar = bars[barIdx];
    const isFirstBar = barIdx === 0;

    for (let evIdx = 0; evIdx < bar.events.length; evIdx++) {
      const event = bar.events[evIdx];
      const isLastInBar = evIdx === bar.events.length - 1;
      const isFirstInBar = evIdx === 0;

      const indicators = buildLeadingIndicators(params, bar, isFirstLeaf, isFirstBar, isFirstInBar);
      indicators.push(...tupletIndicators(event));

      if (isLastInBar) {
        indicators.push({ kind: "bar_check" });
      }

      const previous = bar.events[evIdx - 1];
      if (event.type === "rest") {
        // TabStaff suppresses rests. Keep the visible rhythm sign selectable.
        if (lute && !event.spacer) indicators.push(...eventIdentityIndicators(event));
        leaves.push(lyRest(event.duration, !lute || !!event.spacer, indicators));
      } else if (
        lute &&
        previous &&
        previous.type !== "rest" &&
        previous.duration === event.duration &&
        !previous.tuplet_end &&
        !event.tuplet_start &&
        !event.tuplet_end
      ) {
        leaves.push(lyRest(event.duration, true, indicators));
      } else {
        leaves.push(lyNote("c'", event.duration, indicators));
      }

      isFirstLeaf = false;
    }
  }

  return leaves;
}

/**
 * Build the \with block entries for a TabStaff based on instrument vars.
 */
export function buildTabStaffWithBlock(vars: InstrumentLyVars, diapasonTuning?: string): string[] {
  const entries: string[] = [];
  entries.push(`tablatureFormat = \\${vars.tabFormat}`);
  entries.push(`stringTunings = \\${vars.stringTunings}`);

  if (vars.diapasons) {
    // A selected bass tuning is emitted inline; otherwise use the instrument default.
    entries.push(`additionalBassStrings = ${diapasonTuning ?? `\\${vars.diapasons}`}`);
  }

  if (vars.tabVoice) {
    entries.push(`tabStaffLineLayoutFunction = \\${vars.tabVoice.lineLayout}`);
  }
  return entries;
}

/**
 * Build melody LyLeaf nodes from the melody params (for voice-and-tab).
 */
export function buildMelodyLeaves(params: EngraveParams): LyLeaf[] {
  if (!params.melody) return [];

  const leaves: LyLeaf[] = [];

  for (const bar of params.melody.bars) {
    for (let evIdx = 0; evIdx < bar.events.length; evIdx++) {
      const event = bar.events[evIdx];
      const isLastInBar = evIdx === bar.events.length - 1;
      const indicators: LyIndicator[] = [];

      if (isLastInBar) {
        indicators.push({ kind: "bar_check" });
      }

      if (event.type === "note") {
        const lyPitch = scientificToLilyPond(event.pitch);
        leaves.push(lyNote(lyPitch, event.duration, indicators));
      } else {
        leaves.push(lyRest(event.duration, false, indicators));
      }
    }
  }

  return leaves;
}

/**
 * Extract lyrics text from melody events (for voice-and-tab).
 */
export function buildLyricsContent(params: EngraveParams): string | null {
  if (!params.melody) return null;

  const syllables: string[] = [];

  for (const bar of params.melody.bars) {
    for (const event of bar.events) {
      if (event.type === "note" && event.lyric) {
        syllables.push(event.lyric);
      }
    }
  }

  return syllables.length > 0 ? syllables.join(" ") : null;
}

/**
 * Serialize a flat array of leaves into an inline string (for variable bodies).
 * Uses the shared serializeLeafInline from ly-tree.ts.
 */
export function serializeLeavesInlineArray(leaves: LyLeaf[]): string {
  return leaves.map((leaf) => serializeLeafInline(leaf)).join(" ");
}

function stripTabStringIndicators(leaves: LyLeaf[]): LyLeaf[] {
  return leaves.map((leaf) => {
    const indicators = stripTabOnlyIndicators(leaf.indicators);

    if (leaf.type === "chord") {
      return {
        ...leaf,
        pitches: leaf.pitches.map((pitch) => pitch.replace(/\\\d+$/, "")),
        indicators,
      };
    }

    return {
      ...leaf,
      indicators,
    };
  });
}

function stripTabOnlyIndicators(indicators: LyIndicator[]): LyIndicator[] {
  return indicators.filter((indicator) => {
    if (indicator.kind !== "literal") return true;
    if (indicator.tabOnly) return false;
    if (indicator.site === "before") return true;
    return !/^\\\d+$/.test(indicator.text) && !indicator.text.startsWith("^\\markup");
  });
}
