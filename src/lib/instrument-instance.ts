import { Type, type Static } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import { noteToMidi, transposeNote } from "./pitch.js";
import { assertAuthorityPathRuntime } from "./authority-path-runtime.js";

const Id = Type.String({ pattern: "^[a-z0-9][a-z0-9._:-]*$", minLength: 1 });
const Digest = Type.String({ pattern: "^[a-f0-9]{64}$" });

export const ConstituentStringSchema = Type.Object(
  {
    id: Id,
    openPitch: Type.String({ pattern: "^[A-G](?:#|b)?-?\\d+$" }),
    fretsWithCourse: Type.Boolean(),
  },
  { additionalProperties: false }
);
export type ConstituentString = Static<typeof ConstituentStringSchema>;

export const CourseConfigurationSchema = Type.Object(
  {
    course: Type.Integer({ minimum: 1 }),
    stopped: Type.Boolean(),
    strings: Type.Array(ConstituentStringSchema, { minItems: 1 }),
    notationIdentity: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false }
);
export type CourseConfiguration = Static<typeof CourseConfigurationSchema>;

export const TechniqueApplicabilitySchema = Type.Object(
  {
    technique: Type.Union([
      Type.Literal("rasgueado"),
      Type.Literal("punteado"),
      Type.Literal("campanella"),
      Type.Literal("barre"),
      Type.Literal("damping"),
      Type.Literal("right_hand_thumb"),
      Type.Literal("resonance"),
      Type.Literal("right_hand_fingering"),
    ]),
    status: Type.Union([
      Type.Literal("applicable"),
      Type.Literal("not_applicable"),
      Type.Literal("unknown"),
    ]),
    evidenceIds: Type.Array(Id, { minItems: 1 }),
    rationale: Type.String({ minLength: 1 }),
  },
  { additionalProperties: false }
);

export const InstrumentInstanceConfigurationSchema = Type.Object(
  {
    id: Id,
    profileId: Id,
    profileVersion: Type.String({ minLength: 1 }),
    scaleLength: Type.Optional(
      Type.Object(
        { value: Type.Number({ exclusiveMinimum: 0 }), unit: Type.Literal("mm") },
        { additionalProperties: false }
      )
    ),
    physicalSetup: Type.Record(
      Type.String(),
      Type.Union([Type.String(), Type.Number(), Type.Boolean()])
    ),
    courses: Type.Array(CourseConfigurationSchema, { minItems: 1 }),
    tuningState: Type.Object(
      {
        id: Id,
        variant: Type.String({ minLength: 1 }),
        referencePitchHz: Type.Number({ exclusiveMinimum: 0 }),
      },
      { additionalProperties: false }
    ),
    notationConfiguration: Type.Object(
      {
        system: Type.String({ minLength: 1 }),
        courseOrder: Type.Literal("highest_first"),
        notationIdentityByCourse: Type.Array(Type.String({ minLength: 1 }), { minItems: 1 }),
      },
      { additionalProperties: false }
    ),
    techniqueApplicability: Type.Array(TechniqueApplicabilitySchema, { minItems: 1 }),
    contentDigest: Digest,
  },
  { additionalProperties: false }
);
export type InstrumentInstanceConfiguration = Static<typeof InstrumentInstanceConfigurationSchema>;

export type BaroqueGuitarStringing = "french" | "italian" | "mixed";

const BAROQUE_GUITAR_STRINGING: Record<BaroqueGuitarStringing, readonly (readonly string[])[]> = {
  french: [["E4"], ["B3", "B3"], ["G3", "G3"], ["D4", "D4"], ["A3", "A3"]],
  italian: [["E4"], ["B3", "B3"], ["G3", "G3"], ["D4", "D3"], ["A3", "A2"]],
  mixed: [["E4"], ["B3", "B3"], ["G3", "G3"], ["D4", "D3"], ["A3", "A3"]],
};

