import { installPhrasing } from "./lute-phrasing.js";
import { pdfBlob } from "./artifact-preview.js";
import { weissComparison } from "./fingering-preview.js";
import { openEditBatchDialog, placeScorePlayhead, type GuidedDeliverable } from "./guided-start.js";
import type { EngraveParams } from "./lib/engrave-schema.js";
import type { FingeringEvent, FingeringMode } from "./lib/lute-hands.js";
import type { ArrangementPosition } from "./lib/music-domain.js";
import { loadBrowserProfile } from "./lib/browser-profiles.js";
import { InstrumentModel } from "./lib/instrument-model.js";
import { mountLuteAlternatives } from "./lute-alternatives.js";
import {
  createLuteSheet,
  printSystems,
  type SheetSettings,
  type LuteLayers,
} from "./lute-sheet.js";
import { compileTool, engraveTool } from "./server-tools.js";
import "./lute-reader.css";

const toolbar = `
  <div class="lute-nav">
    <span class="lute-brand">Vellum</span>
    <button type="button" data-chat aria-expanded="false">Chat &amp; projects</button>
    <div class="lute-tools"></div>
    <button type="button" data-inspect aria-expanded="false" aria-controls="lute-inspector">Inspector</button>
    <button type="button" data-print>Print</button>
  </div>
  <div class="lute-tools-row">
    <div class="lute-options" aria-label="Fingering">
      <button data-mode="clean">Clean</button><button data-mode="editorial">Editorial</button><button data-mode="study">Study</button>
    </div>
    <button data-phrasing aria-expanded="false">Phrasing</button>
    <div class="lute-layers">
      <label><input type="checkbox" checked data-layer="left">Left hand</label>
      <label><input type="checkbox" checked data-layer="right">Right hand</label>
      <label><input type="checkbox" checked data-layer="shifts">Shifts</label>
      <label><input type="checkbox" checked data-layer="damping">Damping</label>
      <label><input type="checkbox" checked data-layer="ornaments">Ornaments</label>
      <label>Course 13 <select data-bass-sign><option>13</option><option>6</option><option>?</option></select></label>
    </div>
  </div>
  <output data-reader-status></output>
`;
const heading = `
  <div><div class="lute-eyebrow">French tablature</div><h1></h1><div data-tuning></div></div>
  <div class="lute-diapasons">Diapasons · courses 7–13<strong></strong></div>`;
const comparison = `
  <div class="lute-difference">
    <div><div class="lute-eyebrow" data-change-title></div><b data-change-text></b><div data-change-detail></div></div>
    <div class="lute-options" aria-label="Course placement">
      <button data-placement="saved">Saved</button>
      <button data-placement="weiss" title="Compare Weiss placement on courses 1–6">Weiss comparison</button>
    </div>
    <button data-jump hidden>Next change</button>
    <button data-review hidden>Review as new version</button>
  </div>
  <div class="lute-shape-head" hidden><strong></strong>
    <button data-loop>Loop selection</button><button data-selection>Selection tools</button><button data-clear>Clear</button>
  </div>
  <div data-shapes></div>
`;

type Choice = "saved" | "weiss" | "alternative";
type Reading = { choice: Choice; params: EngraveParams; hands: FingeringEvent[] };
function different(a: FingeringEvent, b: FingeringEvent) {
  return a.notes.some((n, i) => n.course !== b.notes[i].course || n.fret !== b.notes[i].fret);
}
function location(n: FingeringEvent["notes"][number]) {
  return `course ${n.course}, ${n.fret ? "fret " + n.fret : "open"}`;
}

