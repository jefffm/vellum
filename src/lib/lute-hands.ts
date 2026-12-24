import type { EngraveParams, EngraveResult } from "./engrave-schema.js";

/** Internal hand states follow the input order of chord members. */
export type LeftFinger = 1 | 2 | 3 | 4;
export type RightFinger = "p" | "i" | "m" | "a";
export type Attack = "together" | "roll" | "broken";
export type FingeringMode = "clean" | "editorial" | "study";
export type HandNote = {
  course: number;
  fret: number;
  pitch: string;
  left?: LeftFinger;
  right?: RightFinger;
  role?: "bass" | "melody" | "inner";
  ornament?: string;
};
export type Barre = { finger: LeftFinger; fret: number; from: number; to: number };
export type LeftShape = {
  notes: HandNote[];
  fingers: (LeftFinger | undefined)[];
  barre?: Barre;
  position?: number;
  cost: number[];
};
export type RightShape = {
  notes: HandNote[];
  fingers: (RightFinger | undefined)[];
  attack: Attack;
  cost: number[];
};
export type FingeringEvent = NonNullable<EngraveResult["fingering"]>[number];
export type FingeredNote = FingeringEvent["notes"][number];

/** The reader and the printed part share the same editorial cues. */
export function luteCues(
  event: FingeringEvent,
  mode: FingeringMode,
  layers: EngraveParams["lute_layers"] = {}
): string[] {
  if (mode === "clean") return [];
  const { left: leftHand = true, right: rightHand = true, shifts = true, damping = true } = layers;
  const study = mode === "study";
  const cues: string[] = [];
  const { shift, barre, attack, notes, prepare, damp } = event;

  if (shifts && shift) cues.push(`pos. ${shift}`);
  if (shifts && barre) {
    const finger = leftHand ? ` (${barre.finger})` : "";
    cues.push(`barré ${barre.fret} · ${barre.from}–${barre.to}${finger}`);
  }
  if (shifts && attack !== "together") {
    const order = notes.filter((n) => !n.held && !n.slur).map((n) => n.course);
    cues.push(`${attack} ${order.join("→")}`);
  }

  for (const note of notes) {
    const left = leftHand && (study || note.showLeft) ? note.left : undefined;
    if (leftHand && note.substituteFrom && note.left) {
      cues.push(`c${note.course} ${note.substituteFrom}→${note.left}`);
    } else if (leftHand && note.held && (study || left)) {
      cues.push(`hold ${note.course}${left ? ` (${left})` : ""}`);
    }
    if (!note.held && leftHand && note.slur) cues.push("slur");
  }

  if (shifts && rightHand && prepare) cues.push(`prep p ${prepare}`);
  if (damping && damp?.length) cues.push(`damp ${damp.join(",")}`);
  return cues;
}