export function createBaroqueGuitarInstance(
  stringing: BaroqueGuitarStringing = "french",
  overrides: { scaleLengthMm?: number; referencePitchHz?: number } = {}
): InstrumentInstanceConfiguration {
  assertAuthorityPathRuntime("authority.validator.instrument-mechanics", "production");
  const withoutIdentity = {
    profileId: "baroque-guitar-5",
    profileVersion: "2.0.0",
    scaleLength: { value: overrides.scaleLengthMm ?? 690, unit: "mm" as const },
    physicalSetup: { frets: 8, courseCount: 5, stringing },
    courses: BAROQUE_GUITAR_STRINGING[stringing].map((pitches, courseIndex) => ({
      course: courseIndex + 1,
      stopped: true,
      strings: pitches.map((openPitch, stringIndex) => ({
        id: `string.c${courseIndex + 1}.s${stringIndex + 1}`,
        openPitch,
        fretsWithCourse: true,
      })),
      notationIdentity: `course-${courseIndex + 1}`,
    })),
    tuningState: {
      id: `tuning.baroque-guitar.${stringing}`,
      variant: stringing,
      referencePitchHz: overrides.referencePitchHz ?? 440,
    },
    notationConfiguration: {
      system: "french-letter",
      courseOrder: "highest_first" as const,
      notationIdentityByCourse: ["course-1", "course-2", "course-3", "course-4", "course-5"],
    },
    techniqueApplicability: [
      {
        technique: "rasgueado" as const,
        status: "applicable" as const,
        evidenceIds: ["profile.baroque-guitar-5"],
        rationale:
          "Five stopped courses support strummed chordal technique; suitability remains passage-specific.",
      },
      {
        technique: "punteado" as const,
        status: "applicable" as const,
        evidenceIds: ["profile.baroque-guitar-5"],
        rationale:
          "Individually plucked course technique is mechanically applicable; suitability remains passage-specific.",
      },
      ...(["campanella", "barre", "damping"] as const).map((technique) => ({
        technique,
        status: "applicable" as const,
        evidenceIds: ["profile.baroque-guitar-5"],
        rationale: `${technique} is mechanically available but requires separate musical and ergonomic evaluation.`,
      })),
    ],
  };
  const contentDigest = digestInstrumentInstance(withoutIdentity);
  return Value.Decode(InstrumentInstanceConfigurationSchema, {
    id: `instrument-instance.${contentDigest.slice(0, 24)}`,
    ...withoutIdentity,
    contentDigest,
  });
}

export type BaroqueLuteBassTuning = "d_minor" | "a_minor" | "g_minor" | "d_major" | "e_minor";

const BAROQUE_LUTE_DIAPASONS: Record<BaroqueLuteBassTuning, readonly string[]> = {
  d_minor: ["G2", "F2", "Eb2", "D2", "C2", "Bb1", "A1"],
  a_minor: ["G2", "F2", "E2", "D2", "C2", "B1", "A1"],
  g_minor: ["G2", "F2", "Eb2", "D2", "C2", "Bb1", "A1"],
  d_major: ["G2", "F#2", "E2", "D2", "C#2", "B1", "A1"],
  e_minor: ["G2", "F#2", "E2", "D2", "C2", "B1", "A1"],
};

const LUTE_NOTATION_IDENTITIES = [
  "course-1",
  "course-2",
  "course-3",
  "course-4",
  "course-5",
  "course-6",
  "a",
  "/a",
  "//a",
  "///a",
  "4",
  "5",
] as const;

export function createBaroqueLuteInstance(
  bassTuning: BaroqueLuteBassTuning = "d_minor",
  overrides: {
    scaleLengthMm?: number;
    referencePitchHz?: number;
    course13NotationIdentity?: string;
    stoppedCourseCount?: 6 | 11;
  } = {}
): InstrumentInstanceConfiguration {
  assertAuthorityPathRuntime("authority.validator.instrument-mechanics", "production");
  const upperPitches = ["F4", "D4", "A3", "F3", "D3", "A2"];
  const pitches = [...upperPitches, ...BAROQUE_LUTE_DIAPASONS[bassTuning]];
  const stoppedCourseCount = overrides.stoppedCourseCount ?? upperPitches.length;
  const course13Sign =
    overrides.course13NotationIdentity ?? (stoppedCourseCount === 11 ? "13" : "?");
  const withoutIdentity = {
    profileId: "baroque-lute-13",
    profileVersion: "2.0.0",
    scaleLength: { value: overrides.scaleLengthMm ?? 690, unit: "mm" as const },
    physicalSetup: {
      frets: 8,
      courseCount: 13,
      stoppedCourseCount,
      diapasonCount: 7,
      bassTuning,
    },
    courses: pitches.map((openPitch, courseIndex) => {
      const course = courseIndex + 1;
      const stopped = course <= stoppedCourseCount;
      // Extended fingerboard access does not change the existing stringing.
      const stringCount = course === 1 || course > upperPitches.length ? 1 : 2;
      return {
        course,
        stopped,
        strings: Array.from({ length: stringCount }, (_, stringIndex) => ({
          id: `string.c${course}.s${stringIndex + 1}`,
          openPitch,
          fretsWithCourse: stopped,
        })),
        notationIdentity: course === 13 ? course13Sign : LUTE_NOTATION_IDENTITIES[courseIndex]!,
      };
    }),
    tuningState: {
      id: `tuning.baroque-lute.${bassTuning}`,
      variant: bassTuning,
      referencePitchHz: overrides.referencePitchHz ?? 415,
    },
    notationConfiguration: {
      system: "french-letter",
      courseOrder: "highest_first" as const,
      notationIdentityByCourse: [...LUTE_NOTATION_IDENTITIES, course13Sign],
    },
    techniqueApplicability: [
      {
        technique: "punteado" as const,
        status: "applicable" as const,
        evidenceIds: ["profile.baroque-lute-13"],
        rationale:
          "Individually plucked stopped courses and diapasons are mechanically applicable.",
      },
      {
        technique: "rasgueado" as const,
        status: "not_applicable" as const,
        evidenceIds: ["profile.baroque-lute-13"],
        rationale: "Baroque-guitar rasgueado is not a default lute technique capability.",
      },
      ...(["campanella", "barre", "damping", "right_hand_thumb", "resonance"] as const).map(
        (technique) => ({
          technique,
          status: "applicable" as const,
          evidenceIds: ["profile.baroque-lute-13"],
          rationale: `${technique} is mechanically available but requires passage-specific evaluation.`,
        })
      ),
    ],
  };
  const contentDigest = digestInstrumentInstance(withoutIdentity);
  return Value.Decode(InstrumentInstanceConfigurationSchema, {
    id: `instrument-instance.${contentDigest.slice(0, 24)}`,
    ...withoutIdentity,
    contentDigest,
  });
}

