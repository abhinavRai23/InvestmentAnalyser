import fs from 'fs';
import path from 'path';
import { getDb } from '@/lib/db';

export interface UnderlyingHolding {
  stockName: string;
  sector: string;
  weight: number;
  instrumentClass?: string;
}

export type MFHoldingsDatabase = Record<string, UnderlyingHolding[]>;

export function getMFHoldingsData(): MFHoldingsDatabase {
  const result: MFHoldingsDatabase = {};

  // 1. Try reading from SQLite groww_cache table (single source of truth)
  try {
    const db = getDb();
    const rows = db.prepare('SELECT key, name, isin, data_json FROM groww_cache WHERE nav IS NOT NULL').all() as {
      key: string;
      name?: string | null;
      isin?: string | null;
      data_json: string;
    }[];

    for (const r of rows) {
      try {
        const d = JSON.parse(r.data_json);
        if (d.holdings && Array.isArray(d.holdings) && d.holdings.length > 0) {
          const holdings: UnderlyingHolding[] = d.holdings
            .filter((h: any) => h && h.company_name)
            .map((h: any) => ({
              stockName: String(h.company_name).trim(),
              sector: String(h.sector_name || 'Other').trim(),
              weight: typeof h.corpus_per === 'number' ? h.corpus_per : (parseFloat(h.corpus_per) || 0),
              instrumentClass: h.instrument_name || h.nature_name || 'Equity',
            }))
            .filter((h: UnderlyingHolding) => h.weight > 0);

          if (holdings.length > 0) {
            if (r.key) result[r.key] = holdings;
            if (r.name && !result[r.name]) result[r.name] = holdings;
            if (d.scheme_name && !result[d.scheme_name]) result[d.scheme_name] = holdings;
            if (r.isin && !result[r.isin]) result[r.isin] = holdings;
          }
        }
      } catch {
        // Skip corrupted row
      }
    }
  } catch (dbErr) {
    console.warn('Could not read mutual fund holdings from SQLite groww_cache', dbErr);
  }

  // 2. Fall back or merge with data/mf_holdings.json if available
  try {
    const filePath = path.join(process.cwd(), 'data', 'mf_holdings.json');
    if (fs.existsSync(filePath)) {
      const data = fs.readFileSync(filePath, 'utf-8');
      const parsed = JSON.parse(data) as MFHoldingsDatabase;
      for (const [fundName, holdings] of Object.entries(parsed)) {
        if (!result[fundName]) {
          result[fundName] = holdings.filter(h => {
            const nameLower = h.stockName.toLowerCase();
            const sectorLower = h.sector.toLowerCase();
            if (sectorLower.includes('₹') || sectorLower.includes('%')) return false;
            if (nameLower.includes('year') || nameLower.includes('month') || nameLower.includes('return') || nameLower.includes('invest')) return false;
            return true;
          });
        }
      }
    }
  } catch (error) {
    console.error('Failed to read mf_holdings.json', error);
  }

  return result;
}
