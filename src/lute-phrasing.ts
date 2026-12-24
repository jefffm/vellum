import type { GuidedDeliverable } from "./guided-start.js";
import type { EngraveParams } from "./lib/engrave-schema.js";
import type { FingeringEvent } from "./lib/lute-hands.js";
import type { InstrumentModel } from "./lib/instrument-model.js";
import { analyzeLutePhrases, type LutePhrase } from "./lib/lute-phrases.js";
import { endingNames, endings, phraseStudy, type ReadingCue } from "./lib/lute-expression.js";
import type { SheetSettings } from "./lute-sheet.js";
import "./lute-phrasing.css";

const panel = `
  <div class="phrase-head"><h2>Phrase guide</h2><button data-phrase-close aria-label="Close phrase guide">×</button></div>
  <div class="phrase-nav">
    <button data-previous-phrase aria-label="Previous phrase">‹</button>
    <select aria-label="Phrase" data-phrases></select>
    <button data-next-phrase aria-label="Next phrase">›</button>
  </div>
  <div data-repeat></div>
  <div class="phrase-caption"><div class="lute-eyebrow" data-section></div>
    <h3 data-cadence></h3><p data-evidence></p>
    <label>Play as <select data-end-as aria-label="Play as"></select></label>
    <p data-feel></p>
    <button data-find-end>Show arrival</button>
  </div>
  <h3>Performance cues</h3>
  <p class="phrase-note" data-phrase-help></p>
  <div data-cue-list></div>
  <details><summary>Texture &amp; Weiss comparison</summary>
    <p data-texture></p><p data-bass></p><p data-harmony></p>
    <div class="lute-eyebrow">Haslemere manuscript</div>
    <p data-comparison></p><p data-closure></p><p data-repeats></p>
    <p class="phrase-note">These are written bar endings. The corpus has no reliable ornament labels. Gesture choices are editorial.</p>
  </details>
  <output data-phrase-status></output>`;

