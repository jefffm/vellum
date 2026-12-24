import { expect, test } from "@playwright/test";
import path from "node:path";

test("studies the Hopkins phrases and prints chosen cues without rewriting the tab", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  const guided = page.locator("#guided-start");
  await guided
    .locator("input[type=file]")
    .setInputFiles(path.resolve("test/fixtures/hopkins-1863-d-minor.musicxml"));
  await guided.locator("input[name=title]").fill("Hopkins · 1863");
  await guided.locator('input[value="target.baroque-guitar"]').uncheck();
  await guided.locator('input[value="target.baroque-lute"]').check();
  await guided.locator("button[type=submit]").click();
  const sheet = page.locator("#artifacts-panel .lute-sheet");
  await expect(sheet).toBeVisible({ timeout: testInfo.timeout });
  const panel = page.locator(".lute-phrasing");
  const phrases = panel.locator("[data-phrases]");
  const marks = sheet.locator(".lute-phrase-mark");
  const toggle = page.getByRole("button", { name: "Phrasing", exact: true });
  const source = () =>
    sheet
      .locator("[data-course]")
      .evaluateAll((items) =>
        items.map((n) => [n.getAttribute("data-course"), n.getAttribute("data-fret")])
      );
  const before = await source();
  await expect(marks).toHaveCount(0);
  await toggle.click();
  await expect(phrases.locator("option")).toHaveText([
    "Bars 1–4 · Phrase",
    "Bars 5–8 · Phrase",
    "Bars 9–15 · Section",
    "Bars 16–20 · Phrase",
    "Bars 21–24 · Phrase",
    "Bars 25–32 · Section",
    "Bars 33–39 · Return",
  ]);
  await expect(marks).toHaveCount(7);
  await expect(panel.getByText("Tremblement", { exact: true })).toHaveCount(0);
  await panel.locator("[data-next-phrase]").click();
  await expect(panel.locator("[data-repeat]")).toContainText("from bar 1.");
  const trill = panel.getByRole("checkbox", { name: "Tremblement" });
  await trill.check();
  await expect(marks.filter({ hasText: "tr." })).toHaveCount(1);
  await page.locator("[data-layer=ornaments]").uncheck();
  await expect(marks.filter({ hasText: "tr." })).toHaveCount(0);
  await page.locator("[data-layer=ornaments]").check();
  await phrases.selectOption("2");
  await expect(panel.locator("[data-evidence]")).toContainText("open fifth");
  await expect(panel.locator("[data-cadence]")).toContainText("A → D");
  await phrases.selectOption("4");
  await expect(panel.locator("[data-repeat]")).toContainText("from bar 17.");
  await expect(panel.locator("[data-section]")).toContainText("Chorus");
  await panel.locator("summary").click();
  await expect(panel.locator("[data-repeats]")).toContainText("diapason");
  await phrases.selectOption("5");
  await expect(panel.locator("[data-cadence]")).toContainText("B♭ → F");
  await phrases.selectOption("6");
  await expect(panel.locator("[data-evidence]")).toContainText("may lead back");
  await expect(trill).toHaveCount(0);
  await panel.locator("[data-end-as]").selectOption("final");
  await expect(trill).toBeVisible();
  await expect(marks.last()).toHaveText("Final");
  await expect.poll(source).toEqual(before);
  await page.evaluate(() => window.dispatchEvent(new Event("beforeprint")));
  const paper = page.locator("body > .lute-print");
  await expect(paper.locator(".lute-phrase-mark")).toHaveCount(8);
  await expect(paper.locator(".lute-phrase-mark").last()).toHaveText("Final");
  await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
  await page.locator("[data-mode=clean]").click();
  await expect(marks).toHaveCount(0);
  await page.reload();
  await toggle.click({ timeout: testInfo.timeout });
  await expect(marks.last()).toHaveText("Final");
  await phrases.selectOption("1");
  await expect(trill).toBeChecked();
  await page.setViewportSize({ width: 390, height: 820 });
  await expect(panel).toBeInViewport();
  await expect(sheet).toBeInViewport();
  await panel.locator("[data-phrase-close]").click();
  await expect(marks).toHaveCount(0);
});
