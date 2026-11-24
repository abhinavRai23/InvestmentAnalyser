import { NextResponse } from "next/server";
import YahooFinance from "yahoo-finance2";
import { getIndianMarketStatus } from "@/lib/marketHours";
import { fetchGrowwMetalRates } from "@/lib/providers/growwMetalRates";

export const dynamic = "force-dynamic";

interface TickerResult {
  key: string;
  name: string;
  symbol: string;
  unit: string;
  price: number;
  change: number;
  changePct: number;
}

const yahoo = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

// Fallback ETF multipliers if Groww direct metal rates API is unreachable
const GOLDBEES_TO_INR_PER_10G = 1230.0;
const SILVERBEES_TO_INR_PER_KG = 1085.0;

export async function GET() {
  try {
    const symbols = [
      { key: "nse", name: "Nifty 50", symbol: "^NSEI", unit: "Pts" },
      { key: "bse", name: "Sensex", symbol: "^BSESN", unit: "Pts" },
      { key: "gold", name: "Gold (10g)", symbol: "GOLDBEES.NS", unit: "₹/10g", priceMultiplier: GOLDBEES_TO_INR_PER_10G },
      { key: "silver", name: "Silver (1kg)", symbol: "SILVERBEES.NS", unit: "₹/1kg", priceMultiplier: SILVERBEES_TO_INR_PER_KG },
      { key: "usdinr", name: "USD / INR", symbol: "USDINR=X", unit: "₹/$" },
    ];

    const [metalRates, yahooResults] = await Promise.all([
      fetchGrowwMetalRates().catch(() => null),
      Promise.all(
        symbols.map(async (s) => {
          try {
            let rawPrice: number | undefined;
            let rawPrev: number | undefined;

            // Attempt 1: yahoo-finance2 SDK
            try {
              const q: any = await yahoo.quote(s.symbol);
              if (Number.isFinite(q?.regularMarketPrice) && q.regularMarketPrice > 0) {
                rawPrice = q.regularMarketPrice;
                rawPrev = Number.isFinite(q.regularMarketPreviousClose)
                  ? q.regularMarketPreviousClose
                  : undefined;
              }
            } catch (sdkErr) {
              console.warn(
                `SDK quote failed for ${s.symbol}, trying direct fetch`,
                sdkErr,
              );
            }

            // Attempt 2: Direct HTTP fetch fallback
            if (rawPrice === undefined) {
              const res = await fetch(
                `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s.symbol)}?interval=1d`,
                {
                  headers: {
                    "User-Agent":
                      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
                  },
                  cache: "no-store",
                },
              );
              if (res.ok) {
                const data = await res.json();
                const meta = data?.chart?.result?.[0]?.meta;
                if (meta && Number.isFinite(meta.regularMarketPrice) && meta.regularMarketPrice > 0) {
                  rawPrice = meta.regularMarketPrice;
                  rawPrev = Number.isFinite(meta.chartPreviousClose)
                    ? meta.chartPreviousClose
                    : undefined;
                }
              }
            }

            if (rawPrice === undefined) {
              console.warn(`No price available for ${s.name}`);
              return null;
            }

            const priceMultiplier = ("priceMultiplier" in s && typeof (s as any).priceMultiplier === "number") ? (s as any).priceMultiplier : 1;
            const finalPrice = rawPrice * priceMultiplier;
            const changePct =
              rawPrev !== undefined && rawPrev > 0
                ? ((rawPrice - rawPrev) / rawPrev) * 100
                : 0;

            return {
              key: s.key,
              name: s.name,
              symbol: s.symbol,
              unit: s.unit,
              price: finalPrice,
              change: finalPrice * (changePct / 100),
              changePct,
            } as TickerResult;
          } catch (e) {
            console.warn(`Failed ticker for ${s.name}`, e);
            return null;
          }
        }),
      ),
    ]);

    // Build ticker list: prefer official Groww IBJA direct bullion rates for Gold & Silver
    const results: (TickerResult | null)[] = symbols.map((s) => {
      if (s.key === "gold" && metalRates?.gold?.per10Gram24k && metalRates.gold.per10Gram24k > 0) {
        return {
          key: "gold",
          name: "Gold (10g)",
          symbol: "IBJA 24K",
          unit: "₹/10g",
          price: metalRates.gold.per10Gram24k,
          change: metalRates.gold.change10g,
          changePct: metalRates.gold.changePct,
        };
      }

      if (s.key === "silver" && metalRates?.silver?.perKg && metalRates.silver.perKg > 0) {
        return {
          key: "silver",
          name: "Silver (1kg)",
          symbol: "IBJA 999",
          unit: "₹/1kg",
          price: metalRates.silver.perKg,
          change: metalRates.silver.changeKg,
          changePct: metalRates.silver.changePct,
        };
      }

      const yahooItem = yahooResults.find((r) => r?.key === s.key);
      return yahooItem || null;
    });

    const filtered = results.filter(Boolean);
    const marketStatus = getIndianMarketStatus();
    return NextResponse.json({
      tickerData: filtered,
      isMarketOpen: marketStatus.isOpen,
      marketStatus: marketStatus.reason,
      istTime: marketStatus.istTimeString,
      bullionSource: metalRates?.gold?.source || "IBJA (Groww)",
    });
  } catch (error: any) {
    return NextResponse.json(
      { error: error.message || "Failed" },
      { status: 500 },
    );
  }
}
