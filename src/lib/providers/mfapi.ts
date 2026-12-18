import { LiveData } from './types';

const MODIFIER_WORDS = [
  'ultra',
  'mid',
  'small',
  'next',
  'overnight',
  'liquid',
  'arbitrage',
  'hybrid',
  'dynamic',
  'government securities',
  'gilt',
  'world',
  'global',
  'international',
  'overseas',
  'silver',
  'fof',
  'regular',
  'idcw',
  'dividend',
  'bonus',
];

const BOILERPLATE_WORDS = new Set([
  'fund',
  'funds',
  'direct',
  'regular',
  'growth',
  'plan',
  'option',
  'scheme',
  'of',
  'and',
  'the',
]);

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function scoreMfapiCandidate(schemeName: string, query: string): number {
  const qNorm = normalizeText(query);
  const candNorm = normalizeText(schemeName);
  let score = 0;

  if (candNorm === qNorm) score += 200;

  for (const mod of MODIFIER_WORDS) {
    const inCand = candNorm.includes(mod);
    const inQuery = qNorm.includes(mod);
    if (inCand && !inQuery) {
      score -= 60;
    } else if (inCand && inQuery) {
      score += 25;
    }
  }

  // Direct vs Regular
  const qDirect = qNorm.includes('direct');
  const candDirect = candNorm.includes('direct');
  if (qDirect && candDirect) score += 20;
  if (qDirect && !candDirect) score -= 40;

  // Growth vs IDCW / Dividend
  const qGrowth = qNorm.includes('growth');
  const candGrowth = candNorm.includes('growth');
  if (qGrowth && candGrowth) score += 20;
  if (qGrowth && !candGrowth) score -= 40;

  const queryCoreWords = qNorm
    .split(' ')
    .filter((w) => !BOILERPLATE_WORDS.has(w) && w.length > 1);
  const candCoreWords = candNorm
    .split(' ')
    .filter((w) => !BOILERPLATE_WORDS.has(w) && w.length > 1);

  const queryCoreSet = new Set(queryCoreWords);
  const candCoreSet = new Set(candCoreWords);

  for (const w of queryCoreSet) {
    if (candCoreSet.has(w)) {
      score += 10;
    } else {
      score -= 10;
    }
  }

  // Penalize extra unexpected core words in candidate (e.g. "world" in "Kotak World Gold Fund")
  for (const w of candCoreSet) {
    if (!queryCoreSet.has(w)) {
      score -= 15;
    }
  }

  return score;
}

export async function fetchMfapiNav(query: string): Promise<LiveData | null> {
  try {
    // 1. Search for the scheme code
    const searchRes = await fetch(
      `https://api.mfapi.in/mf/search?q=${encodeURIComponent(query)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (!searchRes.ok) return null;

    const searchData = await searchRes.json();
    if (!searchData || searchData.length === 0) return null;

    // Sort candidates by match score
    const sorted = [...searchData].sort(
      (a, b) => scoreMfapiCandidate(b.schemeName, query) - scoreMfapiCandidate(a.schemeName, query)
    );
    const schemeCode = sorted[0].schemeCode;

    // 2. Fetch NAV history (latest + previous day for 1D change)
    const navRes = await fetch(`https://api.mfapi.in/mf/${schemeCode}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!navRes.ok) return null;

    const navData = await navRes.json();
    if (navData.data && navData.data.length > 0) {
      const latest = navData.data[0];
      const latestNav = parseFloat(latest.nav);
      if (isNaN(latestNav) || latestNav <= 0) return null;

      let change: number | undefined;
      let changePct: number | undefined;

      if (navData.data.length >= 2) {
        const prevNav = parseFloat(navData.data[1].nav);
        if (!isNaN(prevNav) && prevNav > 0) {
          change = Number((latestNav - prevNav).toFixed(4));
          changePct = Number((((latestNav - prevNav) / prevNav) * 100).toFixed(2));
        }
      }

      return {
        price: latestNav,
        date: latest.date,
        change,
        changePct,
      };
    }

    return null;
  } catch (error) {
    console.warn(`Failed to fetch MF API for ${query}`, error);
    return null;
  }
}
