import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { logSync } from '@/lib/syncLogger';
import { fetchSgbLivePrice } from '@/lib/providers/sgb';

export const KNOWN_MF_SEARCH_ID_MAP: Record<string, string> = {
  "Nippon India Short Term Fund Direct Growth": "nippon-india-short-term-fund-direct-growth",
  "Aditya Birla Sun Life Short Term Direct Fund Direct Growth": "aditya-birla-sun-life-short-term-direct-fund-direct-growth",
  "JM Large Cap Fund Direct Plan Growth": "jm-equity-direct-growth",
  "Nippon India Index Fund BSE Sensex Plan Direct Growth": "nippon-india-index-fund-bse-sensex-plan-direct-growth",
  "Kotak Gold Fund Direct Growth": "kotak-gold-fund-direct-growth",
  "Axis Gold Direct Plan Growth": "axis-gold-fund-direct-growth",
  "HDFC Gold ETF Fund of Fund Direct Plan Growth": "hdfc-gold-etf-fund-of-fund-direct-plan-growth",
  "SBI Gold Direct Plan Growth": "sbi-gold-fund-direct-growth",
};

const MODIFIER_WORDS = ['ultra', 'mid', 'small', 'next', 'overnight', 'liquid', 'arbitrage', 'hybrid', 'dynamic', 'world', 'global', 'international'];

function normalizeSchemeKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Groww mutual-fund / ETF scheme search + details fetch.
 *  Only call this for mutual_fund and ETF asset types — NOT for raw stocks or SGBs. */
