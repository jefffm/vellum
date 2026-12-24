// @vitest-environment jsdom
import { expect, it } from "vitest";
import { createLuteSheet, frenchSign, type SheetSettings } from "./lute-sheet.js";
import type { FingeringEvent } from "./lib/lute-hands.js";
import type { EngraveParams } from "./lib/engrave-schema.js";

it("keeps a stopped diapason legible under all bottom course conventions", () => {
  expect(frenchSign(7, 0, "13")).toBe("a");
  expect(frenchSign(10, 1, "13")).toBe("///b");
  expect(frenchSign(11, 0, "13")).toBe("4");
  expect(frenchSign(11, 1, "13")).toBe("4b");
  for (const sign of ["?", "6", "13"] as const) expect(frenchSign(13, 0, sign)).toBe(sign);
});

it("preserves event anchors, line spacing and rhythm through comparison, reflow and layer changes", () => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const params: EngraveParams = {
    instrument: "baroque-lute-13",
    template: "french-tab",
    bars: [
      {
        events: [
          {
            type: "chord",
            duration: "4",
            ornament: "prall",
            event_id: "chord",
            positions: [
              { input: "position", course: 2, fret: 3 },
              { input: "position", course: 8, fret: 0 },
            ],
          },
          { type: "rest", duration: "4", event_id: "rest" },
        ],
      },
    ],
  };
  const saved: FingeringEvent[] = [
    {
      bar: 1,
      event: 1,
      attack: "together",
      notes: [
        { pitch: "F4", course: 2, fret: 3, left: 2, right: "i" },
        { pitch: "F2", course: 8, fret: 0, right: "p" },
      ],
    },
    { bar: 1, event: 2, attack: "together", notes: [] },
  ];
  const settings: SheetSettings = {
    mode: "study",
    sign: "13",
    layers: { left: true, right: true, ornaments: true, shifts: true, damping: true },
  };
  const draw = createLuteSheet(svg, params, saved);
  draw(200, saved, settings, new Set());
  expect(svg.dataset.systems).toBe("2");
  const anchor = svg.querySelector('[data-arrangement-event-id="chord"]')!;
  const nextY = () =>
    svg.querySelector('[data-arrangement-event-id="rest"] .lute-hit')?.getAttribute("y");
  const before = nextY();
  expect(before).toBeTruthy();
  expect(anchor.querySelector(".lute-ornament")?.textContent).toBe("prall");
  expect(anchor.querySelector(".lute-lh")?.textContent).toBe("2");
  draw(200, [{ ...saved[0], shift: 2, prepare: 8 }, saved[1]], settings, new Set([0]));
  expect(anchor.classList.contains("lute-changed")).toBe(true);
  expect(nextY()).toBe(before);
  expect(anchor.querySelectorAll(".lute-cue")).toHaveLength(2);
  draw(
    500,
    saved,
    { ...settings, mode: "clean", layers: { ...settings.layers, ornaments: false } },
    new Set()
  );
  expect(svg.dataset.systems).toBe("1");
  expect(svg.querySelector('[data-arrangement-event-id="chord"]')).toBe(anchor);
  expect(svg.querySelector(".lute-lh,.lute-rh,.lute-cue,.lute-ornament,.lute-changed")).toBeNull();
  expect(svg.querySelector(".lute-rest")?.textContent).toBe("rest");
  expect(svg.querySelectorAll(".lute-flag")).toHaveLength(2);
});
