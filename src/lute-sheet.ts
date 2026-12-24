import type { EngraveParams, EngraveMusicEvent } from "./lib/engrave-schema.js";
import { luteCues, type FingeringEvent, type FingeringMode } from "./lib/lute-hands.js";

export type LuteLayers = Required<NonNullable<EngraveParams["lute_layers"]>>;
export type SheetSettings = {
  layers: LuteLayers;
  mode: FingeringMode;
  focus?: { first: number; last: number };
  phrasing?: Map<number, string[]>;
  sign: NonNullable<EngraveParams["course_13_sign"]>;
};

// Local pen outlines for the eight-fret neck. The letter itself sits across
// the rule. Ascenders and descenders fit entirely inside one staff space.
const pen: Record<string, string> = {
  a: "M5 -4 C1 -7 -5 -2 -5 3 Q-4 7 0 3 L5 -3 Q0 9 7 3",
  b: "M-5 -6 Q1 -12 0 -6 L-4 4 Q5 -8 5 0 C4 5 -1 7 -4 4",
  c: "M4 -1 Q7 -6 1 -4 C-5 -2 -7 10 5 3",
  d: "M5 -3 C1 -6 -5 -2 -5 3 Q-3 8 3 1 Q9 -7 -2 -9",
  e: "M-4 1 Q6 -1 4 -4 C-1 -8 -12 10 5 3",
  f: "M-5 8 Q-2 9 0 -2 Q2 -11 6 -7 M-5 -1 Q0 -3 5 -2",
  g: "M4 -4 C0 -6 -5 -2 -5 2 Q-3 6 4 -3 Q1 12 -6 7",
  h: "M-5 -6 Q2 -12 0 -6 L-4 5 C3 -7 8 -6 3 2 Q1 7 6 3",
  i: "M-4 -2 Q2 -7 0 -1 Q-4 9 4 3 M2 -8 l.25 0",
};

const alphabet = "abcdefghiklmnopqrstuvwxyz";
export function frenchSign(course: number, fret: number, sign: SheetSettings["sign"]) {
  const letter = alphabet[fret] ?? String(fret);
  if (course <= 7) return letter;
  if (course <= 10) return "/".repeat(course - 7) + letter;
  const prefix = course === 13 ? sign : String(course - 7);
  return fret ? prefix + letter : prefix;
}

type SVGParent = SVGSVGElement | SVGGElement;
function svgNode<K extends keyof SVGElementTagNameMap>(
  parent: SVGParent,
  tag: K,
  attrs: Record<string, string | number> = {}
) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  parent.append(node);
  return node;
}
function label(parent: SVGParent, x: number, y: number, value: string, cls: string) {
  const text = svgNode(parent, "text", { x, y, class: cls, "text-anchor": "middle" });
  text.textContent = value;
  return text;
}
function path(parent: SVGParent, d: string, cls: string) {
  return svgNode(parent, "path", { d, class: cls });
}
function rhythm(group: SVGGElement, event: EngraveMusicEvent, x: number, y: number) {
  const [value, scale] = event.duration.split("*");
  const [base, ...dots] = value.split(".");
  const flags = Math.log2(Number(base)) - 1;
  const rest = event.type === "rest";
  if (rest && event.spacer) return;
  if (flags < 0) {
    path(group, `M${x - 7} ${y - 6} l7 -5 7 5 -7 5z`, "lute-stem");
  } else {
    path(group, `M${x} ${y}v-23`, "lute-stem");
    for (let f = 0; f < flags; f++) {
      path(group, `M${x} ${y - 23 + f * 5} q12 2 8 10 q0 -4 -8 -6z`, "lute-flag");
    }
  }
  dots.forEach((_, i) =>
    svgNode(group, "circle", { cx: x + 12 + i * 5, cy: y - 2, r: 1.65, fill: "currentColor" })
  );
  if (rest) label(group, x, y + 30 + 2.5 * space + 4, "rest", "lute-rest");
  if (scale) label(group, x - 15, y - 8, "×" + scale, "lute-small");
  if (event.tuplet_start)
    label(
      group,
      x,
      y - 30,
      `${event.tuplet_start.actual_notes}:${event.tuplet_start.normal_notes}`,
      "lute-small"
    );
}

