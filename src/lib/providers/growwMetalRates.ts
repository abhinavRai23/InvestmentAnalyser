import { LiveData } from "./types";

export interface GrowwMetalRates {
  gold: {
    perGram24k: number;
    per10Gram24k: number;
    perGram22k: number;
    per10Gram22k: number;
    perGram18k: number;
    per10Gram18k: number;
    change10g: number;
    changePct: number;
    previousPrice10g: number;
    rateDate: string;
    rateTime: string;
    source: string;
  };
  silver: {
    perGram: number;
    per10Gram: number;
    perKg: number;
    changeKg: number;
    changePct: number;
    previousPriceKg: number;
    rateDate: string;
    rateTime: string;
    source: string;
  };
  fetchedAt: string;
}

export interface MetalGraphPoint {
  date: string;
  price: number;
}

let cachedRates: GrowwMetalRates | null = null;
let lastFetchTime = 0;
const CACHE_TTL_MS = 60 * 1000; // 60 seconds TTL

/**
 * Fetches official Indian retail metal rates (IBJA) directly from Groww CMS API.
 * Endpoint: https://cmsapi.groww.in/api/v1/metal-rates/country?metal=gold
 */
export async function fetchGrowwMetalRates(): Promise<GrowwMetalRates | null> {
  const now = Date.now();
  if (cachedRates && now - lastFetchTime < CACHE_TTL_MS) {
    return cachedRates;
  }

  try {
    const res = await fetch("https://cmsapi.groww.in/api/v1/metal-rates/country?metal=gold", {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*",
      },
      // 60-second revalidation
      next: { revalidate: 60 },
    });

    if (!res.ok) {
      console.warn(`Groww metal-rates API returned status ${res.status}`);
      return cachedRates;
    }

    const data = await res.json();
    const latest = data?.latest;
    const previous = data?.previous;

    const gold24k = latest?.gold?.TWENTY_FOUR;
    const prevGold24k = previous?.gold?.TWENTY_FOUR;
    const gold22k = latest?.gold?.TWENTY_TWO;
    const prevGold22k = previous?.gold?.TWENTY_TWO;
    const gold18k = latest?.gold?.EIGHTEEN;
    const prevGold18k = previous?.gold?.EIGHTEEN;

    const silver = latest?.silver?.SILVER_999;
    const prevSilver = previous?.silver?.SILVER_999;

    const perGram24k = Number(gold24k?.perGram) || 0;
    const per10Gram24k = Number(gold24k?.per10Gram) || perGram24k * 10;
    const prev10g = Number(prevGold24k?.per10Gram) || (Number(prevGold24k?.perGram) * 10) || per10Gram24k;
    const change10g = per10Gram24k - prev10g;
    const goldChangePct = prev10g > 0 ? (change10g / prev10g) * 100 : 0;

    const perKg = Number(silver?.perKg) || 0;
    const prevKg = Number(prevSilver?.perKg) || perKg;
    const changeKg = perKg - prevKg;
    const silverChangePct = prevKg > 0 ? (changeKg / prevKg) * 100 : 0;

    const rates: GrowwMetalRates = {
      gold: {
        perGram24k,
        per10Gram24k,
        perGram22k: Number(gold22k?.perGram) || 0,
        per10Gram22k: Number(gold22k?.per10Gram) || 0,
        perGram18k: Number(gold18k?.perGram) || 0,
        per10Gram18k: Number(gold18k?.per10Gram) || 0,
        change10g,
        changePct: Number(goldChangePct.toFixed(2)),
        previousPrice10g: prev10g,
        rateDate: latest?.rateDate || "",
        rateTime: latest?.rateTime || "",
        source: latest?.source || "IBJA",
      },
      silver: {
        perGram: Number(silver?.perGram) || 0,
        per10Gram: Number(silver?.per10Gram) || 0,
        perKg,
        changeKg,
        changePct: Number(silverChangePct.toFixed(2)),
        previousPriceKg: prevKg,
        rateDate: latest?.rateDate || "",
        rateTime: latest?.rateTime || "",
        source: latest?.source || "IBJA",
      },
      fetchedAt: new Date().toISOString(),
    };

    cachedRates = rates;
    lastFetchTime = now;
    return rates;
  } catch (err) {
    console.warn("Failed to fetch Groww metal rates", err);
    return cachedRates;
  }
}

/**
 * Returns the official 24K gold spot rate per gram (used as benchmark for Sovereign Gold Bonds).
 */
export async function getGrowwGoldRatePerGram(): Promise<LiveData | null> {
  const rates = await fetchGrowwMetalRates();
  if (!rates || rates.gold.perGram24k <= 0) return null;

  const price = rates.gold.perGram24k;
  const change1g = Number((rates.gold.change10g / 10).toFixed(2));

  return {
    price,
    date: rates.fetchedAt,
    change: change1g,
    changePct: rates.gold.changePct,
  };
}

/**
 * Fetches historical graph data for gold or silver across a time range.
 * Supported ranges: 'D1' | 'W1' | 'M1' | 'Y1' | 'ALL'
 */
export async function fetchGrowwMetalGraph(
  metal: "gold" | "silver",
  range: "D1" | "W1" | "M1" | "Y1" | "ALL" = "W1"
): Promise<MetalGraphPoint[]> {
  try {
    const url = `https://cmsapi.groww.in/api/v1/metal-rates/country/graph?metal=${metal}&range=${range}`;
    const res = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        "Accept": "application/json, text/plain, */*",
      },
      next: { revalidate: 300 }, // 5-minute cache
    });

    if (!res.ok) return [];
    const data = await res.json();
    if (Array.isArray(data?.data)) {
      return data.data;
    }
    return [];
  } catch (err) {
    console.warn(`Failed to fetch Groww ${metal} graph for range ${range}`, err);
    return [];
  }
}
