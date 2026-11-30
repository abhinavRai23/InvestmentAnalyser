"use client";

import { useState, useEffect, useCallback } from "react";
import { staticDisplayName } from "@/lib/etfNames";

// Singleton cache shared across all components on a page
let _sharedCache: Record<string, any> = {};
let _listeners: Array<(cache: Record<string, any>) => void> = [];
let _loaded = false;

function notifyListeners() {
  _listeners.forEach((fn) => fn({ ..._sharedCache }));
}

/**
 * Retrieves entry from Groww cache by ISIN, exact name, or normalized scheme name fallback.
 */
export function getGrowwCacheEntry(
  holding: { name: string; isin?: string },
  cache: Record<string, any>,
): any {
  if (!cache) return undefined;
  if (holding.isin && cache[holding.isin]) return cache[holding.isin];
  if (cache[holding.name]) return cache[holding.name];

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const holdingNorm = norm(holding.name);
  if (!holdingNorm) return undefined;

  for (const k of Object.keys(cache)) {
    if (norm(k) === holdingNorm) return cache[k];
  }

  return undefined;
}

/**
 * Resolves the best display name for a holding.
 * Priority: Groww cache (by ISIN) > Groww cache (by name) > static ETF map > raw name
 */
export function resolveDisplayName(
  holding: { name: string; isin?: string },
  cache: Record<string, any>,
): string {
  const entry = getGrowwCacheEntry(holding, cache);
  if (entry) return entry.scheme_name || entry.fund_name || holding.name;
  return staticDisplayName(holding.name) || holding.name;
}

export const SGB_GROWW_MAP: Record<string, string> = {
  // ISIN mappings
  "IN0020230093": "sgbsep31ii",
  "IN0020230069": "sgbjun31i",
  "IN0020210178": "sgbnv29vii",
  "IN0020230168": "sgbde31iii",
  "IN0020230184": "sgbfeb32iv",
  // Statement Name mappings
  "2.50%GOLDBONDS2031SR-II": "sgbsep31ii",
  "2.50%GOLDBONDS2031SR-I": "sgbjun31i",
  "2.5%GOLDBONDS2029SR-VII": "sgbnv29vii",
  "2.50%GOLDBONDS2031SR-III": "sgbde31iii",
  "2.50%GOLDBONDS2032SR-IV": "sgbfeb32iv",
};

/**
 * Resolves external page URL on Groww for a given holding.
 * Uses search_id from Groww cache if available, or falls back to exact security URL / search.
 */
export function getGrowwUrl(
  holding: { name: string; isin?: string; assetType?: string },
  cache: Record<string, any>,
): string {
  const upper = holding.name.toUpperCase();
  const isSgb =
    holding.assetType === "sgb" ||
    upper.includes("GOLDBOND") ||
    upper.includes("SGB");

  if (isSgb) {
    const sgbSlug =
      (holding.isin && SGB_GROWW_MAP[holding.isin]) ||
      SGB_GROWW_MAP[holding.name] ||
      SGB_GROWW_MAP[upper];
    if (sgbSlug) {
      return `https://groww.in/stocks/${sgbSlug}`;
    }
  }

  const entry = getGrowwCacheEntry(holding, cache);
  const searchId =
    entry?.search_id || entry?.header?.searchId || entry?.searchId;
  const isStockOrEtf =
    holding.assetType === "stock" ||
    holding.assetType === "etf" ||
    holding.assetType === "gold" ||
    holding.assetType === "silver" ||
    entry?.category === "ETF";

  if (searchId) {
    if (isStockOrEtf || isSgb) {
      return `https://groww.in/stocks/${searchId}`;
    } else {
      return `https://groww.in/mutual-funds/${searchId}`;
    }
  }

  const cleaned = holding.name
    .replace(/^[A-Z0-9]+-\s+/i, "")
    .replace(/\b(Direct|Regular|Plan|Growth|Option|DirectGrowth)\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();

  return `https://groww.in/search?q=${encodeURIComponent(cleaned || holding.name)}`;
}

/**
 * Shared hook — loads the Groww cache once and broadcasts updates to all subscribers.
 * Returns [cache, syncFn, isSyncing].
 */
export function useGrowwCache() {
  const [cache, setCache] = useState<Record<string, any>>(_sharedCache);
  const [isSyncing, setIsSyncing] = useState(false);

  useEffect(() => {
    const listener = (updated: Record<string, any>) => setCache(updated);
    _listeners.push(listener);

    // Only fetch once
    if (!_loaded) {
      _loaded = true;
      fetch("/api/groww/sync")
        .then((res) => res.json())
        .then((data) => {
          const incoming = data?.cache || data || {};
          if (!incoming.error) {
            _sharedCache = incoming;
            notifyListeners();
          }
        })
        .catch(console.error);
    } else {
      setCache({ ..._sharedCache });
    }

    return () => {
      _listeners = _listeners.filter((l) => l !== listener);
    };
  }, []);

  const sync = useCallback(
    async (holdings: { name: string; isin?: string; assetType?: string }[]) => {
      setIsSyncing(true);
      try {
        const unique = Array.from(
          new Map(holdings.map((h) => [h.isin || h.name, h])).values(),
        );
        const res = await fetch("/api/groww/sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ holdings: unique }),
        });
        const data = await res.json();
        if (data.cache) {
          _sharedCache = data.cache;
          notifyListeners();
        }
        if (data.debugSummary) {
          console.log("[GROWW SYNC]", data.debugSummary);
        }
        return data;
      } catch (e) {
        console.error(e);
      } finally {
        setIsSyncing(false);
      }
    },
    [],
  );

  return { cache, sync, isSyncing };
}
