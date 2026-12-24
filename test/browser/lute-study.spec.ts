import { expect, test } from "@playwright/test";
import path from "node:path";

test("reads, prints and versions lute fingerings without replacing the saved score", async ({
  page,
}) => {
  const projections: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith("/compile")) projections.push(url.pathname + url.search);
  });
  await page.goto("/");
  const guided = page.locator("#guided-start");
  await guided
    .locator('input[type="file"]')
    .setInputFiles(path.resolve("test/fixtures/bach-chorale-cmaj.xml"));
  await guided.locator('input[name="title"]').fill("Lute placement comparison");
  await guided.locator('input[value="target.baroque-guitar"]').uncheck();
  await guided.locator('input[value="target.baroque-lute"]').check();
  await guided.locator('button[type="submit"]').click();
  const status = guided.locator("[data-guided-status]");
  const choices = guided.locator("[data-analysis-choices] button");
  const panel = page.locator("#artifacts-panel");
  const open = panel.locator("svg.lute-sheet");
  await expect
    .poll(
      async () => {
        if (await choices.first().isVisible()) await choices.first().click();
        if ((await status.getAttribute("data-error")) === "true")
          throw new Error(await status.innerText());
        return open.isVisible();
      },
      { timeout: test.info().timeout }
    )
    .toBe(true);
  const sheet = open;
  await expect(panel.locator("[data-tuning]")).toContainText("1–11");
  await expect(panel.locator("[data-bass-sign]")).toHaveValue("13");
  const events = sheet.locator("[data-arrangement-event-id]");
  await expect(events).toHaveCount(8);
  const bar2 = events.nth(1);
  const position = bar2.locator("[data-course]").first();
  await expect(position).toHaveAttribute("data-course", "2");
  await expect(position).toHaveAttribute("data-fret", "3");
  const pageWidth = await sheet.boundingBox();
  expect(pageWidth!.y + pageWidth!.height).toBeLessThan(page.viewportSize()!.height);
  const parent = await panel.getAttribute("data-arrangement-id");
  await panel.locator("[data-mode=clean]").click();
  await expect(sheet.locator(".lute-lh,.lute-rh")).toHaveCount(0);
  await panel.locator("[data-mode=study]").click();
  await expect(sheet.locator(".lute-rh").first()).toBeVisible();
  await panel.locator("[data-layer=right]").uncheck();
  await expect(sheet.locator(".lute-rh")).toHaveCount(0);
  await expect(sheet.locator(".lute-lh").first()).toBeVisible();
  await panel.locator("[data-layer=right]").check();

  const original = await events.nth(2).boundingBox();
  const request = page.waitForRequest((r) => r.url().endsWith("/api/engrave"));
  await panel.locator("[data-placement=weiss]").click();
  expect((await request).postDataJSON()).toMatchObject({
    instrument: "baroque-lute-13",
    placement: "weiss",
    fingering: "study",
  });
  await expect(position).toHaveAttribute("data-course", "1");
  await expect(position).toHaveAttribute("data-fret", "0");
  await expect(bar2.locator('[data-course="8"]')).toHaveAttribute("data-fret", "0");
  await expect(bar2.locator(".lute-moved")).toHaveCount(1);
  await expect(panel.locator("[data-change-text]")).toContainText("F4");
  expect(await events.nth(2).boundingBox()).toEqual(original);
  await expect(panel).toHaveAttribute("data-arrangement-id", parent!);
  // Preview a different shape and hide one hand. Print must snapshot that
  // exact reading, without an engraving request or the editing controls.
  await panel.locator("[data-layer=right]").uncheck();
  await page.evaluate(() => {
    window.print = () => window.dispatchEvent(new Event("beforeprint"));
  });
  await panel.getByRole("button", { name: "Print", exact: true }).click();
  const paper = page.locator("body > .lute-print");
  await expect(paper.locator("h1")).toHaveText("Lute placement comparison");
  await expect(paper.locator("[data-course]").nth(2)).toHaveAttribute("data-course", "1");
  await expect(paper.locator(".lute-rh, .lute-hit, .lute-moved, button")).toHaveCount(0);
  await expect(paper.locator(".lute-lh").first()).toBeAttached();
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await expect(paper).toHaveCount(0);
  await panel.locator("[data-layer=right]").check();
  await panel.locator("[data-placement=saved]").click();
  await expect(position).toHaveAttribute("data-fret", "3");
  const printed = await page.pdf({ format: "Letter", path: test.info().outputPath("reader.pdf") });
  expect(printed.toString("ascii", 0, 4)).toBe("%PDF");
  await expect(paper).toHaveCount(0);
  expect(projections).toEqual([expect.stringMatching(/\/compile\?view=reader$/)]);
  await panel.locator("[data-inspect]").click();
  const download = page.waitForEvent("download");
  const print = page.waitForResponse((r) => r.url().endsWith("/api/compile"));
  await panel.locator("[data-lilypond-pdf]").click();
  const body = await (await print).json();
  expect(body.data?.errors, JSON.stringify(body.error)).toEqual([]);
  expect(body.data?.pdf).toMatch(/^JVBER/);
  const pdf = await download;
  expect(pdf.suggestedFilename()).toMatch(/study\.pdf$/);
  await pdf.saveAs(test.info().outputPath("study.pdf"));
  await panel.locator(".lute-hide-inspector").click();

  await page.setViewportSize({ width: 390, height: 820 });
  await expect
    .poll(async () => Number(await sheet.getAttribute("data-systems")))
    .toBeGreaterThan(1);
  await expect(events.first()).toBeInViewport();
  const chat = panel.locator("[data-chat]");
  await chat.click();
  await expect(chat).toHaveText("Close chat");
  await chat.click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await panel.locator("[data-inspect]").click();
  await expect(panel.locator("#lute-inspector")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.locator("#lute-inspector")).toBeHidden();
  await chat.click();
  await expect(sheet).toHaveAttribute("data-systems", "2");
  const tops = await sheet
    .locator(".lute-hit")
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("y")));
  expect(new Set(tops.slice(0, 4)).size).toBe(1);
  expect(tops[4]).not.toBe(tops[3]);
  await chat.click();
  await expect(sheet).toHaveAttribute("data-systems", "1");
  await bar2.click();
  await expect(panel.locator(".lute-shapes")).toBeVisible();
  await panel.locator('[data-lute-shape="1"]').click();
  await expect(position).toHaveAttribute("data-course", "1");
  await panel.locator("[data-review]").click();
  const edit = page.locator("#vellum-edit-batch");
  await expect(edit.locator(".edit-batch-status")).toContainText("Validation passed");
  await edit.getByLabel("Edit batch rationale").fill("Let the open first course ring.");
  await edit.getByRole("button", { name: "Save as new version" }).click();
  await expect(panel).toHaveAttribute("data-arrangement-version", "2", {
    timeout: test.info().timeout,
  });
  await expect(position).toHaveAttribute("data-course", "1");
  await page.reload();
  await expect(position).toHaveAttribute("data-fret", "0");
  await expect(page.locator("#guided-start")).not.toBeVisible();
  await expect(panel.locator("[data-placement=saved]")).toHaveAttribute("aria-pressed", "true");
  const url = new URL(page.url());
  url.searchParams.set("arrangement", parent!);
  await page.goto(url.href);
  await expect(position).toHaveAttribute("data-fret", "3");
});
