import { describe, it, expect, vi, beforeEach } from "vitest";
import { fetchGrowwMetalRates, getGrowwGoldRatePerGram } from "./growwMetalRates";

describe("Groww Metal Rates Provider", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("parses official IBJA metal rates correctly", async () => {
    const mockApiResponse = {
      latest: {
        gold: {
          EIGHTEEN: { purity: "750", perGram: 9491, per10Gram: 94910 },
          TWENTY_TWO: { purity: "916", perGram: 11600, per10Gram: 116000 },
          TWENTY_FOUR: { purity: "999", perGram: 12656, per10Gram: 126560 },
        },
        silver: {
          SILVER_999: { perKg: 175000, purity: "999", perGram: 175, per10Gram: 1750 },
        },
        source: "IBJA",
        rateDate: "23/11/2026",
        rateTime: "6PM",
      },
      previous: {
        gold: {
          TWENTY_FOUR: { purity: "999", perGram: 12508, per10Gram: 125080 },
        },
        silver: {
          SILVER_999: { perKg: 175000, purity: "999", perGram: 175, per10Gram: 1750 },
        },
      },
    };

    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => mockApiResponse,
    } as any);

    const rates = await fetchGrowwMetalRates();
    expect(rates).toBeDefined();
    expect(rates?.gold.perGram24k).toBe(12656);
    expect(rates?.gold.per10Gram24k).toBe(126560);
    expect(rates?.gold.change10g).toBe(1480);
    expect(rates?.gold.changePct).toBeCloseTo(1.18, 1);
    expect(rates?.silver.perKg).toBe(175000);
    expect(rates?.silver.perGram).toBe(175);
    expect(rates?.silver.source).toBe("IBJA");

    const goldLive = await getGrowwGoldRatePerGram();
    expect(goldLive).toBeDefined();
    expect(goldLive?.price).toBe(12656);
    expect(goldLive?.change).toBe(148);
    expect(goldLive?.changePct).toBeCloseTo(1.18, 1);
  });
});
