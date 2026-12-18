export interface McxBullionQuote {
  symbol: string;
  name: string;
  price: number;
  change: number;
  changePct: number;
  source: string;
}

export interface McxBullionRates {
  gold: McxBullionQuote | null;
  silver: McxBullionQuote | null;
  fetchedAt: string;
}

let cachedMcxRates: McxBullionRates | null = null;
let lastMcxFetchTime = 0;
const MCX_CACHE_TTL_MS = 60 * 1000;

export function clearMcxBullionCache() {
  cachedMcxRates = null;
  lastMcxFetchTime = 0;
}

function parseTradingViewRow(row: { s?: string; d?: unknown[] }): McxBullionQuote | null {
  if (!row || !Array.isArray(row.d) || row.d.length < 3) return null;
  const symbol = typeof row.s === "string" ? row.s : "";
  const price = typeof row.d[1] === "number" && Number.isFinite(row.d[1]) ? row.d[1] : 0;
  if (price <= 0) return null;

  const changePct = typeof row.d[2] === "number" && Number.isFinite(row.d[2]) ? row.d[2] : 0;
  const rawChangeAbs = row.d[3];
  const change =
    typeof rawChangeAbs === "number" && Number.isFinite(rawChangeAbs)
      ? rawChangeAbs
      : Number(((price * changePct) / 100).toFixed(2));
  const desc = typeof row.d[4] === "string" && row.d[4] ? row.d[4] : symbol;

  return {
    symbol,
    name: desc,
    price,
    change,
    changePct,
    source: "MCX Futures",
  };
}

/**
 * Fetches domestic wholesale bullion quotes using MCX continuous near-month futures
 * (`MCX:GOLD1!` in ₹/10g and `MCX:SILVER1!` in ₹/1kg), falling back to Gold/Silver Mini (`MCX:GOLDM1!`, `MCX:SILVERM1!`).
 */
export async function fetchMcxBullionRates(): Promise<McxBullionRates | null> {
  const now = Date.now();
  if (cachedMcxRates && now - lastMcxFetchTime < MCX_CACHE_TTL_MS) {
    return cachedMcxRates;
  }

  try {
    const res = await fetch("https://scanner.tradingview.com/futures/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
      body: JSON.stringify({
        symbols: {
          tickers: ["MCX:GOLD1!", "MCX:GOLDM1!", "MCX:SILVER1!", "MCX:SILVERM1!"],
        },
        columns: ["name", "close", "change", "change_abs", "description"],
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(6000),
    });

    if (!res.ok) {
      console.warn(`MCX bullion feed returned HTTP ${res.status}`);
      return cachedMcxRates;
    }

    const json = await res.json();
    const rows: Array<{ s?: string; d?: unknown[] }> = Array.isArray(json?.data) ? json.data : [];

    const byTicker = new Map<string, McxBullionQuote>();
    for (const row of rows) {
      const parsed = parseTradingViewRow(row);
      if (parsed && parsed.symbol) {
        byTicker.set(parsed.symbol, parsed);
      }
    }

    const gold = byTicker.get("MCX:GOLD1!") || byTicker.get("MCX:GOLDM1!") || null;
    const silver = byTicker.get("MCX:SILVER1!") || byTicker.get("MCX:SILVERM1!") || null;

    if (!gold && !silver) {
      return cachedMcxRates;
    }

    const rates: McxBullionRates = {
      gold,
      silver,
      fetchedAt: new Date().toISOString(),
    };

    cachedMcxRates = rates;
    lastMcxFetchTime = now;
    return rates;
  } catch (err) {
    console.warn("Failed to fetch MCX continuous futures quotes", err);
    return cachedMcxRates;
  }
}
