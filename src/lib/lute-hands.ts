import type { EngraveResult } from "./engrave-schema.js";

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