function fret(group: SVGGElement, x: number, y: number, symbol: string) {
  const prefix = symbol.slice(0, -1),
    letter = symbol.slice(-1);
  const width = prefix.length * 7 + 16;
  svgNode(group, "rect", {
    x: x - width / 2 - 2,
    y: y - 9,
    width: width + 4,
    height: 18,
    class: "lute-paper",
  });
  if (pen[letter]) {
    if (prefix) label(group, x - 8, y + 6, prefix, "lute-prefix");
    const glyph = path(group, pen[letter], "lute-letter");
    glyph.setAttribute("transform", `translate(${x + prefix.length * 3.5} ${y}) skewX(-6)`);
  } else label(group, x, y + 6, symbol, "lute-prefix");
  return width;
}

function drawAttack(
  group: SVGGElement,
  event: EngraveMusicEvent,
  hand: FingeringEvent,
  saved: FingeringEvent,
  x: number,
  staff: number,
  settings: SheetSettings,
  actionsY: number
) {
  const { mode, layers, sign } = settings;
  const study = mode === "study",
    marked = mode !== "clean";
  const cues = luteCues(hand, mode, layers);
  const basses = hand.notes.filter((n) => n.course > 6).sort((a, b) => a.course - b.course);
  for (const [index, note] of hand.notes.entries()) {
    const bass = note.course > 6;
    const y = staff + (bass ? 6 + basses.indexOf(note) : note.course - 1) * space;
    const symbol = frenchSign(note.course, note.fret, sign);
    const noteGroup = svgNode(group, "g", {
      "data-course": note.course,
      "data-fret": note.fret,
      class: note.held ? "lute-held" : "",
    });
    const before = saved.notes[index];
    if (before.course !== note.course || before.fret !== note.fret)
      noteGroup.classList.add("lute-moved");
    svgNode(noteGroup, "title").textContent =
      `${note.pitch} · course ${note.course}, ${note.fret ? "fret " + note.fret : "open"}${note.held ? " · hold" : ""}`;
    const width = fret(noteGroup, x, y, symbol);
    if (note.held || note.slur)
      path(noteGroup, `M${x - width / 2 - 16} ${y + 3}q7 8 14 0`, "lute-stem");
    if (marked && layers.left && note.left && (study || note.showLeft || note.substituteFrom)) {
      if (!bass)
        svgNode(noteGroup, "rect", {
          class: "lute-paper",
          x: x - width / 2 - 17,
          y: y - 2,
          width: 17,
          height: 4,
        });
      label(noteGroup, x - width / 2 - 9, y - 2, String(note.left), "lute-lh");
    }
    if (
      marked &&
      layers.right &&
      !note.held &&
      !note.slur &&
      note.right &&
      (study || note.showRight)
    ) {
      if (!bass)
        svgNode(noteGroup, "rect", {
          class: "lute-paper",
          x: x + width / 2,
          y: y - 2,
          width: 22,
          height: 4,
        });
      label(noteGroup, x + width / 2 + 12, y + 6, note.right, "lute-rh");
    }
  }
  if ((event.type === "note" || event.type === "chord") && event.ornament && layers.ornaments)
    label(group, x, staff - 15, event.ornament, "lute-ornament");
  if (event.type === "note") {
    if (event.slur_start || event.left_slur)
      path(group, `M${x - 9} ${staff - 12}q9 -7 18 0`, "lute-stem");
  }
  cues.forEach((cue, i) => {
    const text = label(group, x, actionsY + i * 15, cue, "lute-cue");
    // Fit long course lists and barre descriptions within the attack.
    if (cue.length * 7 > column) {
      text.setAttribute("textLength", String(column - 4));
      text.setAttribute("lengthAdjust", "spacingAndGlyphs");
    }
  });
  return cues.length;
}

const space = 22;
// Width includes both hand marks and the longest configurable bass sign.
// The same event slots are used for every layer, fingering and comparison.
const column = space * 3.6;
const padding = space * 0.6;
const meterWidth = space * 1.6;
type Slot = {
  bar: number;
  index: number;
  flat: number;
  event: EngraveMusicEvent;
  group: SVGGElement;
};
type System = { slots: Slot[]; units: number };