type Kind = LutePhrase["kind"];
type Reading = { params: EngraveParams; hands: FingeringEvent[] };
export function installPhrasing(
  shell: HTMLElement,
  svg: SVGSVGElement,
  deliverable: GuidedDeliverable,
  model: InstrumentModel,
  settings: SheetSettings,
  initial: Reading,
  redraw: () => void
) {
  const toggle = shell.querySelector<HTMLButtonElement>("[data-phrasing]")!;
  const viewport = shell.querySelector<HTMLElement>(".artifact-preview-viewport")!;
  const desk = document.createElement("div");
  desk.className = "lute-desk";
  const aside = document.createElement("aside");
  aside.className = "lute-phrasing";
  aside.setAttribute("aria-label", "Phrase guide");
  aside.hidden = true;
  aside.innerHTML = panel;
  viewport.before(desk);
  desk.append(viewport, aside);
  const get = <T extends HTMLElement = HTMLElement>(selector: string) =>
    aside.querySelector<T>(selector)!;
  const select = get<HTMLSelectElement>("[data-phrases]"),
    kind = get<HTMLSelectElement>("[data-end-as]");
  const { workspaceId, arrangementScoreId, arrangementScoreVersion, arrangementEvents, compiled } =
    deliverable;
  const storageKey = JSON.stringify([
    "vellum.lute-phrasing",
    workspaceId,
    arrangementScoreId,
    arrangementScoreVersion,
  ]);
  const selected = new Set<string>(),
    overrides = new Map<number, Kind>();
  const warning = () =>
    (get("output").textContent = "Browser storage unavailable. Choices last for this visit.");
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      const { marks, roles } = JSON.parse(raw);
      for (const id of marks) if (typeof id === "string") selected.add(id);
      for (const [index, value] of roles)
        if (Number.isInteger(index) && Object.hasOwn(endingNames, value))
          overrides.set(index, value);
    }
  } catch {
    warning();
  }
  function save() {
    try {
      localStorage.setItem(
        storageKey,
        JSON.stringify({ marks: [...selected], roles: [...overrides] })
      );
    } catch {
      warning();
    }
  }
  let reading: Reading;
  let phrases: LutePhrase[] = [];
  let studies: ReturnType<typeof phraseStudy>[] = [];
  const byId = new Map(arrangementEvents.map((e) => [e.id, e]));
  const source = initial.params.bars.flatMap((b) => b.events);
  let current = 0;
  const range = (p: LutePhrase) =>
    p.startBar === p.endBar ? `Bar ${p.endBar}` : `Bars ${p.startBar}–${p.endBar}`;
  const role = (p: LutePhrase) => overrides.get(p.last) ?? p.kind;
  // A fingering-specific choice only survives in readings with the same grip.
  const key = (cue: ReadingCue) =>
    JSON.stringify([
      cue.index,
      cue.name,
      reading.hands[cue.index].notes.map((n) => [n.course, n.fret, n.left, n.right, n.held]),
    ]);
  function annotate() {
    const p = phrases[current];
    settings.focus = !aside.hidden && p ? { first: p.first, last: p.last } : undefined;
    settings.phrasing = undefined;
    if (aside.hidden || !p || settings.mode === "clean") return;
    const marks = new Map<number, string[]>();
    const mark = (i: number, word: string) => marks.set(i, [...(marks.get(i) ?? []), word]);
    for (const [i, phrase] of phrases.entries()) {
      for (const cue of studies[i].cues) {
        if (selected.has(key(cue)) && (!cue.ornament || settings.layers.ornaments))
          mark(cue.index, cue.sign);
      }
      mark(phrase.last, endingNames[role(phrase)]);
    }
    settings.phrasing = marks;
  }
  function locate(i: number) {
    const items = svg.querySelectorAll<SVGGElement>(".vellum-score-event");
    for (const el of items) el.classList.remove("lute-locate");
    items[i]?.classList.add("lute-locate");
    items[i]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function render() {
    annotate();
    const p = phrases[current];
    if (aside.hidden || !p) return;
    const info = studies[current];
    select.value = String(current);
    get<HTMLButtonElement>("[data-previous-phrase]").disabled = current === 0;
    get<HTMLButtonElement>("[data-next-phrase]").disabled = current === phrases.length - 1;
    get("[data-section]").textContent = [p.label, endingNames[role(p)] + " ending"]
      .filter(Boolean)
      .join(" · ");
    get("[data-cadence]").textContent = p.cadence;
    get("[data-evidence]").textContent = p.detail;
    const repeat = get("[data-repeat]");
    repeat.hidden = !p.repeatOf;
    repeat.textContent = p.repeatOf ? `Melody returns from bar ${p.repeatOf}. ${info.reprise}` : "";
    kind.replaceChildren(new Option("Suggested · " + endingNames[p.kind], ""));
    for (const [value, label] of Object.entries(endingNames))
      if (value !== p.kind) kind.add(new Option(label, value));
    kind.value = overrides.get(p.last) ?? "";
    get("[data-feel]").textContent = endings[role(p)];
    get("[data-phrase-help]").textContent =
      settings.mode === "clean"
        ? "Choose Study or Editorial to see and print marks."
        : "Choose cues for the tab and printout. Closing the guide hides them. Playback stays literal.";
    const list = get("[data-cue-list]");
    list.replaceChildren();
    if (!info.cues.length)
      list.textContent = "Leave this phrase plain. No supported gesture found in this grip.";
    for (const cue of info.cues) {
      const h = reading.hands[cue.index];
      const row = document.createElement("div");
      const label = document.createElement("label");
      const name = document.createElement("strong");
      name.textContent = cue.name;
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = selected.has(key(cue));
      box.disabled = settings.mode === "clean" || (!!cue.ornament && !settings.layers.ornaments);
      const btn = document.createElement("button");
      btn.textContent = `Bar ${h.bar} · ${h.event}`;
      btn.setAttribute("aria-label", `Show ${cue.name} at bar ${h.bar}, event ${h.event}`);
      btn.onclick = () => locate(cue.index);
      const reason = document.createElement("p");
      reason.textContent =
        cue.ornament && !settings.layers.ornaments
          ? "Enable the Ornaments layer to mark this gesture."
          : cue.reason;
      box.onchange = () => {
        if (box.checked) selected.add(key(cue));
        else selected.delete(key(cue));
        save();
        annotate();
        redraw();
        locate(cue.index);
      };
      label.append(box, name);
      row.append(label, btn, reason);
      list.append(row);
    }
    for (const field of ["texture", "harmony", "bass", "comparison", "closure", "repeats"] as const)
      get(`[data-${field}]`).textContent = info[field];
  }
  function go(i: number, jump = true) {
    if (!phrases[i]) return;
    current = i;
    aside.scrollTop = 0;
    svg.querySelector(".lute-locate")?.classList.remove("lute-locate");
    render();
    redraw();
    if (jump) locate(phrases[i].last);
  }
  function refresh(value: Reading) {
    if (reading !== value) {
      reading = value;
      phrases = analyzeLutePhrases(value.params, value.hands, arrangementEvents, compiled.luteForm);
      toggle.disabled = !phrases.length;
      if (!phrases[current]) current = 0;
      select.replaceChildren(
        ...phrases.map((p, i) => new Option(range(p) + " · " + endingNames[role(p)], String(i)))
      );
      studies = phrases.map((p) =>
        phraseStudy(source, value.hands, byId, model, { ...p, kind: role(p) })
      );
    }
    render();
  }
  toggle.onclick = () => {
    aside.hidden = !aside.hidden;
    toggle.setAttribute("aria-expanded", String(!aside.hidden));
    render();
    redraw();
    if (!aside.hidden) select.focus();
    else {
      svg.querySelector(".lute-locate")?.classList.remove("lute-locate");
      toggle.focus();
    }
  };
  get("[data-phrase-close]").onclick = () => toggle.click();
  aside.onkeydown = (e) => {
    if (e.key === "Escape") toggle.click();
  };
  select.onchange = () => go(Number(select.value));
  get("[data-next-phrase]").onclick = () => go(current + 1);
  get("[data-previous-phrase]").onclick = () => go(current - 1);
  get("[data-find-end]").onclick = () => locate(phrases[current].last);
  kind.onchange = () => {
    const p = phrases[current];
    if (kind.value) overrides.set(p.last, kind.value as Kind);
    else overrides.delete(p.last);
    save();
    select.options[current].textContent = range(p) + " · " + endingNames[role(p)];
    studies[current] = phraseStudy(source, reading.hands, byId, model, {
      ...p,
      kind: role(p),
    });
    go(current);
  };
  refresh(initial);
  return {
    refresh,
    follow(i: number) {
      const match = phrases.findIndex((p) => i >= p.first && i <= p.last);
      if (match >= 0 && match !== current) {
        if (aside.hidden) current = match;
        else go(match, false);
      }
    },
  };
}
