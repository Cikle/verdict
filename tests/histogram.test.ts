import { describe, expect, it } from "vitest";
import { histogramSvg } from "../src/histogram";

describe("histogramSvg", () => {
  it("draws 60 bins and puts the real marker at the right edge for the best result", () => {
    const svg = histogramSvg([0, 0.1, 0.2, 0.3], 1);
    expect(svg.match(/<rect x=/g)).toHaveLength(60);
    expect(svg).toContain('class="real" x1="632.0"');
    expect(svg).toContain("your rule +100%");
  });

  it("marks the pass line and the median at the same twins runVerdict uses", () => {
    const twins = Array.from({ length: 1000 }, (_, i) => i / 1000); // unsorted order does not matter
    const svg = histogramSvg(twins.reverse(), 0.5);
    expect(svg).toContain("pass line +95%"); // twin #950 of 1000 (index 949)
    expect(svg).toContain("median +50%"); // index 500
  });

  it("colours the rule line red below the pass line and lime above it, labels beside their own line", () => {
    const twins = Array.from({ length: 1000 }, (_, i) => i / 100); // 0%..999%, pass line +949%
    expect(histogramSvg(twins, 3)).toMatch(/class="real"[^>]*stroke="#ff8f87"/);
    expect(histogramSvg(twins, 9.8)).toMatch(/class="real"[^>]*stroke="#c6f23f"/);
    expect(histogramSvg(twins, 1)).toMatch(/fill="#d7dae0">pass line/);
    expect(histogramSvg(twins, 1)).toContain('class="pass-zone"');
  });

  it("live build: bars only while twins are missing, sized toward their final height; all marks once complete", () => {
    const twins = Array.from({ length: 1000 }, (_, i) => i / 1000);
    const part = histogramSvg(twins.slice(0, 500), 0.5, 1000);
    expect(part).toContain('class="hist live"');
    expect(part).not.toContain('class="real"');
    expect(part).not.toContain("pass-zone");
    const height = (svg: string) => Math.max(...[...svg.matchAll(/<rect x="[^"]*" y="[^"]*" width="[^"]*" height="([\d.]+)"/g)].map((m) => Number(m[1])));
    expect(height(part)).toBeCloseTo(height(histogramSvg(twins, 0.5)) / 2, 0); // half the twins, half the height
    const full = histogramSvg(twins, 0.5, 1000);
    expect(full).toContain('class="hist live"');
    expect(full).toContain('class="real"');
    expect(full).toContain("median +50%");
    expect(histogramSvg([], 0, 1000)).toContain("<svg");
  });

  it("does not break when every twin equals the real return", () => {
    expect(histogramSvg([0.1, 0.1], 0.1)).toContain("<svg");
  });
});
