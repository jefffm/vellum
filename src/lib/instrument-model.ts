import type { InstrumentProfile, TabPosition, TuningEntry, Violation, Voicing } from "../types.js";
import { assertAuthorityPathRuntime } from "./authority-path-runtime.js";
import { noteToMidi, parsePitch, scientificToLilyPond, transposeNote } from "./pitch.js";
import {
  instrumentInstanceRange,
  soundingPitches as instanceSoundingPitches,
  type InstrumentInstanceConfiguration,
} from "./instrument-instance.js";

export type PlayabilityResult = {
  ok: boolean;
  violations: Violation[];
};

export const BAROQUE_LUTE_MAX_STOPPED_REACH_MM = 120;

export class InstrumentModel {
  private currentDiapasonScheme?: string;
  private readonly profile: InstrumentProfile;
  private readonly instance?: InstrumentInstanceConfiguration;

  constructor(profile: InstrumentProfile, instance?: InstrumentInstanceConfiguration) {
    assertAuthorityPathRuntime("authority.validator.instrument-mechanics", "production");
    this.profile = profile;
    this.instance = instance;
    this.currentDiapasonScheme = this.defaultDiapasonScheme();
  }

  exactInstance(): InstrumentInstanceConfiguration | undefined {
    return this.instance;
  }

  positionsForPitch(pitch: string): TabPosition[] {
    const targetMidi = noteToMidi(pitch);
    const positions: TabPosition[] = [];

    if (this.instance) {
      for (const course of this.instance.courses) {
        const frets = new Set(
          course.strings.flatMap((string) => {
            const fret = targetMidi - noteToMidi(string.openPitch);
            if (fret < 0 || fret > this.maxFrets()) return [];
            if (fret > 0 && (!course.stopped || !string.fretsWithCourse)) return [];
            return [fret];
          })
        );
        for (const fret of frets) {
          positions.push(this.tabPosition(course.course, fret));
        }
      }
      return positions.sort(preferOpenBasses);
    }

    for (const tuning of this.tuningEntries()) {
      const course = this.courseFromTuning(tuning);
      const openPitch = this.openPitchForCourse(course);
      const fret = targetMidi - noteToMidi(openPitch);

      if (fret < 0 || fret > this.maxFrets() || (fret > 0 && !this.isFretted(course))) continue;
      positions.push(this.tabPosition(course, fret));
    }

    return positions.sort(preferOpenBasses);
  }

  pitchAtPosition(course: number, fret: number): string {
    return this.soundingPitch(course, fret);
  }

  tabPosition(course: number, fret: number): TabPosition {
    const quality = this.isDiapason(course)
      ? fret === 0
        ? "diapason"
        : "fretted_diapason"
      : qualityForFret(fret);
    return { course, fret, quality };
  }

  isFretted(course: number): boolean {
    this.assertValidCourse(course);
    if (this.instance) return this.instance.courses.find((item) => item.course === course)!.stopped;
    return course <= this.frettedCourseCount();
  }

  isDiapason(course: number): boolean {
    if (this.instance && this.profile.diapason_start === undefined) return !this.isFretted(course);
    this.assertValidCourse(course);
    // The retunable basses can extend onto the fingerboard.
    return course >= (this.profile.diapason_start ?? this.frettedCourseCount() + 1);
  }

  isReentrant(course: number): boolean {
    return this.tuningForCourse(course).re_entrant === true;
  }

  soundingPitch(course: number, fret: number): string {
    this.assertValidCourse(course);

    if (fret < 0 || !Number.isInteger(fret)) {
      throw new Error(`Invalid fret: ${fret}`);
    }

    if (!this.isFretted(course) && fret !== 0) {
      throw new Error(`Course ${course} is a diapason and cannot be fretted`);
    }

    if (fret > this.maxFrets()) {
      throw new Error(`Fret ${fret} exceeds maximum fret ${this.maxFrets()}`);
    }

    return this.soundingPitches(course, fret)[0]!;
  }

  soundingPitches(course: number, fret: number): string[] {
    this.assertValidCourse(course);
    if (fret < 0 || !Number.isInteger(fret)) throw new Error(`Invalid fret: ${fret}`);
    if (fret > this.maxFrets()) {
      throw new Error(`Fret ${fret} exceeds maximum fret ${this.maxFrets()}`);
    }
    if (this.instance) return instanceSoundingPitches(this.instance, course, fret);
    if (!this.isFretted(course) && fret !== 0) {
      throw new Error(`Course ${course} is a diapason and cannot be fretted`);
    }
    const openPitch = this.openPitchForCourse(course);
    return [fret === 0 ? openPitch : transposeNote(openPitch, fret)];
  }

  maxStretch(): number {
    assertAuthorityPathRuntime("authority.validator.ergonomic-thresholds", "production");
    const explicit = this.profile.constraints
      .map((constraint) => constraint.match(/stretch:\s*~?(\d+)/i)?.[1])
      .find((value): value is string => value !== undefined);

    if (explicit) {
      return Number(explicit);
    }

    return this.courseCount() <= 5 ? 5 : 4;
  }

