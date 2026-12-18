import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { logSync } from '@/lib/syncLogger';
import { fetchMfapiNav } from '@/lib/providers/mfapi';
import {
  fetchYahooStockPrice,
  fetchYahooStockPricesBatch,
  resolveYahooTicker,
} from '@/lib/providers/yahooFinance';
import { fetchSgbLivePrice } from '@/lib/providers/sgb';
import { LiveData } from '@/lib/providers/types';

function normalizeSchemeKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function findGrowwMfEntry(
  asset: { name: string; isin?: string },
  growwCache: Record<string, any>
): any {
  const isValidMfEntry = (e: any) =>
    e &&
    typeof e.nav === 'number' &&
    e.nav > 0 &&
    e.category !== 'ETF' &&
    e.category !== 'Stock' &&
    e.category !== 'SGB';

  if (asset.isin && isValidMfEntry(growwCache[asset.isin])) {
    return growwCache[asset.isin];
  }
  if (isValidMfEntry(growwCache[asset.name])) {
    return growwCache[asset.name];
  }

  const targetNorm = normalizeSchemeKey(asset.name);
  if (!targetNorm) return undefined;

  for (const val of Object.values(growwCache)) {
    if (!isValidMfEntry(val)) continue;
    const candidates = [val.scheme_name, val.fund_name].filter(Boolean);
    for (const c of candidates) {
      if (normalizeSchemeKey(String(c)) === targetNorm) {
        return val;
      }
    }
  }

  return undefined;
}

