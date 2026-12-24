import { luteCues } from "../../lib/lute-hands.js";
import type { FingeringEvent, FingeringMode } from "../../lib/lute-hands.js";
import type { EngraveParams } from "../../lib/engrave-schema.js";
import type { LyIndicator, LyLeaf } from "../../lib/ly-tree.js";

/**
 * Apply a resolved plan to the tab voice. A per-attack formatter receives
 * course numbers because LilyPond may reorder a chord's noteheads.
 */
export function applyLuteMarks(
  leaves: LyLeaf[],
  plan: FingeringEvent[],
  mode: FingeringMode,
  layers: EngraveParams["lute_layers"] = {}
): void {
  let actionLayout = false;
  const { left: leftHand = true, right: rightHand = true } = layers;
  const study = mode === "study";
  for (const [index, event] of plan.entries()) {
    const leaf = leaves[index];
    if (layers.ornaments === false) {
      leaf.indicators = leaf.indicators.filter((indicator) => indicator.kind !== "ornament");
    }
    if (mode === "clean") continue;
    const fingers: string[] = [];
    const cues = luteCues(event, mode, layers);
    for (const note of event.notes) {
      if (note.held) continue;
      const left = leftHand && (study || note.showLeft) ? note.left : undefined;
      const right = rightHand && !note.slur && (study || note.showRight) ? note.right : undefined;
      if (left || right) fingers.push(`(${note.course} "${left ?? ""}" "${right ?? ""}")`);
    }
    if (fingers.length) {
      leaf.indicators.push(
        mark(
          "before",
          `\\once \\set tablatureFormat = #(lute-fingers luteTabFormat '(${fingers.join(" ")}))`
        )
      );
    }
    if (cues.length) {
      if (!actionLayout) {
        leaf.indicators.push(mark("before", "\\luteActionLayout"));
        actionLayout = true;
      }
      // Attach the markup to the event, ahead of its trailing bar check.
      const end = leaf.indicators.findIndex(
        (indicator) =>
          indicator.kind === "bar_check" || (indicator.kind === "literal" && indicator.text === "}")
      );
      const items = cues.map((cue) => JSON.stringify(cue)).join(" ");
      const actions = mark("after", `_#(lute-actions '(${items}))`);
      leaf.indicators.splice(end < 0 ? leaf.indicators.length : end, 0, actions);
    }
  }
}

function mark(site: "before" | "after", text: string): LyIndicator {
  return { kind: "literal", text, site, tabOnly: true };
}