// The reader is a disposable projection. Only an explicit, validated edit
// batch can change the saved positions. Its playback stays on that version.
export function installLuteReader(panel: HTMLElement, deliverable: GuidedDeliverable) {
  const { luteParams: params, luteHands: original } = deliverable.compiled;
  if (!params || !original || params.instrument !== "baroque-lute-13") return;
  const shell = panel.querySelector<HTMLElement>(".artifact-preview-shell")!;
  const inspector = shell.querySelector<HTMLElement>(".artifact-preview-header")!;
  const content = shell.querySelector<HTMLElement>(".artifact-preview-content")!;
  const svg = content.querySelector<SVGSVGElement>("svg");
  if (!svg) return;
  const instance = deliverable.targetConfiguration.instrumentInstance;
  const model = InstrumentModel.fromProfile(loadBrowserProfile("baroque-lute-13"), instance);
  const settings: SheetSettings = {
    mode: "study",
    sign: params.course_13_sign ?? (instance?.courses[12]?.notationIdentity === "?" ? "?" : "13"),
    layers: { left: true, right: true, shifts: true, damping: true, ornaments: true },
  };
  const saved: Reading = { choice: "saved", params, hands: original };
  const sourceEvents = params.bars.flatMap((b) => b.events);
  const get = <T extends HTMLElement = HTMLButtonElement>(selector: string) =>
    shell.querySelector<T>(selector)!;
  const all = <T extends HTMLElement = HTMLButtonElement>(selector: string) =>
    Array.from(shell.querySelectorAll<T>(selector));
  shell.classList.add("lute-reader");
  inspector.id = "lute-inspector";
  inspector.setAttribute("aria-label", "Score inspector");
  inspector.hidden = true;
  const nav = document.createElement("div");
  nav.className = "lute-toolbar";
  nav.innerHTML = toolbar;
  const intro = document.createElement("div");
  intro.className = "lute-intro";
  intro.innerHTML = heading;
  const legend = document.createElement("div");
  legend.className = "lute-legend";
  legend.innerHTML = `<span><b>1–4</b> Left fingers</span><span><i>p i m a</i> Right fingers</span><span>“Damp” names the course to silence</span><span data-hint></span>`;
  const area = document.createElement("section");
  area.className = "lute-comparison";
  area.innerHTML = comparison;
  const transport = document.createElement("div");
  transport.className = "lute-transport";
  transport.innerHTML = `<button type="button" data-mix aria-expanded="false">Practice &amp; mix</button>`;
  shell.prepend(nav);
  shell.append(area, transport);
  content.before(intro);
  content.after(legend);
  get(".lute-tools").append(get(".artifact-preview-controls"));
  const outputs = shell.querySelector(".artifact-output-selector");
  if (outputs) get(".lute-tools").prepend(outputs);
  const hide = document.createElement("button");
  hide.textContent = "Close inspector";
  hide.className = "lute-hide-inspector";
  inspector.prepend(hide);
  const tune = (params.diapason_scheme ?? "d_minor").replace("_", " ");
  const name = params.title?.trim() || "Lute arrangement";
  get(".lute-intro h1").textContent = name;
  const ref = instance?.tuningState.referencePitchHz;
  const layout = instance?.physicalSetup.stoppedCourseCount;
  get("[data-tuning]").textContent =
    `13-course baroque lute · ${tune[0].toUpperCase() + tune.slice(1)} tuning${ref ? " · A = " + ref + " Hz" : ""}${layout ? " · frets on 1–" + layout : ""}`;
  get(".lute-diapasons strong").textContent = Array.from(
    model.diapasonPitches(params.diapason_scheme).values()
  )
    .map((p) => p.replace(/\d+$/, "").replace("b", "♭").replace("#", "♯"))
    .join(" ");
  const bar = get<HTMLSelectElement>("[data-bass-sign]");
  bar.value = settings.sign;
  const feedback = get<HTMLOutputElement>("[data-reader-status]");
  let current = saved;
  let weiss: Reading | undefined;
  let changes: number[] = [];
  let focus = 0;
  const draw = createLuteSheet(svg, params, original);
  const resize = () => {
    const width = lastWidth || content.clientWidth;
    if (!width) return;
    draw(width / zoom, current.hands, settings, new Set(changes));
    const marker = svg.querySelector<SVGLineElement>(".score-playhead");
    const active = svg.querySelector<SVGGElement>(".playback-active");
    if (marker && active) placeScorePlayhead(marker, active, active);
  };
  let zoom = 1;
  const resizeObserver = new ResizeObserver((entries) => {
    if (!shell.isConnected) return;
    if (entries[0].contentRect.width !== lastWidth) {
      lastWidth = entries[0].contentRect.width;
      resize();
    }
  });
  let lastWidth = 0;
  resizeObserver.observe(content);
  // The zoom controls change the system spacing instead of zooming a paper bitmap.
  const zoomLabel = get("[data-artifact-zoom-label]");
  const viewerZoom = new MutationObserver(() => {
    if (!content.style.width.endsWith("%")) return;
    zoom = Number.parseFloat(content.style.width) / 100;
    zoomLabel.toggleAttribute("data-scaled", zoom !== 1);
    resize();
  });
  viewerZoom.observe(content, { attributes: true, attributeFilter: ["style"] });
  zoomLabel.setAttribute("aria-live", "polite");
  const status = (text: string) => {
    feedback.textContent = text;
  };
  const updateCaption = () => {
    const id = changes[focus];
    const old = original[id],
      next = current.hands[id];
    const title = get("[data-change-title]"),
      desc = get("[data-change-text]"),
      detail = get("[data-change-detail]");
    const jump = get("[data-jump]");
    jump.hidden = changes.length === 0;
    jump.textContent = changes.length > 1 ? "Next change" : "Show change";
    get("[data-review]").hidden = changes.length === 0;
    if (!old) {
      title.textContent =
        current.choice === "saved"
          ? "Arrangement · v" + deliverable.arrangementScoreVersion
          : "No placement changes";
      desc.textContent =
        current.choice === "saved"
          ? "Select a chord to see other playable shapes."
          : "The comparison matches the saved courses.";
      detail.textContent =
        "Weiss comparison uses courses 1–6. Both hands are editorial suggestions.";
      return;
    }
    const diff = old.notes.flatMap((n, i) => {
      const alt = next.notes[i];
      return n.course === alt.course && n.fret === alt.fret
        ? []
        : [`${n.pitch} · ${location(n)} → ${location(alt)}`];
    });
    title.textContent = `${current.choice === "weiss" ? "Weiss" : "Shape"} preview · bar ${old.bar} · ${focus + 1} of ${changes.length}${changes.length === 1 ? " change" : " changes"}`;
    desc.textContent = diff.join(" · ");
    detail.textContent = "Same sounding pitches. Playback follows the saved score.";
  };
  const phrasing = installPhrasing(shell, svg, deliverable, model, settings, saved, resize);
  const update = () => {
    changes = current.hands.flatMap((h, i) => (different(original[i], h) ? [i] : []));
    if (focus >= changes.length) focus = 0;
    for (const b of all("[data-mode]"))
      b.setAttribute("aria-pressed", String(b.dataset.mode === settings.mode));
    for (const b of all("[data-placement]"))
      b.setAttribute("aria-pressed", String(b.dataset.placement === current.choice));
    for (const input of all<HTMLInputElement>("[data-layer]")) {
      const layer = input.dataset.layer as keyof LuteLayers;
      input.disabled = layer !== "ornaments" && settings.mode === "clean";
    }
    const marked = settings.mode !== "clean";
    legend.children[0].toggleAttribute("hidden", !marked || !settings.layers.left);
    legend.children[1].toggleAttribute("hidden", !marked || !settings.layers.right);
    legend.children[2].toggleAttribute("hidden", !marked || !settings.layers.damping);
    get("[data-hint]").textContent = marked
      ? settings.mode === "study"
        ? "Study · suggested fingers"
        : "Editorial · selected cues"
      : "Clean · tablature";
    updateCaption();
    phrasing.refresh(current);
    resize();
  };
  const showInspector = (open: boolean) => {
    inspector.hidden = !open;
    get("[data-inspect]").setAttribute("aria-expanded", String(open));
    if (open) hide.focus();
    else get("[data-inspect]").focus();
  };
  get("[data-inspect]").onclick = () => showInspector(inspector.hidden);
  hide.onclick = () => showInspector(false);
  inspector.addEventListener("keydown", (event) => {
    if (event.key === "Escape") showInspector(false);
  });
  get("[data-chat]").onclick = () => {
    const open = shell.classList.toggle("with-chat");
    get("[data-chat]").setAttribute("aria-expanded", String(open));
    get("[data-chat]").textContent = open ? "Close chat" : "Chat & projects";
  };
  get("[data-mix]").onclick = () => {
    get("[data-mix]").setAttribute("aria-expanded", String(transport.classList.toggle("expanded")));
  };
  for (const b of all("[data-mode]"))
    b.onclick = () => {
      settings.mode = b.dataset.mode as FingeringMode;
      update();
    };
  for (const el of all<HTMLInputElement>("[data-layer]"))
    el.onchange = () => {
      settings.layers[el.dataset.layer as keyof LuteLayers] = el.checked;
      update();
    };
  bar.onchange = () => {
    settings.sign = bar.value as SheetSettings["sign"];
    update();
  };
  get("[data-jump]").onclick = () => {
    focus = (focus + 1) % changes.length;
    updateCaption();
    svg.querySelectorAll(".lute-changed")[focus]?.scrollIntoView({ block: "nearest" });
  };
  const life = new AbortController();
  let preview: AbortController | undefined;
  let pending: Choice | undefined;
  const change = async (choice: Choice, proposed: EngraveParams) => {
    preview?.abort();
    pending = undefined;
    focus = 0;
    preview = new AbortController();
    const { signal } = preview;
    status("");
    if (choice !== "alternative") {
      for (const el of all("[data-lute-shape]"))
        el.setAttribute("aria-pressed", String(choice === "saved" && el.dataset.luteShape === "0"));
    }
    if (choice === "saved" || (choice === "weiss" && weiss)) {
      current = choice === "saved" ? saved : weiss!;
      update();
      return;
    }
    pending = choice;
    status("Checking the full phrase…");
    try {
      const result = await engraveTool.execute(
        "compare",
        { ...proposed, fingering: settings.mode },
        signal
      );
      if (signal.aborted) return;
      const hands = result.details?.fingering;
      if (!hands || hands.length !== original.length)
        throw new Error("No playable placement for this phrase.");
      current = { params: proposed, hands, choice };
      if (choice === "weiss") weiss = current;
      status("");
      update();
    } catch (error) {
      if (!signal.aborted)
        status(error instanceof Error ? error.message : "Comparison unavailable.");
    } finally {
      if (!signal.aborted) pending = undefined;
    }
  };
  get('[data-placement="saved"]').onclick = () => void change("saved", params);
  get('[data-placement="weiss"]').onclick = () => void change("weiss", weissComparison(params));

  get("[data-review]").onclick = () => {
    const edited = new Map<string, { positions: ArrangementPosition[]; pitches: string[] }>();
    for (const idx of changes) {
      const source = sourceEvents[idx];
      const id = "event_id" in source ? source.event_id : undefined;
      const stored = deliverable.arrangementEvents.find((e) => e.id === id);
      if (!stored || stored.positions.length !== current.hands[idx].notes.length) {
        status("The saved version has different positions. Reopen it to review this change.");
        return;
      }
      const positions = stored.positions.map((pos, i) => {
        const note = current.hands[idx].notes[i];
        if (pos.course === note.course && pos.fret === note.fret) return pos;
        return { ...model.tabPosition(note.course, note.fret), pitch: pos.pitch };
      });
      // A doubled course contributes two sounding strings. Moving from
      // it to the chanterelle must also update that unison multiplicity.
      const pitches = positions.flatMap((p) => model.soundingPitches(p.course, p.fret));
      edited.set(stored.id, { positions, pitches });
    }
    openEditBatchDialog(
      deliverable,
      deliverable.arrangementEvents.filter((e) => edited.has(e.id)),
      edited
    );
  };
  // beforeprint also runs for the browser menu and Cmd/Ctrl+P. Build
  // from the current hand plan, never the clipped or zoomed viewport.
  const paper = document.createElement("article");
  paper.className = "lute-print";
  const clearPaper = () => paper.remove();
  const { signal } = life;
  window.addEventListener(
    "beforeprint",
    () => {
      if (!shell.isConnected) return;
      const header = document.createElement("header");
      const title = document.createElement("h1");
      title.textContent = name;
      const tuning = document.createElement("div");
      tuning.textContent = get("[data-tuning]").textContent;
      const bass = document.createElement("div");
      bass.textContent = `Courses 7–13   ${get(".lute-diapasons strong").textContent}`;
      header.append(title, tuning, bass);
      if (settings.phrasing?.size) {
        const note = document.createElement("div");
        note.textContent = "Italic cues below the staff are editorial suggestions.";
        header.append(note);
      }
      paper.replaceChildren(header, ...printSystems(current.params, current.hands, settings));
      document.body.append(paper);
    },
    { signal }
  );
  window.addEventListener("afterprint", clearPaper, { signal });
  signal.addEventListener("abort", clearPaper, { once: true });
  get("[data-print]").onclick = () => window.print();

  const button = document.createElement("button");
  button.type = "button";
  button.dataset.lilypondPdf = "";
  button.textContent = "Download LilyPond PDF";
  const exportStatus = document.createElement("output");
  button.title = "Compile a separate edition using LilyPond";
  inspector.querySelector(".artifact-preview-meta")?.after(button, exportStatus);
  button.onclick = async () => {
    button.disabled = true;
    const snapshot = {
      ...current.params,
      course_13_sign: settings.sign,
      lute_layers: { ...settings.layers },
      fingering: settings.mode,
    };
    button.textContent = "Preparing PDF…";
    exportStatus.textContent = "";
    try {
      const engraving = await engraveTool.execute("print", snapshot, signal);
      if (!engraving.details?.source) throw new Error("Cannot engrave these positions.");
      const result = await compileTool.execute(
        "print",
        { source: engraving.details.source, format: "pdf" },
        signal
      );
      if (signal.aborted) return;
      if (!result.details?.pdf || result.details.errors.length)
        throw new Error("LilyPond could not produce the PDF.");
      const link = document.createElement("a");
      link.download = `${name.replace(/[^\p{L}\p{N} -]/gu, "-")}-${snapshot.fingering}.pdf`;
      link.href = URL.createObjectURL(pdfBlob(document, result.details.pdf));
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href));
    } catch (error) {
      if (!signal.aborted)
        exportStatus.textContent = error instanceof Error ? error.message : "PDF unavailable.";
    } finally {
      button.disabled = false;
      button.textContent = "Download LilyPond PDF";
    }
  };
  const head = get(".lute-shape-head"),
    shapes = get("[data-shapes]");
  const summary = () => get(".score-selection-summary");
  get("[data-clear]").onclick = () =>
    summary().querySelector<HTMLButtonElement>("[data-clear-selection]")?.click();
  get("[data-selection]").onclick = () => {
    showInspector(true);
    summary().scrollIntoView({ block: "nearest" });
  };
  get("[data-loop]").onclick = () =>
    summary().querySelector<HTMLButtonElement>("[data-loop-selection]")?.click();
  panel.addEventListener(
    "vellum-score-selection-changed",
    (e) => {
      const ids: string[] = (e as CustomEvent).detail.arrangementEventIds;
      if (current.choice === "alternative" || pending === "alternative")
        void change("saved", params);
      head.hidden = !ids.length;
      shapes.replaceChildren();
      if (!ids.length) return;
      get(".lute-shape-head strong").textContent = `${ids.length} selected`;
      if (ids.length !== 1) return;
      const idx = sourceEvents.findIndex((m) => "event_id" in m && m.event_id === ids[0]);
      if (idx < 0) return;
      phrasing.follow(idx);
      const hand = original[idx];
      get(".lute-shape-head strong").textContent =
        `Bar ${hand.bar} · ${hand.notes.map((n) => n.pitch).join(" + ")}`;
      mountLuteAlternatives(
        shapes,
        params,
        hand.bar - 1,
        hand.event - 1,
        (next) => void change(next === params ? "saved" : "alternative", next),
        { saved: true }
      );
      // The tray changes the available height, especially on a phone.
      svg
        .querySelector<SVGGElement>(`[data-arrangement-event-id="${CSS.escape(ids[0])}"]`)
        ?.scrollIntoView({ block: "nearest" });
      if (current.choice !== "saved")
        shapes.querySelector("[aria-pressed=true]")?.setAttribute("aria-pressed", "false");
    },
    { signal: life.signal }
  );
  panel.addEventListener(
    "vellum-preview-dispose",
    () => {
      preview?.abort();
      life.abort();
      resizeObserver.disconnect();
      viewerZoom.disconnect();
    },
    { once: true }
  );
  update();
  return {
    finish() {
      const title = get(".artifact-preview-header h1");
      title.textContent = "Score inspector";
      get(".artifact-preview-eyebrow").textContent =
        `Version ${deliverable.arrangementScoreVersion}`;
      const debug = document.querySelector("#vellum-debug-export");
      if (debug) {
        const tools = debug.cloneNode(true) as HTMLElement;
        tools.removeAttribute("id");
        tools.className = "lute-debug";
        tools
          .querySelectorAll("button")
          .forEach((el, i) => (el.onclick = () => debug.querySelectorAll("button")[i].click()));
        inspector.append(tools);
      }
    },
  };
}