export async function POST(req: Request) {
  try {
    const { assets } = await req.json();

    // Read Groww cache from SQLite (single source of truth)
    const growwCache: Record<string, any> = {};
    try {
      const db = getDb();
      const rows = db.prepare('SELECT key, data_json FROM groww_cache').all() as { key: string; data_json: string }[];
      for (const r of rows) {
        try {
          growwCache[r.key] = JSON.parse(r.data_json);
        } catch {
          // ignore corrupted row
        }
      }
    } catch (dbErr) {
      console.warn('Could not read groww_cache from SQLite in /api/enrich', dbErr);
    }

    // 1. Separate assets into categories
    const stockEtfAssets: { id: string; name: string; type: string; isin?: string; symbol?: string }[] = [];

    for (const asset of assets) {
      const upperName = asset.name.toUpperCase();
      if (asset.type === 'sgb' || upperName.includes('GOLDBOND') || upperName.includes('SGB')) {
        // Handled per asset below
      } else if (asset.type === 'mutual_fund') {
        // Handled per asset below
      } else if (['stock', 'etf', 'gold', 'silver'].includes(asset.type)) {
        const symbol = resolveYahooTicker(asset.name, asset.isin);
        stockEtfAssets.push({ ...asset, symbol: symbol || undefined });
      }
    }

    // 2. Batch fetch stock and ETF symbols via Yahoo Finance
    const symbolsToBatch = stockEtfAssets
      .map((a) => a.symbol)
      .filter((s): s is string => typeof s === 'string' && s.length > 0);
    const batchQuoteMap = await fetchYahooStockPricesBatch(symbolsToBatch);

    // Deduplicate MFAPI lookups across multiple family members holding the same fund
    const mfapiInFlight = new Map<string, Promise<LiveData | null>>();
    const fetchMfapiCached = (name: string): Promise<LiveData | null> => {
      const key = normalizeSchemeKey(name) || name.toLowerCase();
      const existing = mfapiInFlight.get(key);
      if (existing) return existing;
      const p = fetchMfapiNav(name);
      mfapiInFlight.set(key, p);
      return p;
    };

    // 3. Resolve enriched data for each asset
    const loggedWarnings = new Set<string>();
    const results = await Promise.all(
      assets.map(async (asset: { id: string; name: string; type: string; isin?: string }) => {
        let liveData: LiveData | null = null;
        let priceSource: 'GROWW' | 'MFAPI' | 'YAHOO' | 'SGB' =
          asset.type === 'mutual_fund' ? 'MFAPI' : 'YAHOO';
        const upperName = asset.name.toUpperCase();

        if (asset.type === 'mutual_fund') {
          const entry = findGrowwMfEntry(asset, growwCache);
          if (entry && typeof entry.nav === 'number' && entry.nav > 0) {
            priceSource = 'GROWW';
            let changePct = entry.return_stats?.[0]?.return1d ?? entry.simple_return?.return1d;
            const return1y = entry.return_stats?.[0]?.return1y ?? entry.simple_return?.return1y;
            let change =
              typeof changePct === 'number' ? Number(((entry.nav * changePct) / 100).toFixed(4)) : undefined;

            // If Groww cache has NAV but lacks 1D return, backfill 1D change from MFAPI when NAVs align
            if (typeof changePct !== 'number') {
              const mfapiData = await fetchMfapiCached(asset.name);
              if (mfapiData && typeof mfapiData.changePct === 'number' && mfapiData.price > 0) {
                const ratio = mfapiData.price / entry.nav;
                if (ratio >= 0.75 && ratio <= 1.25) {
                  changePct = mfapiData.changePct;
                  change = Number(((entry.nav * changePct) / 100).toFixed(4));
                }
              }
            }

            liveData = {
              price: entry.nav,
              date: entry.nav_date || new Date().toISOString(),
              change,
              changePct: typeof changePct === 'number' ? changePct : undefined,
              return1y: typeof return1y === 'number' ? return1y : undefined,
            };
          } else {
            priceSource = 'MFAPI';
            liveData = await fetchMfapiCached(asset.name);
          }
        } else if (asset.type === 'sgb' || upperName.includes('GOLDBOND') || upperName.includes('SGB')) {
          priceSource = 'SGB';
          liveData = await fetchSgbLivePrice(asset.isin, asset.name);
        } else if (['stock', 'etf', 'gold', 'silver'].includes(asset.type)) {
          priceSource = 'YAHOO';
          const symbol = resolveYahooTicker(asset.name, asset.isin);
          if (symbol && batchQuoteMap.has(symbol.toUpperCase())) {
            liveData = batchQuoteMap.get(symbol.toUpperCase()) || null;
          } else {
            // Fallback to single fetch
            liveData = await fetchYahooStockPrice(asset.name, asset.isin);
          }
        }

        const warnKey = `${asset.type}:${asset.isin || asset.name.toUpperCase()}`;
        if (!liveData) {
          if (!loggedWarnings.has(`MISSING:${warnKey}`)) {
            loggedWarnings.add(`MISSING:${warnKey}`);
            logSync({
              level: 'WARN',
              source: priceSource,
              assetName: asset.name,
              assetType: asset.type,
              isin: asset.isin,
              message: `Could not fetch live price or NAV for security "${asset.name}".`,
            });
          }
        } else if (liveData.changePct === undefined && asset.type !== 'sgb') {
          if (!loggedWarnings.has(`NO1D:${warnKey}`)) {
            loggedWarnings.add(`NO1D:${warnKey}`);
            logSync({
              level: 'WARN',
              source: priceSource,
              assetName: asset.name,
              assetType: asset.type,
              isin: asset.isin,
              message: `Price available (₹${liveData.price}), but 1-Day change was unavailable from feed.`,
            });
          }
        }

        return {
          id: asset.id,
          isin: asset.isin,
          name: asset.name,
          liveData,
        };
      })
    );

    // Convert to a dictionary indexed by id, isin, and name so aggregated holdings can look it up
    const enrichedData: Record<string, LiveData> = {};
    for (const curr of results) {
      if (curr.liveData) {
        enrichedData[curr.id] = curr.liveData;
        if (curr.isin) {
          enrichedData[curr.isin] = curr.liveData;
        }
        enrichedData[curr.name] = curr.liveData;
      }
    }

    return NextResponse.json({ enrichedData });
  } catch (error: any) {
    console.error("Enrichment API Error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
