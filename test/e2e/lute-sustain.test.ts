import { expect, it } from "vitest";
import { engrave } from "../../src/server/lib/engrave.js";
import type { CompileResult } from "../../src/types.js";
import { TestServer } from "../lib/test-server.js";

it("ties only the held course of a French-tab chord and counts the musical bar once", async () => {
  const server = await TestServer.start();
  try {
    // Repeat an isolated shape, sustaining the retuned bass while restriking the top.
    const { source } = engrave({
      instrument: "baroque-lute-13",
      template: "french-tab",
      time: "4/4",
      diapason_scheme: "d_major",
      bars: [
        {
          events: [true, false].map((tie) => ({
            type: "chord" as const,
            positions: [
              { input: "position" as const, course: 8, fret: 0, tie },
              { input: "position" as const, course: 1, fret: 0 },
            ],
            duration: "2",
          })),
        },
      ],
    });
    expect(source).toContain("<fis,~\\8 f'\\1>2");
    expect(source).not.toContain("<fis,~ f'>2");
    const response = await server.post("/api/compile", { source });
    const result = (response.data as { data: CompileResult }).data;
    expect(result.errors).toEqual([]);
    expect(result.svg).toContain("<svg");
    expect(result).toMatchObject({ barCount: 1, voiceCount: 1 });
  } finally {
    await server.stop();
  }
});

it("prints the stopped eleventh course below a simultaneous open seventh in French tab", async () => {
  const server = await TestServer.start();
  try {
    // Isolated position check. Both basses normally occupy the same row in LilyPond.
    const { source } = engrave({
      instrument: "baroque-lute-13",
      template: "french-tab",
      bars: [
        {
          events: [
            {
              type: "chord",
              positions: [
                { input: "position", course: 11, fret: 1 },
                { input: "position", course: 7, fret: 0 },
              ],
              duration: "1",
            },
          ],
        },
      ],
    });
    const response = await server.post("/api/compile", { source });
    const result = (response.data as { data: CompileResult }).data;
    expect(result.errors).toEqual([]);
    const labels = [
      ...result.svg!.matchAll(
        /<g transform="translate\([^,]+, ([\d.]+)\)">\s*<text[^>]*>\s*<tspan>([^<]+)<\/tspan>/g
      ),
    ];
    const rowOf = (label: string) => Number(labels.find((m) => m[2] === label)?.[1]);
    expect(rowOf("4b")).toBeGreaterThan(rowOf("a"));
  } finally {
    await server.stop();
  }
});
