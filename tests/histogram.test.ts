import { describe, expect, it } from "vitest";
import { histogramSvg } from "../src/histogram";

describe("histogramSvg", () => {
  it("draws 30 bins and puts the real marker at the right edge for the best result", () => {
    const svg = histogramSvg([0, 0.1, 0.2, 0.3], 1);
    expect(svg.match(/<rect /g)).toHaveLength(30);
    expect(svg).toContain('class="real" x1="632.0"');
    expect(svg).toContain("real 100%");
  });

  it("does not break when every twin equals the real return", () => {
    expect(histogramSvg([0.1, 0.1], 0.1)).toContain("<svg");
  });
});
