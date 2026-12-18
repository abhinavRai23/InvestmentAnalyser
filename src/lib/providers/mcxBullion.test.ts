import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchMcxBullionRates, clearMcxBullionCache } from "./mcxBullion";

describe("MCX Bullion Provider", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    clearMcxBullionCache();
  });

  it("parses MCX continuous near-month Gold (10g) and Silver (1kg) futures accurately", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        totalCount: 4,
        data: [
          { s: "MCX:GOLD1!", d: ["GOLD1!", 129002, -0.6247, -811, "Gold Futures"] },
          { s: "MCX:GOLDM1!", d: ["GOLDM1!", 127985, -0.5717, -736, "Gold Mini Futures"] },
          { s: "MCX:SILVER1!", d: ["SILVER1!", 160137, -1.8311, -2987, "Silver Futures"] },
          { s: "MCX:SILVERM1!", d: ["SILVERM1!", 161396, -1.8541, -3049, "Silver Mini Futures"] },
        ],
      }),
    } as any);

    const rates = await fetchMcxBullionRates();
    expect(rates).not.toBeNull();
    expect(rates?.gold?.symbol).toBe("MCX:GOLD1!");
    expect(rates?.gold?.price).toBe(129002);
    expect(rates?.gold?.change).toBe(-811);
    expect(rates?.gold?.changePct).toBeCloseTo(-0.6247, 4);

    expect(rates?.silver?.symbol).toBe("MCX:SILVER1!");
    expect(rates?.silver?.price).toBe(160137);
    expect(rates?.silver?.change).toBe(-2987);
    expect(rates?.silver?.changePct).toBeCloseTo(-1.8311, 4);
  });

  it("falls back to Gold Mini / Silver Mini when primary continuous contract is absent", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        totalCount: 2,
        data: [
          { s: "MCX:GOLDM1!", d: ["GOLDM1!", 127985, -0.57, null, "Gold Mini Futures"] },
          { s: "MCX:SILVERM1!", d: ["SILVERM1!", 161396, -1.85, null, "Silver Mini Futures"] },
        ],
      }),
    } as any);

    const rates = await fetchMcxBullionRates();
    expect(rates?.gold?.symbol).toBe("MCX:GOLDM1!");
    expect(rates?.gold?.price).toBe(127985);
    expect(rates?.gold?.change).toBeCloseTo((127985 * -0.57) / 100, 1);

    expect(rates?.silver?.symbol).toBe("MCX:SILVERM1!");
    expect(rates?.silver?.price).toBe(161396);
  });
});