  maxFrets(): number {
    return this.profile.frets ?? 0;
  }

  courseCount(): number {
    if (this.instance) return this.instance.courses.length;
    return this.profile.courses ?? this.tuningEntries().length;
  }

  soundingRange(): { lowest: string; highest: string } {
    if (this.instance) return instrumentInstanceRange(this.instance, this.maxFrets());
    const pitches = this.tuningEntries().flatMap((entry) => {
      const course = this.courseFromTuning(entry);
      const open = this.openPitchForCourse(course);
      return this.isFretted(course) ? [open, transposeNote(open, this.maxFrets())] : [open];
    });
    if (pitches.length === 0) throw new Error("Instrument has no tuning entries");
    return {
      lowest: pitches.slice().sort((left, right) => noteToMidi(left) - noteToMidi(right))[0]!,
      highest: pitches.slice().sort((left, right) => noteToMidi(right) - noteToMidi(left))[0]!,
    };
  }

  frettedCourseCount(): number {
    if (this.instance) return this.instance.courses.filter((course) => course.stopped).length;
    if (this.profile.fretted_courses !== undefined) {
      return this.profile.fretted_courses;
    }

    if (this.profile.open_courses !== undefined) {
      return this.courseCount() - this.profile.open_courses;
    }

    return this.courseCount();
  }

  voicingsForChord(pitches: string[], maxStretch?: number): Voicing[] {
    assertAuthorityPathRuntime("authority.ranker.plucked-string-arrangement", "production");
    return this.voicingsForPositions(
      pitches.map((pitch) => this.positionsForPitch(pitch)),
      maxStretch
    );
  }

  voicingsForPositions(positionSets: TabPosition[][], maxStretch?: number): Voicing[] {
    assertAuthorityPathRuntime("authority.ranker.plucked-string-arrangement", "production");
    maxStretch ??= this.maxStretch();
    if (!positionSets.length || positionSets.some((positions) => positions.length === 0)) {
      return [];
    }

    const voicings: Voicing[] = [];

    for (const positions of distinctCourseAssignments(positionSets)) {
      const playability = this.isPlayable(positions, maxStretch);

      if (!playability.ok) {
        continue;
      }

      const stretch = fretSpan(positions);
      const openStrings = positions.filter((position) => position.fret === 0).length;
      const uniqueCourses = new Set(positions.map((position) => position.course)).size;

      voicings.push({
        positions,
        stretch,
        campanella_score: uniqueCourses + openStrings * 0.5,
        open_strings: openStrings,
      });
    }

    return voicings.sort(
      (a, b) =>
        frettedDiapasons(a) - frettedDiapasons(b) ||
        a.stretch - b.stretch ||
        b.open_strings - a.open_strings ||
        b.campanella_score - a.campanella_score
    );
  }

  diapasonPitches(scheme?: string): Map<number, string> {
    if (this.instance) {
      if (scheme && scheme !== this.instance.tuningState.variant) {
        throw new Error(
          `Exact Instrument Instance uses ${this.instance.tuningState.variant}, not ${scheme}`
        );
      }
      return new Map(
        this.instance.courses
          .filter(({ course }) => this.isDiapason(course))
          .map((course) => [course.course, course.strings[0]!.openPitch])
      );
    }
    const selectedScheme = scheme ?? this.currentDiapasonScheme;
    const courses = this.diapasonCourses();
    const result = new Map<number, string>();

    if (courses.length === 0) {
      return result;
    }

    const pitches = selectedScheme ? this.profile.diapason_schemes?.[selectedScheme] : undefined;

    for (const [index, course] of courses.entries()) {
      const basePitch = this.tuningForCourse(course).note;

      if (pitches?.[index]) {
        result.set(course, withOctave(pitches[index], parsePitch(basePitch).octave));
      } else {
        result.set(course, basePitch);
      }
    }

    return result;
  }

  setDiapasonScheme(key: string): void {
    if (this.instance) {
      if (key !== this.instance.tuningState.variant) {
        throw new Error(
          `Exact Instrument Instance uses ${this.instance.tuningState.variant}; create a new instance for ${key}`
        );
      }
      return;
    }
    if (!Array.isArray(this.profile.diapason_schemes?.[key])) {
      throw new Error(`Unknown diapason scheme: ${key}`);
    }

    this.currentDiapasonScheme = key;
  }

  diapasonTuning(): string {
    // LilyPond reverses the chord to build its course list.
    const pitches = [...this.diapasonPitches().values()].reverse().map(scientificToLilyPond);
    return `\\stringTuning <${pitches.join(" ")}>`;
  }

  distanceBetween(pos1: TabPosition, pos2: TabPosition): number {
    return Math.abs(pos1.fret - pos2.fret);
  }

  stoppedReachMillimeters(positions: readonly TabPosition[]): number | undefined {
    const scaleLength = this.instance?.scaleLength?.value;
    if (!scaleLength) return undefined;
    const stoppedFrets = positions
      .filter((position) => this.isFretted(position.course) && position.fret > 0)
      .map((position) => position.fret);
    if (stoppedFrets.length < 2) return 0;
    const fretPosition = (fret: number) => scaleLength * (1 - 2 ** (-fret / 12));
    return fretPosition(Math.max(...stoppedFrets)) - fretPosition(Math.min(...stoppedFrets));
  }