function systems(slots: Slot[], width: number) {
  // Keep measures intact whenever they fit. For a measure wider than
  // the viewport an individual attack is the smallest possible unit.
  const available = (width - padding * 2 - meterWidth) / column;
  const chunks: System[] = [];
  for (let start = 0; start < slots.length; ) {
    let end = start + 1;
    while (end < slots.length && slots[end].bar === slots[start].bar) end++;
    const units = end - start + 0.28;
    if (units <= available) chunks.push({ slots: slots.slice(start, end), units });
    else
      for (let i = start; i < end; i++)
        chunks.push({ slots: [slots[i]], units: i === start ? 1.28 : 1 });
    start = end;
  }
  // Minimise squared unused space so a sidebar opening doesn't leave
  // the last bar alone on a line when two even systems would fit.
  const cost: number[] = [];
  const next: number[] = [];
  cost[chunks.length] = 0;
  for (let i = chunks.length - 1; i >= 0; i--) {
    let used = 0;
    cost[i] = Infinity;
    for (let j = i; j < chunks.length; j++) {
      used += chunks[j].units;
      if (j > i && used > available) break;
      const value = (available - used) ** 2 + cost[j + 1];
      if (value <= cost[i]) {
        cost[i] = value;
        next[i] = j + 1;
      }
    }
  }
  const result: System[] = [];
  for (let i = 0; i < chunks.length; i = next[i]) {
    const parts = chunks.slice(i, next[i]);
    result.push({
      slots: parts.flatMap((p) => p.slots),
      units: parts.reduce((sum, p) => sum + p.units, 0),
    });
  }
  return result;
}

function eventSlots(params: EngraveParams, svg?: SVGSVGElement) {
  const slots: Slot[] = [];
  for (const [b, bar] of params.bars.entries()) {
    for (const [index, event] of bar.events.entries()) {
      const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
      if (svg) {
        svg.append(group);
        group.classList.add("vellum-score-event");
        if (event.event_id) group.dataset.arrangementEventId = event.event_id;
        if (event.measure_id) group.dataset.measureId = event.measure_id;
      }
      slots.push({ bar: b, index, event, flat: slots.length, group });
    }
  }

  return slots;
}

