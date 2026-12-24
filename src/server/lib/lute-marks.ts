import type { FingeringEvent, FingeringMode } from "../../lib/lute-hands.js";
import type { LyIndicator, LyLeaf } from "../../lib/ly-tree.js";

/**
 * Apply a resolved plan to the tab voice. A per-attack formatter receives
 * course numbers because LilyPond may reorder a chord's noteheads.
 */
export function applyLuteMarks(
  leaves: LyLeaf[],
  plan: FingeringEvent[],
  mode: FingeringMode
): void {
  if (mode === "clean") return;

  let actionLayout = false;
  const study = mode === "study";
  for (const [index, event] of plan.entries()) {
    const leaf = leaves[index];
    const fingers: string[] = [];
    const cues: string[] = [];
    const { shift, barre, attack, notes, prepare, damp } = event;

    if (shift) cues.push(`pos. ${shift}`);
    if (barre) {
      cues.push(`barré ${barre.fret} · ${barre.from}–${barre.to} (${barre.finger})`);
    }
    if (attack !== "together") {
      const order = notes.filter((n) => !n.held && !n.slur).map((n) => n.course);
      cues.push(`${attack} ${order.join("→")}`);
    }

    for (const note of notes) {
      const left = study || note.showLeft ? note.left : undefined;
      // Tied continuations can have no visible notehead. A substitution
      // must remain legible even when LilyPond hides that fret.
      if (note.substituteFrom && note.left) {
        cues.push(`c${note.course} ${note.substituteFrom}→${note.left}`);
      } else if (note.held && (study || left)) {
        cues.push(`hold ${note.course}${left ? ` (${left})` : ""}`);
      }
      if (note.held) continue;
      if (note.slur) cues.push("slur");
      const right = !note.slur && (study || note.showRight) ? note.right : undefined;
      if (left || right) fingers.push(`(${note.course} "${left ?? ""}" "${right ?? ""}")`);
    }

    if (prepare) cues.push(`prep p ${prepare}`);
    if (damp?.length) cues.push(`damp ${damp.join(",")}`);

    if (fingers.length) {
      leaf.indicators.push(
        mark("before", `\\once \\set tablatureFormat = #(lute-fingers '(${fingers.join(" ")}))`)
      );
    }
    if (cues.length) {
      if (!actionLayout) {
        leaf.indicators.push(mark("before", "\\luteActionLayout"));
        actionLayout = true;
      }
      // Attach the markup to the event, ahead of its trailing bar check.
      const end = leaf.indicators.findIndex((indicator) => indicator.kind === "bar_check");
      const items = cues.map((cue) => JSON.stringify(cue)).join(" ");
      const actions = mark("after", `_#(lute-actions '(${items}))`);
      leaf.indicators.splice(end < 0 ? leaf.indicators.length : end, 0, actions);
    }
  }
}

function mark(site: "before" | "after", text: string): LyIndicator {
  return { kind: "literal", text, site, tabOnly: true };
}
