import { describe, expect, it } from "vitest";
import { histogramSvg } from "../src/histogram";

describe("histogramSvg", () => {
  it("draws 60 bins and puts the real marker at the right edge for the best result", () => {
    const svg = histogramSvg([0, 0.1, 0.2, 0.3], 1);
    expect(svg.match(/<rect /g)).toHaveLength(60);
    expect(svg).toContain('class="real" x1="632.0"');
    expect(svg).toContain("your rule +100%");
  });

  it("marks the 95% bar and the median at the same twins runVerdict uses", () => {
    const twins = Array.from({ length: 1000 }, (_, i) => i / 1000); // unsorted order does not matter
    const svg = histogramSvg(twins.reverse(), 0.5);
    expect(svg).toContain("95% bar +95%"); // twin #950 of 1000 (index 949)
    expect(svg).toContain("median +50%"); // index 500
  });

  it("does not break when every twin equals the real return", () => {
    expect(histogramSvg([0.1, 0.1], 0.1)).toContain("<svg");
  });
});