// Only resolve instrument identities that guided arrangements can create.
// A printed sign override never changes the saved physical setup.
export function baroqueLuteInstanceForDigest(
  tuning: string,
  digest: string
): InstrumentInstanceConfiguration {
  if (!Object.hasOwn(BAROQUE_LUTE_DIAPASONS, tuning)) {
    throw new Error(`Unsupported baroque-lute bass tuning: ${tuning}`);
  }
  for (const stoppedCourseCount of [6, 11] as const) {
    const instance = createBaroqueLuteInstance(tuning as BaroqueLuteBassTuning, {
      stoppedCourseCount,
    });
    if (instance.contentDigest === digest) return instance;
  }
  throw new Error("Target bass tuning and exact Instrument Instance configuration do not match");
}

export function createClassicalGuitarInstance(
  overrides: {
    scaleLengthMm?: number;
    referencePitchHz?: number;
    actionTrebleMm?: number;
    actionBassMm?: number;
  } = {}
): InstrumentInstanceConfiguration {
  assertAuthorityPathRuntime("authority.validator.instrument-mechanics", "production");
  const pitches = ["E4", "B3", "G3", "D3", "A2", "E2"];
  const withoutIdentity = {
    profileId: "classical-guitar-6",
    profileVersion: "2.0.0",
    scaleLength: { value: overrides.scaleLengthMm ?? 650, unit: "mm" as const },
    physicalSetup: {
      frets: 19,
      stringCount: 6,
      actionTrebleMm: overrides.actionTrebleMm ?? 3,
      actionBassMm: overrides.actionBassMm ?? 4,
    },
    courses: pitches.map((openPitch, index) => ({
      course: index + 1,
      stopped: true,
      strings: [
        {
          id: `string.${index + 1}`,
          openPitch,
          fretsWithCourse: true,
        },
      ],
      notationIdentity: `string-${index + 1}`,
    })),
    tuningState: {
      id: "tuning.classical-guitar.standard",
      variant: "standard",
      referencePitchHz: overrides.referencePitchHz ?? 440,
    },
    notationConfiguration: {
      system: "standard-notation",
      courseOrder: "highest_first" as const,
      notationIdentityByCourse: [
        "string-1",
        "string-2",
        "string-3",
        "string-4",
        "string-5",
        "string-6",
      ],
    },
    techniqueApplicability: [
      {
        technique: "punteado" as const,
        status: "applicable" as const,
        evidenceIds: ["profile.classical-guitar-6"],
        rationale: "Individually plucked single-string technique is mechanically applicable.",
      },
      {
        technique: "rasgueado" as const,
        status: "not_applicable" as const,
        evidenceIds: ["profile.classical-guitar-6"],
        rationale:
          "Historical five-course rasgueado is not the default classical-guitar technique model.",
      },
      ...(["barre", "damping", "resonance"] as const).map((technique) => ({
        technique,
        status: "applicable" as const,
        evidenceIds: ["profile.classical-guitar-6"],
        rationale: `${technique} is mechanically modeled but still requires passage and player evidence.`,
      })),
      {
        technique: "right_hand_fingering" as const,
        status: "unknown" as const,
        evidenceIds: ["profile.classical-guitar-6"],
        rationale: "No right-hand fingering has been generated or evaluated for this instance.",
      },
    ],
  };
  const contentDigest = digestInstrumentInstance(withoutIdentity);
  return Value.Decode(InstrumentInstanceConfigurationSchema, {
    id: `instrument-instance.${contentDigest.slice(0, 24)}`,
    ...withoutIdentity,
    contentDigest,
  });
}

