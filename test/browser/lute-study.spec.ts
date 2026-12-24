import { expect, test } from "@playwright/test";
import path from "node:path";

test("compares Weiss placement without replacing the saved lute score", async ({ page }) => {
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
  const open = panel.getByRole("button", { name: "Fingering", exact: true });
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
  const original = await panel.locator(".artifact-preview-content svg").first().innerHTML();
  await open.click();
  const study = panel.getByRole("dialog", { name: "Lute fingering preview" });
  const render = page.waitForResponse((response) => response.url().endsWith("/api/compile"));
  await study.locator("[data-fingering-mode]").selectOption("study");
  const compiled = await render;
  expect(compiled.ok()).toBeTruthy();
  expect((await compiled.json()).data.errors).toEqual([]);
  await expect(study.locator("[data-fingering-status]")).toBeEmpty();
  await expect(study.locator("svg tspan").filter({ hasText: /^p$/ }).first()).toBeVisible();
  await expect(
    study
      .locator("svg tspan")
      .filter({ hasText: /^[1-3]$/ })
      .first()
  ).toBeVisible();
  const request = page.waitForRequest((r) => r.url().endsWith("/api/engrave"));
  await study.getByRole("checkbox", { name: /Compare Weiss/ }).check();
  expect((await request).postDataJSON()).toMatchObject({
    instrument: "baroque-lute-13",
    placement: "weiss",
    fingering: "study",
  });
  await expect(study.locator("[data-fingering-status]")).toBeEmpty();
  await expect(study.getByRole("checkbox")).toBeChecked();
  await expect(study.locator("svg")).toBeVisible();
  await study.getByRole("button", { name: "Close" }).click();
  await expect(study).toHaveCount(0);
  expect(await panel.locator(".artifact-preview-content svg").first().innerHTML()).toBe(original);
});