async function fetchGrowwDetails(
  holdingName: string,
  isin?: string,
  assetType?: string,
  cachedSearchId?: string
): Promise<{ data: any; debugInfo: any } | null> {
  const debug: any = {
    holdingName,
    isin,
    assetType,
    searchAttempts: [],
    searchIdFound: null,
    detailsUrl: null,
    detailsStatus: null,
    normalizedFields: null,
  };

  const nameLower = holdingName.toLowerCase();
  const isEtf =
    assetType === 'etf' ||
    (assetType !== 'mutual_fund' &&
      nameLower.includes('etf') &&
      !nameLower.includes('fund of fund') &&
      !nameLower.includes('fof'));
  const isMfScheme =
    assetType === 'mutual_fund' ||
    (!isEtf &&
      (nameLower.includes('direct') ||
        nameLower.includes('growth') ||
        nameLower.includes('plan') ||
        nameLower.includes('fund')));

  try {
    let candidateList: any[] = [];

    // Direct search ID override for known ambiguous schemes or Groww search gaps
    if (KNOWN_MF_SEARCH_ID_MAP[holdingName]) {
      candidateList.push({
        search_id: KNOWN_MF_SEARCH_ID_MAP[holdingName],
        entity_type: isEtf ? 'ETF' : 'Scheme',
        title: holdingName,
      });
      debug.searchAttempts.push({ attempt: 0, type: 'KnownOverride', searchId: KNOWN_MF_SEARCH_ID_MAP[holdingName] });
    } else if (cachedSearchId) {
      candidateList.push({
        search_id: cachedSearchId,
        entity_type: isEtf ? 'ETF' : 'Scheme',
        title: holdingName,
      });
      debug.searchAttempts.push({ attempt: 0, type: 'CachedSearchId', searchId: cachedSearchId });
    }

    const scoreCandidate = (candidate: any) => {
      const targetText = nameLower;
      const candText = `${candidate.title || ''} ${candidate.search_id || ''}`.toLowerCase();
      let score = 0;

      if (candidate.title && candidate.title.toLowerCase() === targetText) {
        score += 100;
      }

      // Modifier words penalty/bonus (prevents "Short Term" from matching "Ultra Short Term")
      for (const mod of MODIFIER_WORDS) {
        const inCand = candText.includes(mod);
        const inTarget = targetText.includes(mod);
        if (inCand && !inTarget) {
          score -= 50; // Candidate has a modifier not present in target scheme name
        } else if (inCand && inTarget) {
          score += 20; // Both share the specific modifier
        }
      }

      // Word overlap bonus
      const targetWords = targetText.split(/\s+/).filter(w => !['fund', 'direct', 'growth', 'plan'].includes(w) && w.length > 2);
      for (const w of targetWords) {
        if (candText.includes(w)) score += 5;
      }

      if (isMfScheme && candidate.entity_type === 'Scheme') score += 10;
      if (isEtf && candidate.entity_type === 'ETF') score += 10;

      return score;
    };

    const getCandidates = (results: any[]) => {
      if (!results || results.length === 0) return [];

      const filtered = results.filter((item: any) => {
        if (isEtf) return item.entity_type === 'ETF';
        if (isMfScheme) return item.entity_type === 'Scheme';
        return item.entity_type === 'Scheme' || item.entity_type === 'ETF';
      });

      // Strictly respect asset class boundary: never match an ETF or Stock when looking up an MF Scheme
      if ((isEtf || isMfScheme) && filtered.length === 0) {
        return [];
      }

      const pool = filtered.length > 0 ? filtered : results;
      return [...pool].sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
    };

    const fetchJson = async (url: string) => {
      const res = await fetch(url, {
        headers: { 'Accept': 'application/json, text/plain, */*', 'User-Agent': 'Mozilla/5.0' },
        redirect: 'follow',
        signal: AbortSignal.timeout(8000),
      });
      return res;
    };

    // ATTEMPT 1: Search by ISIN
    if (isin && candidateList.length === 0) {
      const isinUrl = `https://groww.in/v1/api/search/v3/query/global/st_p_query?page=0&query=${encodeURIComponent(isin)}&size=5&web=true`;
      debug.searchAttempts.push({ attempt: 1, type: 'ISIN', query: isin, url: isinUrl });

      const searchRes = await fetchJson(isinUrl);
      const searchData = searchRes.ok ? await searchRes.json() : null;
      candidateList = getCandidates(searchData?.data?.content || []);
    }

    // ATTEMPT 2: Search by full holding name
    if (candidateList.length === 0) {
      const nameUrl = `https://groww.in/v1/api/search/v3/query/global/st_p_query?page=0&query=${encodeURIComponent(holdingName)}&size=5&web=true`;
      debug.searchAttempts.push({ attempt: 2, type: 'Name', query: holdingName, url: nameUrl });

      const searchRes = await fetchJson(nameUrl);
      const searchData = searchRes.ok ? await searchRes.json() : null;
      candidateList = getCandidates(searchData?.data?.content || []);
    }

    // ATTEMPT 3: Cleaned name (strip plan/growth suffixes)
    if (candidateList.length === 0) {
      const cleanedName = holdingName
        .replace(/^[A-Z0-9]+-\s+/i, '')
        .replace(/\b(Direct|Regular|Plan|Growth|Option|DirectGrowth|Fund of Fund|Fund of Funds|FoF)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

      if (cleanedName && cleanedName !== holdingName) {
        const cleanUrl = `https://groww.in/v1/api/search/v3/query/global/st_p_query?page=0&query=${encodeURIComponent(cleanedName)}&size=5&web=true`;
        debug.searchAttempts.push({ attempt: 3, type: 'CleanedName', query: cleanedName, url: cleanUrl });

        const searchRes = await fetchJson(cleanUrl);
        const searchData = searchRes.ok ? await searchRes.json() : null;
        candidateList = getCandidates(searchData?.data?.content || []);
      }
    }

    // ATTEMPT 4: Direct Groww scheme slug probe for MFs omitted by global search (e.g. Gold FoFs)
    if (candidateList.length === 0 && isMfScheme && !isEtf) {
      const toSlug = (s: string) =>
        s
          .toLowerCase()
          .replace(/&/g, 'and')
          .replace(/\bdirectgrowth\b/g, 'direct growth')
          .replace(/[^a-z0-9\s-]/g, '')
          .trim()
          .replace(/\s+/g, '-');

      const baseSlug = toSlug(holdingName);
      const noPlanSlug = toSlug(holdingName.replace(/\bplan\b/gi, ''));
      const fundInsertedSlug = !nameLower.includes('fund')
        ? toSlug(holdingName.replace(/\bdirect\b/gi, 'Fund Direct').replace(/\bplan\b/gi, ''))
        : '';

      const slugCandidates = Array.from(new Set([baseSlug, noPlanSlug, fundInsertedSlug].filter(Boolean)));
      debug.searchAttempts.push({ attempt: 4, type: 'SlugProbe', slugs: slugCandidates });

      for (const slug of slugCandidates) {
        candidateList.push({
          search_id: slug,
          entity_type: 'Scheme',
          title: holdingName,
        });
      }
    }

    if (candidateList.length === 0) {
      debug.outcome = 'NO_SCHEME_FOUND';
      return { data: null, debugInfo: debug };
    }

    // Loop through candidates until details API returns OK 200
    for (const candidate of candidateList) {
      debug.searchIdFound = candidate.search_id;
      debug.schemeEntityType = candidate.entity_type;

      let detailsUrl = '';
      if (candidate.entity_type === 'ETF') {
        detailsUrl = `https://groww.in/v1/api/stocks_data/v1/company/search_id/${candidate.search_id}?is_etf=true`;
      } else {
        detailsUrl = `https://groww.in/v1/api/data/mf/web/v4/scheme/search/${candidate.search_id}`;
      }

      debug.detailsUrl = detailsUrl;

      const detailsRes = await fetchJson(detailsUrl);

      debug.detailsStatus = detailsRes.status;

      if (detailsRes.ok) {
        const details = await detailsRes.json();
        let normalized = details;
        if (candidate.entity_type === 'ETF') {
          const dispName = details.header?.displayName || candidate.title;
          normalized = {
            isin: details.header?.isin || candidate.isin,
            scheme_name: dispName,
            fund_name: dispName,
            category: "ETF",
            ...details
          };
        }
        debug.outcome = 'SUCCESS';
        return { data: normalized, debugInfo: debug };
      }
    }

    debug.outcome = 'DETAILS_FETCH_FAILED';
    return { data: null, debugInfo: debug };
  } catch (error) {
    console.error(`Groww fetch error for ${holdingName}:`, error);
    return null;
  }
}

/**
 * Fetch the Groww equity search_id for a stock/ETF holding (used only for Groww deep-link URLs).
 * Does NOT fetch NAV/pricing — that's Yahoo's job.
 */
async function fetchGrowwEquitySearchId(
  holdingName: string,
  isin?: string
): Promise<{ searchId: string | null; displayName: string | null; debugInfo: any }> {
  const debug: any = { holdingName, isin, searchAttempts: [], outcome: 'NOT_FOUND' };

  const headers = { 'Accept': 'application/json, text/plain, */*', 'User-Agent': 'Mozilla/5.0' };

  const trySearch = async (query: string, type: string, attempt: number) => {
    const url = `https://groww.in/v1/api/search/v3/query/global/st_p_query?page=0&query=${encodeURIComponent(query)}&size=8&web=true`;
    debug.searchAttempts.push({ attempt, type, query, url });
    try {
      const res = await fetch(url, { headers, redirect: 'follow' });
      if (!res.ok) return null;
      const json = await res.json();
      // Prefer equity 'Stock' entity, fall back to any result
      const content: any[] = json?.data?.content || [];
      return (
        content.find((c: any) => c.entity_type === 'Stock') ||
        content.find((c: any) => c.entity_type === 'ETF') ||
        content[0] ||
        null
      );
    } catch {
      return null;
    }
  };

  // 1. ISIN search
  let hit = isin ? await trySearch(isin, 'ISIN', 1) : null;

  // 2. Full name search
  if (!hit) hit = await trySearch(holdingName, 'Name', 2);

  // 3. Abbreviated name (remove "LTD", "LIMITED", "CO", punctuation)
  if (!hit) {
    const abbrev = holdingName
      .replace(/\b(LIMITED|LTD|LTD\.|CO\.|CORP|CORPORATION|PVTLTD|PVT)\b/gi, '')
      .replace(/[().]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (abbrev && abbrev !== holdingName) hit = await trySearch(abbrev, 'AbbrevName', 3);
  }

  if (hit?.search_id) {
    debug.outcome = 'SUCCESS';
    return { searchId: hit.search_id, displayName: hit.title || null, debugInfo: debug };
  }

  return { searchId: null, displayName: null, debugInfo: debug };
}

export async function POST(request: Request) {
  try {
    const body = await request.json();

    // Support { holdings: [{name, isin?, assetType?}] } and legacy { fundNames: string[] }
    let holdingsToSync: { name: string; isin?: string; assetType?: string }[] = [];

    if (body.holdings && Array.isArray(body.holdings)) {
      holdingsToSync = body.holdings;
    } else if (body.fundNames && Array.isArray(body.fundNames)) {
      holdingsToSync = body.fundNames.map((n: string) => ({ name: n, assetType: 'mutual_fund' }));
    } else {
      return NextResponse.json({ error: 'Provide holdings array [{name, isin?, assetType?}] or fundNames array' }, { status: 400 });
    }

    // Deduplicate by ISIN or name
    const seenHoldings = new Set<string>();
    const uniqueHoldings: { name: string; isin?: string; assetType?: string }[] = [];
    for (const h of holdingsToSync) {
      if (!h || !h.name) continue;
      const key = (h.isin || h.name).trim().toUpperCase();
      if (!seenHoldings.has(key)) {
        seenHoldings.add(key);
        uniqueHoldings.push(h);
      }
    }
    holdingsToSync = uniqueHoldings;

    const db = getDb();
    let updatedCount = 0;
    const debugSummary: any[] = [];

    const insertCacheStmt = db.prepare(`
      INSERT OR REPLACE INTO groww_cache 
      (key, isin, name, nav, nav_date, category, sub_category, groww_rating, expense_ratio, aum, exit_load, logo_url, data_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Build the full cache object to return to the client (read existing rows first)
    const existingRows = db.prepare('SELECT key, data_json FROM groww_cache').all() as { key: string; data_json: string }[];
    const newCache: Record<string, any> = {};
    for (const r of existingRows) {
      try { newCache[r.key] = JSON.parse(r.data_json); } catch { /* skip */ }
    }

    for (const holding of holdingsToSync) {
      const upperName = holding.name.toUpperCase();
      const isSgb =
        holding.assetType === 'sgb' ||
        upperName.includes('GOLDBOND') ||
        upperName.includes('%GOLDBONDS') ||
        upperName.startsWith('SGB');

      if (isSgb) {
        const sgbLive = await fetchSgbLivePrice(holding.isin, holding.name);
        if (sgbLive && sgbLive.price > 0) {
          const now = new Date().toISOString();
          const sgbData = {
            scheme_name: holding.name,
            fund_name: holding.name,
            nav: sgbLive.price,
            nav_date: sgbLive.date,
            category: 'SGB',
            isin: holding.isin || null,
            return_stats: [{ return1d: sgbLive.changePct }],
            simple_return: { return1d: sgbLive.changePct },
          };

          const keys = [holding.isin, holding.name].filter(Boolean) as string[];
          for (const k of keys) {
            insertCacheStmt.run(
              k, holding.isin || null, holding.name,
              sgbLive.price, sgbLive.date, 'SGB', null, null, null, null, null, null,
              JSON.stringify(sgbData), now
            );
            newCache[k] = sgbData;
          }

          updatedCount++;
          logSync({
            level: 'SUCCESS',
            source: 'SGB',
            assetName: holding.name,
            isin: holding.isin,
            message: `Synced SGB price ₹${sgbLive.price.toFixed(2)} (1D Change: ${sgbLive.changePct?.toFixed(2)}%)`,
            details: { price: sgbLive.price, changePct: sgbLive.changePct },
          });
          debugSummary.push({ name: holding.name, isin: holding.isin, outcome: 'SUCCESS', price: sgbLive.price });
        } else {
          debugSummary.push({ name: holding.name, isin: holding.isin, outcome: 'SGB_FETCH_FAILED' });
        }
        continue;
      }

      const isStock =
        holding.assetType === 'stock' ||
        holding.assetType === 'gold' ||
        holding.assetType === 'silver';

      await new Promise(res => setTimeout(res, 350));

      if (isStock) {
        // Stocks: only fetch searchId for Groww deep-link URL — no NAV needed (Yahoo handles pricing)
        const { searchId, displayName, debugInfo } = await fetchGrowwEquitySearchId(holding.name, holding.isin);

        if (searchId) {
          const now = new Date().toISOString();
          const stockData = {
            search_id: searchId,
            searchId,
            scheme_name: displayName || holding.name,
            fund_name: displayName || holding.name,
            category: 'Stock',
            isin: holding.isin || null,
          };

          const keys = [holding.isin, holding.name].filter(Boolean) as string[];
          for (const k of keys) {
            insertCacheStmt.run(
              k, holding.isin || null, displayName || holding.name,
              null, null, 'Stock', null, null, null, null, null, null,
              JSON.stringify(stockData), now
            );
            newCache[k] = stockData;
          }

          updatedCount++;
          logSync({
            level: 'SUCCESS',
            source: 'GROWW',
            assetName: holding.name,
            isin: holding.isin,
            message: `Resolved stock Groww link: ${displayName || holding.name} → /stocks/${searchId}`,
            details: { searchId },
          });
          debugSummary.push({ name: holding.name, isin: holding.isin, outcome: 'SUCCESS', searchId });
        } else {
          // Stock not found on Groww — not a critical error (Yahoo still prices it)
          logSync({
            level: 'INFO',
            source: 'GROWW',
            assetName: holding.name,
            isin: holding.isin,
            message: `Groww link unavailable for stock "${holding.name}" — Groww search returned no match. Yahoo Finance still provides live pricing.`,
            details: debugInfo,
          });
          debugSummary.push({ name: holding.name, isin: holding.isin, outcome: 'NO_GROWW_LINK', debugInfo });
        }
        continue;
      }

      // Mutual funds and ETFs: full metadata fetch (NAV, expense ratio, returns, etc.)
      let cachedSearchId: string | undefined;
      const targetNorm = normalizeSchemeKey(holding.name);
      const isValidCacheForHolding = (e: any) => {
        if (!e || !e.search_id) return false;
        if (holding.assetType === 'mutual_fund' && (e.category === 'ETF' || e.category === 'Stock')) {
          return false;
        }
        return true;
      };

      const directExisting = (holding.isin && newCache[holding.isin]) || newCache[holding.name];
      if (isValidCacheForHolding(directExisting)) {
        cachedSearchId = directExisting.search_id;
      } else if (holding.assetType === 'mutual_fund' && targetNorm) {
        for (const val of Object.values(newCache)) {
          if (!isValidCacheForHolding(val)) continue;
          const candNames = [val.scheme_name, val.fund_name].filter(Boolean);
          if (candNames.some((n: string) => normalizeSchemeKey(n) === targetNorm)) {
            cachedSearchId = val.search_id;
            break;
          }
        }
      }

      const result = await fetchGrowwDetails(holding.name, holding.isin, holding.assetType, cachedSearchId);

      const isInvalidMfReplacement =
        holding.assetType === 'mutual_fund' &&
        result?.data &&
        (result.data.category === 'ETF' || result.data.category === 'Stock');

      if (result?.data && !isInvalidMfReplacement) {
        const details = result.data;
        const cacheIsin = details.isin || holding.isin;
        const now = new Date().toISOString();

        const parsedExp = typeof details.expense_ratio === 'number'
          ? details.expense_ratio
          : (details.expense_ratio ? parseFloat(details.expense_ratio) : null);
        const validExpenseRatio = parsedExp !== null && !isNaN(parsedExp) ? parsedExp : null;

        if (cacheIsin) {
          insertCacheStmt.run(
            cacheIsin, cacheIsin, details.scheme_name || holding.name,
            typeof details.nav === 'number' ? details.nav : null,
            details.nav_date || null,
            details.category || null,
            details.sub_category || null,
            typeof details.groww_rating === 'number' ? details.groww_rating : null,
            validExpenseRatio,
            typeof details.aum === 'number' ? details.aum : null,
            details.exit_load || null,
            details.logo_url || null,
            JSON.stringify(details),
            now
          );
          newCache[cacheIsin] = details;
        }

        insertCacheStmt.run(
          holding.name, cacheIsin || null, details.scheme_name || holding.name,
          typeof details.nav === 'number' ? details.nav : null,
          details.nav_date || null,
          details.category || null,
          details.sub_category || null,
          typeof details.groww_rating === 'number' ? details.groww_rating : null,
          validExpenseRatio,
          typeof details.aum === 'number' ? details.aum : null,
          details.exit_load || null,
          details.logo_url || null,
          JSON.stringify(details),
          now
        );
        newCache[holding.name] = details;

        updatedCount++;
        logSync({
          level: 'SUCCESS',
          source: 'GROWW',
          assetName: holding.name,
          assetType: holding.assetType,
          isin: cacheIsin,
          message: `Synced fund details: ${details.scheme_name || holding.name}`,
          details: { nav: details.nav, expense_ratio: details.expense_ratio, rating: details.groww_rating },
        });
        debugSummary.push({
          name: holding.name, isin: cacheIsin, outcome: 'SUCCESS',
          scheme_name: details.scheme_name,
          expense_ratio: details.expense_ratio,
          return1y: details.simple_return?.return1y,
        });
      } else {
        logSync({
          level: 'WARN',
          source: 'GROWW',
          assetName: holding.name,
          assetType: holding.assetType,
          isin: holding.isin,
          message: `Could not find fund on Groww: ${result?.debugInfo?.outcome || 'Details not found'}`,
          details: result?.debugInfo,
        });
        debugSummary.push({ name: holding.name, isin: holding.isin, outcome: 'FAILED', debugInfo: result?.debugInfo });
      }
    }

    return NextResponse.json({ success: true, updatedCount, cache: newCache, debugSummary });
  } catch (error: any) {
    console.error('Groww Sync Error:', error);
    logSync({
      level: 'ERROR',
      source: 'GROWW',
      message: `Fatal error in Groww sync API: ${error.message}`,
      details: { stack: error.stack }
    });
    return NextResponse.json({ error: error.message || 'Failed to sync' }, { status: 500 });
  }
}

export async function GET() {
  try {
    const db = getDb();
    const rows = db.prepare('SELECT key, data_json FROM groww_cache').all() as { key: string; data_json: string }[];
    const cache: Record<string, any> = {};
    for (const r of rows) {
      try { cache[r.key] = JSON.parse(r.data_json); } catch { /* skip corrupted */ }
    }
    return NextResponse.json({ cache });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

