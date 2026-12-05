import { describe, expect, it } from "vitest";
import { magneticOffset } from "@/lib/magnetic-hover";

describe("magnetic hover", () => {
  it("pulls compact controls up to four pixels", () => {
    expect(magneticOffset(10, 0, { width: 72, height: 28 }).x).toBeCloseTo(1.2);
    expect(magneticOffset(10, 0).y).toBe(0);
    expect(magneticOffset(0, -8, { width: 96, height: 28 }).y).toBeCloseTo(-0.96);
    const far = magneticOffset(200, -180, { width: 88, height: 32 });
    expect(far.x).toBe(4);
    expect(far.y).toBe(-4);
    expect(far.scale).toBe(1);
  });

  it("damps wide short bars and keeps tiles lively", () => {
    const modelChip = magneticOffset(200, -80, { width: 220, height: 24 });
    expect(modelChip.x).toBe(1.5);
    expect(modelChip.y).toBe(-1.5);
    expect(modelChip.scale).toBe(1.01);
    const tile = magneticOffset(200, -80, { width: 280, height: 64 });
    expect(tile.x).toBe(4);
    expect(tile.y).toBe(-4);
    expect(tile.scale).toBe(1);
    const sidebar = magneticOffset(200, -40, { width: 240, height: 28, lively: true });
    expect(sidebar.x).toBe(4);
    expect(sidebar.scale).toBe(1);
  });
});