function drawSystem(
  { slots: row, units }: System,
  rules: SVGGElement,
  w: number,
  y: number,
  params: EngraveParams,
  hands: FingeringEvent[],
  settings: SheetSettings,
  screen?: { original: FingeringEvent[]; changes: Set<number> }
) {
  const original = screen?.original ?? hands;
  const staff = y + (screen ? 96 : 86),
    rhythmBase = staff - 30;
  const bassDepth = Math.max(
    1,
    ...row.map((s) =>
      Math.max(
        original[s.flat].notes.filter((n) => n.course > 6).length,
        hands[s.flat].notes.filter((n) => n.course > 6).length
      )
    )
  );
  const actionsY = staff + space * (5 + bassDepth) + 25;
  // Keep the next system stationary when hand layers or upper
  // placements change. A shift can coincide with thumb preparation
  // or damping. Holds, a spread attack and a barré need their own rows.
  let cueLines = !screen
    ? 0
    : Math.max(
        ...row.map(({ flat }) => {
          const { notes, attack } = original[flat];
          const canBarre = notes.filter((n) => n.course <= 6 || n.fret > 0).length > 1;
          return (
            2 +
            Number(canBarre) +
            Number(attack !== "together") +
            notes.filter((n) => n.held || n.slur).length
          );
        })
      );
  const meter = params.bars[row[0].bar].time ?? (row[0].flat === 0 ? params.time : undefined);
  let x = padding + (meter ? meterWidth : 0);
  const fillStep = (w - padding - x) / units;
  const step = screen ? Math.min(column * 1.65, fillStep) : fillStep;
  const end = x + step * units;
  for (let course = 0; course < 6; course++)
    path(rules, `M${padding} ${staff + course * space} H${end}`, "lute-rule");
  path(rules, `M${padding} ${staff}v${space * 5} M${end} ${staff}v${space * 5}`, "lute-bar");
  if (meter) {
    svgNode(rules, "rect", {
      class: "lute-paper",
      x: padding + 3,
      y: staff + space * 1.5,
      width: meterWidth - 6,
      height: 2 * space,
    });
    meter
      .split("/")
      .forEach((n, i) =>
        label(rules, padding + meterWidth / 2, staff + space * (2 + i) + 5, n, "lute-meter")
      );
  }
  let prev: EngraveMusicEvent | undefined;
  for (const [order, slot] of row.entries()) {
    const { bar, index, event, group, flat } = slot;
    const dx = step * (index === 0 ? 1.28 : 1),
      center = x + dx / 2;

    if (index === 0 || order === 0) {
      if (order !== 0) path(rules, `M${x} ${staff}v${space * 5}`, "lute-bar");
      label(rules, center, y + 15, bar + 1 + (index === 0 ? "" : " cont."), "lute-number");
      if (index === 0 && order !== 0 && params.bars[bar].time)
        label(rules, center - 22, rhythmBase - 6, params.bars[bar].time!, "lute-small");
    }
    group.replaceChildren();
    if (screen) {
      group.classList.toggle("lute-changed", screen.changes.has(flat));
      group.classList.toggle(
        "lute-in-phrase",
        !!settings.focus && flat >= settings.focus.first && flat <= settings.focus.last
      );
      svgNode(group, "rect", {
        x: x + 1,
        y: y + 20,
        width: dx - 2,
        height: actionsY - y - 36,
        rx: 6,
        class: "lute-hit",
      });
    }
    if (
      order === 0 ||
      index === 0 ||
      event.duration !== prev?.duration ||
      event.type === "rest" ||
      prev?.type === "rest" ||
      event.tuplet_start ||
      prev?.tuplet_end
    )
      rhythm(group, event, center, rhythmBase);
    let lines = drawAttack(
      group,
      event,
      hands[flat],
      original[flat],
      center,
      staff,
      settings,
      actionsY
    );
    for (const mark of settings.phrasing?.get(flat) ?? []) {
      label(group, center, actionsY + 15 * lines++, mark, "lute-phrase-mark");
    }
    cueLines = Math.max(cueLines, lines);
    x += dx;
    prev = event;
  }
  return actionsY + cueLines * 15 + 6;
}

// Keep the same SVG and event groups through reflow so keyboard focus,
// selection, playback markers and source lineage retain their identity.
export function createLuteSheet(
  svg: SVGSVGElement,
  params: EngraveParams,
  original: FingeringEvent[]
) {
  svg.replaceChildren();
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  svg.classList.add("lute-sheet");
  svg.setAttribute("aria-label", "French tablature · 13-course lute");
  const rules = svgNode(svg, "g", { "aria-hidden": "true" });
  const slots = eventSlots(params, svg);
  let layoutWidth = 0;
  let rows: System[] = [];
  return function draw(
    width: number,
    hands: FingeringEvent[],
    settings: SheetSettings,
    changes: Set<number>
  ) {
    const w = Math.max(width, column * 1.28 + 2 * padding + meterWidth);
    if (layoutWidth !== w) {
      rows = systems(slots, w);
      layoutWidth = w;
    }
    rules.replaceChildren();
    let y = 0;
    for (const row of rows)
      y = drawSystem(row, rules, w, y, params, hands, settings, { original, changes });

    svg.setAttribute("viewBox", `0 0 ${w} ${y}`);
    svg.dataset.systems = String(rows.length);
  };
}

/** Reflow the complete reading at paper scale. Each system is one unbroken
 * vector image, so the browser can paginate for the selected printer. */
export function printSystems(
  params: EngraveParams,
  hands: FingeringEvent[],
  settings: SheetSettings
) {
  // 4.5 mm between course lines across the 180 mm text area on A4.
  const width = (space * 180) / 4.5;
  return systems(eventSlots(params), width).map((row) => {
    const system = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    system.classList.add("lute-sheet");
    const rules = svgNode(system, "g");
    const height = drawSystem(row, rules, width, 0, params, hands, settings);
    for (const slot of row.slots) system.append(slot.group);
    system.setAttribute("viewBox", `0 0 ${width} ${height}`);
    return system;
  });
}