export function assertInstrumentInstanceIdentity(instance: InstrumentInstanceConfiguration): void {
  assertAuthorityPathRuntime("authority.validator.instrument-mechanics", "production");
  const { id, contentDigest, ...content } = instance;
  const expected = digestInstrumentInstance(content);
  if (contentDigest !== expected || id !== `instrument-instance.${expected.slice(0, 24)}`) {
    throw new Error("Instrument Instance identity does not match its canonical content");
  }
}

export function digestInstrumentInstance(
  value:
    | InstrumentInstanceConfiguration
    | Omit<InstrumentInstanceConfiguration, "id" | "contentDigest">
): string {
  const {
    id: _id,
    contentDigest: _contentDigest,
    ...content
  } = value as Partial<Pick<InstrumentInstanceConfiguration, "id" | "contentDigest">> &
    Omit<InstrumentInstanceConfiguration, "id" | "contentDigest">;
  return sha256(canonicalInstrumentInstanceJson(content));
}

export function soundingPitches(
  instance: InstrumentInstanceConfiguration,
  courseNumber: number,
  fret: number
): string[] {
  assertAuthorityPathRuntime("authority.validator.instrument-mechanics", "production");
  const course = instance.courses.find((candidate) => candidate.course === courseNumber);
  if (!course) throw new Error(`Instrument Instance has no course ${courseNumber}`);
  if (!Number.isInteger(fret) || fret < 0) throw new Error(`Invalid fret: ${fret}`);
  if (!course.stopped && fret !== 0) throw new Error(`Course ${courseNumber} is unstopped`);
  return course.strings.map((string) => {
    if (fret > 0 && !string.fretsWithCourse) {
      throw new Error(`${string.id} does not fret with course ${courseNumber}`);
    }
    return fret === 0 ? string.openPitch : transposeNote(string.openPitch, fret);
  });
}

export function instrumentInstanceRange(instance: InstrumentInstanceConfiguration, frets = 8) {
  assertAuthorityPathRuntime("authority.validator.instrument-mechanics", "production");
  const pitches = instance.courses.flatMap((course) =>
    course.strings.flatMap((string) => [
      string.openPitch,
      ...(course.stopped && string.fretsWithCourse ? [transposeNote(string.openPitch, frets)] : []),
    ])
  );
  return {
    lowest: pitches.reduce((left, right) => (noteToMidi(left) <= noteToMidi(right) ? left : right)),
    highest: pitches.reduce((left, right) =>
      noteToMidi(left) >= noteToMidi(right) ? left : right
    ),
  };
}

export function canonicalInstrumentInstanceJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalInstrumentInstanceJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalInstrumentInstanceJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

// Synchronous, browser-safe SHA-256 keeps exact instance identities identical in UI and server code.
function sha256(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLength = bytes.length * 8;
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLength - 4, bitLength >>> 0);
  view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x1_0000_0000));
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ];
  const k = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let index = 0; index < 16; index += 1) w[index] = view.getUint32(offset + index * 4);
    for (let index = 16; index < 64; index += 1) {
      const x = w[index - 15]!;
      const y = w[index - 2]!;
      const s0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
      const s1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
      w[index] = (w[index - 16]! + s0 + w[index - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let index = 0; index < 64; index += 1) {
      const s1 = rotateRight(e!, 6) ^ rotateRight(e!, 11) ^ rotateRight(e!, 25);
      const choice = (e! & f!) ^ (~e! & g!);
      const t1 = (hh! + s1 + choice + k[index]! + w[index]!) >>> 0;
      const s0 = rotateRight(a!, 2) ^ rotateRight(a!, 13) ^ rotateRight(a!, 22);
      const majority = (a! & b!) ^ (a! & c!) ^ (b! & c!);
      const t2 = (s0 + majority) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d! + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a!) >>> 0;
    h[1] = (h[1]! + b!) >>> 0;
    h[2] = (h[2]! + c!) >>> 0;
    h[3] = (h[3]! + d!) >>> 0;
    h[4] = (h[4]! + e!) >>> 0;
    h[5] = (h[5]! + f!) >>> 0;
    h[6] = (h[6]! + g!) >>> 0;
    h[7] = (h[7]! + hh!) >>> 0;
  }
  return h.map((word) => word.toString(16).padStart(8, "0")).join("");
}

function rotateRight(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}