  isPlayable(positions: TabPosition[], maxStretch?: number): PlayabilityResult {
    assertAuthorityPathRuntime("authority.validator.ergonomic-thresholds", "production");
    maxStretch ??= this.maxStretch();
    const violations: Violation[] = [];
    const courses = new Set<number>();

    for (const position of positions) {
      if (courses.has(position.course)) {
        violations.push({
          bar: 0,
          type: "same_course",
          description: `Multiple notes assigned to course ${position.course}`,
        });
      }
      courses.add(position.course);

      if (!this.isFretted(position.course) && position.fret !== 0) {
        violations.push({
          bar: 0,
          type: "out_of_range",
          description: `Course ${position.course} is a diapason and cannot be fretted`,
        });
      }
    }

    const stretch = fretSpan(positions);
    if (stretch > maxStretch) {
      violations.push({
        bar: 0,
        type: "stretch",
        description: `Fret span ${stretch} exceeds maximum stretch ${maxStretch}`,
      });
    }
    const physicalReach = this.stoppedReachMillimeters(positions);
    if (
      this.instance?.profileId === "baroque-lute-13" &&
      physicalReach !== undefined &&
      physicalReach > BAROQUE_LUTE_MAX_STOPPED_REACH_MM
    ) {
      violations.push({
        bar: 0,
        type: "stretch",
        description: `Stopped-course reach ${physicalReach.toFixed(1)} mm exceeds the ${BAROQUE_LUTE_MAX_STOPPED_REACH_MM} mm calibrated limit for the ${this.instance.scaleLength?.value} mm scale`,
      });
    }

    return { ok: violations.length === 0, violations };
  }

  static fromProfile(
    profile: InstrumentProfile,
    instance?: InstrumentInstanceConfiguration
  ): InstrumentModel {
    return new InstrumentModel(profile, instance);
  }

  static async load(id: string): Promise<InstrumentModel> {
    const serverProfilesModule = "../server/profiles.js";
    const { loadProfile } = await import(serverProfilesModule);
    return new InstrumentModel(loadProfile(id));
  }

  private tuningEntries(): TuningEntry[] {
    return this.profile.tuning ?? [];
  }

  private tuningForCourse(course: number): TuningEntry {
    this.assertValidCourse(course);
    const tuning = this.tuningEntries().find((entry) => entry.course === course);

    if (!tuning) {
      throw new Error(`No tuning entry for course ${course}`);
    }

    return tuning;
  }

  private courseFromTuning(tuning: TuningEntry): number {
    if (tuning.course === undefined) {
      throw new Error("Tuning entry is missing course number");
    }

    return tuning.course;
  }

  private openPitchForCourse(course: number): string {
    if (this.instance) {
      return this.instance.courses.find((item) => item.course === course)!.strings[0]!.openPitch;
    }
    return this.diapasonPitches().get(course) ?? this.tuningForCourse(course).note;
  }

  private diapasonCourses(): number[] {
    return this.tuningEntries()
      .map((entry) => this.courseFromTuning(entry))
      .filter((course) => this.isDiapason(course));
  }

  private defaultDiapasonScheme(): string | undefined {
    const schemes = this.profile.diapason_schemes;
    return schemes ? Object.keys(schemes)[0] : undefined;
  }

  private assertValidCourse(course: number): void {
    if (!Number.isInteger(course) || course < 1 || course > this.courseCount()) {
      throw new Error(`Invalid course: ${course}`);
    }
  }
}

function preferOpenBasses(a: TabPosition, b: TabPosition): number {
  return (
    Number(a.quality === "fretted_diapason") - Number(b.quality === "fretted_diapason") ||
    a.course - b.course ||
    a.fret - b.fret
  );
}

function frettedDiapasons(voicing: Voicing): number {
  return voicing.positions.filter((position) => position.quality === "fretted_diapason").length;
}

function qualityForFret(fret: number): TabPosition["quality"] {
  if (fret === 0) return "open";
  return fret <= 3 ? "low_fret" : "high_fret";
}

function fretSpan(positions: TabPosition[]): number {
  const frettedPositions = positions.filter((position) => position.fret > 0);

  if (frettedPositions.length <= 1) {
    return 0;
  }

  const frets = frettedPositions.map((position) => position.fret);
  return Math.max(...frets) - Math.min(...frets);
}

/** One choice per note, in input order. A fixed course gets a singleton set. */
export function* distinctCourseAssignments<T extends { course: number }>(
  sets: T[][],
  chosen: T[] = []
): Generator<T[]> {
  if (chosen.length === sets.length) {
    yield chosen;
    return;
  }

  for (const option of sets[chosen.length]) {
    if (chosen.some((position) => position.course === option.course)) continue;
    yield* distinctCourseAssignments(sets, [...chosen, option]);
  }
}

function withOctave(pitchClass: string, octave: number): string {
  return `${pitchClass}${octave}`;
}
