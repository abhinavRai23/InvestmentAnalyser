import * as xlsx from 'xlsx';
import { v4 as uuidv4 } from 'uuid';
import { PersonTaxReport, TradeTransaction, TaxCharges, CapitalGainsSummary } from './types';

export function isTaxReportFile(filename: string, fileBuffer?: Buffer | ArrayBuffer): boolean {
  const lower = filename.toLowerCase();
  if (lower.includes('capital_gain') || lower.includes('capital gain') || lower.includes('tax_report')) {
    return true;
  }

  if (fileBuffer) {
    try {
      const wb = xlsx.read(fileBuffer, { type: 'buffer' });
      for (const name of wb.SheetNames) {
        if (name.toLowerCase().includes('capital gain')) return true;
        const sheet = wb.Sheets[name];
        const rows = xlsx.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];
        for (let i = 0; i < Math.min(rows.length, 10); i++) {
          const rowStr = (rows[i] || []).map(x => String(x || '')).join(' ').toLowerCase();
          if (rowStr.includes('capital gains statement') || rowStr.includes('capital gain/loss')) {
            return true;
          }
        }
      }
    } catch {
      // ignore check error
    }
  }

  return false;
}

export function parseStockTaxReport(
  fileBuffer: Buffer | ArrayBuffer,
  filename: string
): {
  name: string;
  ucc?: string;
  financialYear: string;
  charges: TaxCharges;
  summary: Partial<CapitalGainsSummary>;
  trades: TradeTransaction[];
} | null {
  try {
    const wb = xlsx.read(fileBuffer, { type: 'buffer' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = xlsx.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];

    let name = '';
    let ucc = '';
    let financialYear = 'FY 2026-27';

    // Try extracting FY from filename (e.g. 01-04-2026_31-03-2027)
    const fyMatch = filename.match(/(\d{2})[-_](\d{2})[-_](\d{4})[_\-\s]+(\d{2})[-_](\d{2})[-_](\d{4})/);
    if (fyMatch) {
      financialYear = `FY ${fyMatch[3]}-${fyMatch[6].slice(2)}`;
    }

    const charges: TaxCharges = {
      exchangeCharges: 0,
      sebiCharges: 0,
      stt: 0,
      stampDuty: 0,
      ipftCharges: 0,
      brokerage: 0,
      cdslDpCharges: 0,
      growwDpCharges: 0,
      pledgeCharges: 0,
      unpledgeCharges: 0,
      gst: 0,
      totalCharges: 0,
    };

    const summary: Partial<CapitalGainsSummary> = {
      equitySTCG: 0,
      equityLTCG: 0,
      intradayPnL: 0,
      dividends: 0,
      buybackPnL: 0,
    };

    const trades: TradeTransaction[] = [];
    let currentSection: 'intraday' | 'short_term' | 'long_term' | 'buyback' | '' = '';
    let headerRow: string[] | null = null;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.length === 0) continue;
      const c0 = String(row[0] || '').trim();

      if (c0 === 'Name' && row[1]) {
        name = String(row[1]).trim().replace(/\s+/g, ' ');
      }
      if (c0 === 'Unique Client Code' && row[1]) {
        ucc = String(row[1]).trim();
      }
      if (c0.toLowerCase().includes('capital gains statement for stocks')) {
        const match = c0.match(/from\s+([0-9-]+)\s+To\s+([0-9-]+)/i);
        if (match) {
          const startYear = match[1].split('-').pop();
          const endYear = match[2].split('-').pop();
          if (startYear && endYear) {
            financialYear = `FY ${startYear}-${endYear.slice(2)}`;
          }
        }
      }

      // Charges breakdown
      if (c0 === 'Exchange Transaction Charges') charges.exchangeCharges = Number(row[1]) || 0;
      if (c0 === 'SEBI Charges') charges.sebiCharges = Number(row[1]) || 0;
      if (c0 === 'STT') charges.stt = Number(row[1]) || 0;
      if (c0 === 'Stamp Duty') charges.stampDuty = Number(row[1]) || 0;
      if (c0 === 'IPFT Charges') charges.ipftCharges = Number(row[1]) || 0;
      if (c0 === 'Brokerage') charges.brokerage = Number(row[1]) || 0;
      if (c0 === 'CDSL DP Charges') charges.cdslDpCharges = Number(row[1]) || 0;
      if (c0 === 'Groww DP Charges') charges.growwDpCharges = Number(row[1]) || 0;
      if (c0 === 'Pledge Charges') charges.pledgeCharges = Number(row[1]) || 0;
      if (c0 === 'Unpledge Charges') charges.unpledgeCharges = Number(row[1]) || 0;
      if (c0 === 'Total GST') charges.gst = Number(row[1]) || 0;
      if (c0 === 'Total' && row[1]) charges.totalCharges = Number(row[1]) || 0;

      // Realised P&L Summary
      if (c0 === 'Intraday P&L') summary.intradayPnL = Number(row[1]) || 0;
      if (c0 === 'Short Term P&L') summary.equitySTCG = Number(row[1]) || 0;
      if (c0 === 'Long Term P&L') summary.equityLTCG = Number(row[1]) || 0;
      if (c0 === 'Dividends') summary.dividends = Number(row[1]) || 0;
      if (c0 === 'Buyback P&L') summary.buybackPnL = Number(row[1]) || 0;

      // Section triggers
      if (c0 === 'Intraday trades') { currentSection = 'intraday'; headerRow = null; continue; }
      if (c0 === 'Short Term trades') { currentSection = 'short_term'; headerRow = null; continue; }
      if (c0 === 'Long Term trades') { currentSection = 'long_term'; headerRow = null; continue; }
      if (c0 === 'Buyback trades') { currentSection = 'buyback'; headerRow = null; continue; }
      if (c0 === 'Disclaimer:' || c0.startsWith('Groww Invest') || c0 === 'Summary' || c0 === 'Charges') {
        currentSection = '';
        continue;
      }

      if (c0 === 'Stock name') {
        headerRow = row.map(x => String(x || '').trim());
        continue;
      }

      if (currentSection && headerRow && row.length >= 8 && c0 !== 'Stock name') {
        const tradeName = String(row[0] || '').trim();
        if (!tradeName) continue;
        const buyVal = Number(row[5]) || 0;
        const pnl = Number(row[9]) || 0;
        const retPct = buyVal > 0 ? (pnl / buyVal) * 100 : 0;

        trades.push({
          id: uuidv4(),
          name: tradeName,
          isin: String(row[1] || '').trim(),
          category: 'Equity',
          tradeType: currentSection,
          assetType: 'stock',
          quantity: Number(row[2]) || 0,
          buyDate: String(row[3] || '').trim(),
          buyPrice: Number(row[4]) || 0,
          buyValue: buyVal,
          sellDate: String(row[6] || '').trim(),
          sellPrice: Number(row[7]) || 0,
          sellValue: Number(row[8]) || 0,
          realizedPnL: pnl,
          returnPercentage: retPct,
          remarks: String(row[10] || '').trim(),
        });
      }
    }

    if (charges.totalCharges === 0) {
      charges.totalCharges =
        charges.exchangeCharges +
        charges.sebiCharges +
        charges.stt +
        charges.stampDuty +
        charges.ipftCharges +
        charges.brokerage +
        charges.cdslDpCharges +
        charges.growwDpCharges +
        charges.pledgeCharges +
        charges.unpledgeCharges +
        charges.gst;
    }

    return {
      name: name || 'Unknown Investor',
      ucc,
      financialYear,
      charges,
      summary,
      trades,
    };
  } catch (err) {
    console.warn(`Failed to parse stocks tax report ${filename}:`, err);
    return null;
  }
}

export function parseMFTaxReport(
  fileBuffer: Buffer | ArrayBuffer,
  filename: string
): {
  name: string;
  pan?: string;
  mobile?: string;
  financialYear: string;
  summary: Partial<CapitalGainsSummary>;
  trades: TradeTransaction[];
} | null {
  try {
    const wb = xlsx.read(fileBuffer, { type: 'buffer' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = xlsx.utils.sheet_to_json(sheet, { header: 1 }) as unknown[][];

    let name = '';
    let pan = '';
    let mobile = '';
    let financialYear = 'FY 2026-27';

    const fyMatch = filename.match(/(\d{2})[-_](\d{2})[-_](\d{4})[_\-\s]+(\d{2})[-_](\d{2})[-_](\d{4})/);
    if (fyMatch) {
      financialYear = `FY ${fyMatch[3]}-${fyMatch[6].slice(2)}`;
    }

    const summary: Partial<CapitalGainsSummary> = {
      equitySTCG: 0,
      equityLTCG: 0,
      debtSpecifiedSTCG: 0,
      debtSpecifiedLTCG: 0,
      debtUnspecifiedSTCG: 0,
      debtUnspecifiedLTCG: 0,
      goldSTCG: 0,
      goldLTCG: 0,
    };

    const trades: TradeTransaction[] = [];
    let currentCategory = '';
    let headerRow: string[] | null = null;
    let inSummary = false;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.length === 0) continue;

      // Check key-value pairs
      for (let c = 0; c < row.length - 1; c++) {
        const k = String(row[c] || '').trim();
        const v = String(row[c + 1] || '').trim();
        if (k === 'Name' && v) name = v.replace(/\s+/g, ' ');
        if (k === 'Mobile Number' && v) mobile = v;
        if (k === 'PAN' && v) pan = v;
      }

      const rowStr = row.map(x => String(x || '')).join(' ');
      if (rowStr.toLowerCase().includes('capital gains statement')) {
        const match = rowStr.match(/FOR\s+(FY\s+[0-9-]+)/i);
        if (match) financialYear = match[1];
        inSummary = false;
      }

      if (rowStr.toLowerCase().includes('summary') && !rowStr.toLowerCase().includes('disclaimer')) {
        inSummary = true;
      }

      // Summary table lookup - strictly bounded within the Summary block
      if (inSummary) {
        for (let c = 0; c < row.length; c++) {
          const cell = String(row[c] || '').trim();
          if (cell === 'Equity' && row.length > c + 2) {
            summary.equitySTCG = Number(row[c + 1]) || 0;
            summary.equityLTCG = Number(row[c + 2]) || 0;
          }
          if (cell.startsWith('Debt (Specified') && row.length > c + 2) {
            summary.debtSpecifiedSTCG = Number(row[c + 1]) || 0;
            summary.debtSpecifiedLTCG = Number(row[c + 2]) || 0;
          }
          if (cell.startsWith('Debt (Unspecified') && row.length > c + 2) {
            summary.debtUnspecifiedSTCG = Number(row[c + 1]) || 0;
            summary.debtUnspecifiedLTCG = Number(row[c + 2]) || 0;
          }
        }
      }

      if (rowStr.includes('Equity Category')) { currentCategory = 'Equity'; headerRow = null; inSummary = false; continue; }
      if (rowStr.includes('Debt (Specified') && (rowStr.includes('Category') || row.length <= 3)) { currentCategory = 'Debt (Specified)'; headerRow = null; inSummary = false; continue; }
      if (rowStr.includes('Debt (Unspecified') && (rowStr.includes('Category') || row.length <= 3)) { currentCategory = 'Debt (Unspecified)'; headerRow = null; inSummary = false; continue; }
      if (rowStr.includes('Note:') || rowStr.includes('Disclaimers:')) {
        currentCategory = '';
        continue;
      }

      const firstNonEmpty = row.find(x => x !== null && x !== undefined && String(x).trim() !== '');
      if (firstNonEmpty === 'Scheme Name') {
        headerRow = row.map(x => String(x || '').trim());
        inSummary = false;
        continue;
      }

      if (currentCategory && headerRow && row.length >= 12 && firstNonEmpty !== 'Scheme Name') {
        const schemeName = String(row[0] || '').trim();
        if (!schemeName) continue;

        const isGold = schemeName.toLowerCase().includes('gold');
        const wasEquity = currentCategory === 'Equity';
        const tradeCategory = isGold ? 'Gold (Sec 112)' : currentCategory;

        const stcg = Number(row[12]) || 0;
        const ltcg = Number(row[13]) || 0;
        const qty = Number(row[6]) || 0;
        const buyPrice = Number(row[7]) || 0;
        const sellPrice = Number(row[11]) || 0;
        const buyVal = qty * buyPrice;
        const sellVal = qty * sellPrice;
        const pnl = stcg + ltcg;
        const retPct = buyVal > 0 ? (pnl / buyVal) * 100 : 0;

        trades.push({
          id: uuidv4(),
          name: schemeName,
          isin: String(row[1] || '').trim(),
          category: tradeCategory,
          tradeType: ltcg !== 0 ? 'long_term' : 'short_term',
          assetType: isGold ? 'commodity' : 'mutual_fund',
          quantity: qty,
          buyDate: String(row[5] || '').trim(),
          buyPrice,
          buyValue: buyVal,
          sellDate: String(row[9] || '').trim(),
          sellPrice,
          sellValue: sellVal,
          realizedPnL: pnl,
          returnPercentage: retPct,
          remarks: `${row[3] ? `Folio: ${row[3]}` : ''}${wasEquity && isGold ? ' [reclassified from equity]' : ''}`,
        });
      }
    }

    // Separate Gold mutual funds (commodity/non-equity, taxed under Sec 112 at 12.5% without consuming Sec 112A equity exemption)
    let goldInEquityLTCG = 0;
    let goldInEquitySTCG = 0;
    let totalGoldLTCG = 0;
    let totalGoldSTCG = 0;

    for (const t of trades) {
      if (t.name.toLowerCase().includes('gold')) {
        if (t.tradeType === 'long_term') {
          totalGoldLTCG += t.realizedPnL;
          if (t.remarks?.includes('[reclassified from equity]')) {
            goldInEquityLTCG += t.realizedPnL;
          }
        } else {
          totalGoldSTCG += t.realizedPnL;
          if (t.remarks?.includes('[reclassified from equity]')) {
            goldInEquitySTCG += t.realizedPnL;
          }
        }
      }
    }

    if (totalGoldLTCG > 0 || totalGoldSTCG > 0) {
      summary.goldLTCG = totalGoldLTCG;
      summary.goldSTCG = totalGoldSTCG;
      summary.equityLTCG = Math.max(0, (summary.equityLTCG || 0) - goldInEquityLTCG);
      summary.equitySTCG = Math.max(0, (summary.equitySTCG || 0) - goldInEquitySTCG);
      const goldInDebtUnspecified = totalGoldLTCG - goldInEquityLTCG;
      if (goldInDebtUnspecified > 0) {
        summary.debtUnspecifiedLTCG = Math.max(0, (summary.debtUnspecifiedLTCG || 0) - goldInDebtUnspecified);
      }
    }

    return {
      name: name || 'Unknown Investor',
      pan,
      mobile,
      financialYear,
      summary,
      trades,
    };
  } catch (err) {
    console.warn(`Failed to parse mutual fund tax report ${filename}:`, err);
    return null;
  }
}

export function parseTaxReport(
  fileBuffer: Buffer | ArrayBuffer,
  filename: string
): {
  type: 'stock' | 'mutual_fund';
  name: string;
  pan?: string;
  ucc?: string;
  financialYear: string;
  charges: TaxCharges;
  summary: Partial<CapitalGainsSummary>;
  trades: TradeTransaction[];
} | null {
  const lower = filename.toLowerCase();
  const isMF = lower.includes('mutual_fund') || lower.includes('mf_capital_gain');

  if (isMF) {
    const mf = parseMFTaxReport(fileBuffer, filename);
    if (!mf) return null;
    return {
      type: 'mutual_fund',
      name: mf.name,
      pan: mf.pan,
      financialYear: mf.financialYear,
      charges: {
        exchangeCharges: 0,
        sebiCharges: 0,
        stt: 0,
        stampDuty: 0,
        ipftCharges: 0,
        brokerage: 0,
        cdslDpCharges: 0,
        growwDpCharges: 0,
        pledgeCharges: 0,
        unpledgeCharges: 0,
        gst: 0,
        totalCharges: 0,
      },
      summary: mf.summary,
      trades: mf.trades,
    };
  }

  // Stock report
  const st = parseStockTaxReport(fileBuffer, filename);
  if (!st) {
    // Fallback: try parsing as MF
    const fallbackMf = parseMFTaxReport(fileBuffer, filename);
    if (fallbackMf) {
      return {
        type: 'mutual_fund',
        name: fallbackMf.name,
        pan: fallbackMf.pan,
        financialYear: fallbackMf.financialYear,
        charges: {
          exchangeCharges: 0,
          sebiCharges: 0,
          stt: 0,
          stampDuty: 0,
          ipftCharges: 0,
          brokerage: 0,
          cdslDpCharges: 0,
          growwDpCharges: 0,
          pledgeCharges: 0,
          unpledgeCharges: 0,
          gst: 0,
          totalCharges: 0,
        },
        summary: fallbackMf.summary,
        trades: fallbackMf.trades,
      };
    }
    return null;
  }

  return {
    type: 'stock',
    name: st.name,
    ucc: st.ucc,
    financialYear: st.financialYear,
    charges: st.charges,
    summary: st.summary,
    trades: st.trades,
  };
}

export function combineTaxReports(
  reports: Array<ReturnType<typeof parseTaxReport> & { filename?: string }>
): PersonTaxReport[] {
  // Group reports by person (matching normalized Name, UCC, or PAN)
  const personMap = new Map<string, PersonTaxReport>();

  for (const rep of reports) {
    if (!rep) continue;
    const normName = rep.name.trim().toLowerCase();
    const key = normName || rep.ucc || rep.pan || 'unknown';

    let existing = personMap.get(key);
    if (!existing) {
      // Check if any existing entry has matching UCC or name
      for (const [, val] of personMap.entries()) {
        if (
          (rep.ucc && val.ucc && rep.ucc === val.ucc) ||
          (rep.name && val.ownerName && rep.name.toLowerCase() === val.ownerName.toLowerCase()) ||
          (rep.pan && val.pan && rep.pan === val.pan)
        ) {
          existing = val;
          break;
        }
      }
    }

    if (!existing) {
      existing = {
        ownerId: rep.name,
        ownerName: rep.name,
        pan: rep.pan,
        ucc: rep.ucc,
        financialYear: rep.financialYear || 'FY 2026-27',
        summary: {
          equitySTCG: 0,
          equityLTCG: 0,
          debtSpecifiedSTCG: 0,
          debtSpecifiedLTCG: 0,
          debtUnspecifiedSTCG: 0,
          debtUnspecifiedLTCG: 0,
          goldSTCG: 0,
          goldLTCG: 0,
          intradayPnL: 0,
          dividends: 0,
          buybackPnL: 0,
          totalRealizedPnL: 0,
        },
        charges: {
          exchangeCharges: 0,
          sebiCharges: 0,
          stt: 0,
          stampDuty: 0,
          ipftCharges: 0,
          brokerage: 0,
          cdslDpCharges: 0,
          growwDpCharges: 0,
          pledgeCharges: 0,
          unpledgeCharges: 0,
          gst: 0,
          totalCharges: 0,
        },
        trades: [],
        hasStocksReport: false,
        hasMfReport: false,
      };
      personMap.set(key, existing);
    }

    if (rep.pan && !existing.pan) existing.pan = rep.pan;
    if (rep.ucc && !existing.ucc) existing.ucc = rep.ucc;
    if (rep.financialYear) existing.financialYear = rep.financialYear;

    if (rep.type === 'stock') {
      existing.hasStocksReport = true;
      existing.summary.equitySTCG += rep.summary.equitySTCG || 0;
      existing.summary.equityLTCG += rep.summary.equityLTCG || 0;
      existing.summary.intradayPnL += rep.summary.intradayPnL || 0;
      existing.summary.dividends += rep.summary.dividends || 0;
      existing.summary.buybackPnL += rep.summary.buybackPnL || 0;

      // Add charges
      existing.charges.exchangeCharges += rep.charges.exchangeCharges;
      existing.charges.sebiCharges += rep.charges.sebiCharges;
      existing.charges.stt += rep.charges.stt;
      existing.charges.stampDuty += rep.charges.stampDuty;
      existing.charges.ipftCharges += rep.charges.ipftCharges;
      existing.charges.brokerage += rep.charges.brokerage;
      existing.charges.cdslDpCharges += rep.charges.cdslDpCharges;
      existing.charges.growwDpCharges += rep.charges.growwDpCharges;
      existing.charges.pledgeCharges += rep.charges.pledgeCharges;
      existing.charges.unpledgeCharges += rep.charges.unpledgeCharges;
      existing.charges.gst += rep.charges.gst;
      existing.charges.totalCharges += rep.charges.totalCharges;
    } else {
      existing.hasMfReport = true;
      existing.summary.equitySTCG += rep.summary.equitySTCG || 0;
      existing.summary.equityLTCG += rep.summary.equityLTCG || 0;
      existing.summary.debtSpecifiedSTCG += rep.summary.debtSpecifiedSTCG || 0;
      existing.summary.debtSpecifiedLTCG += rep.summary.debtSpecifiedLTCG || 0;
      existing.summary.debtUnspecifiedSTCG += rep.summary.debtUnspecifiedSTCG || 0;
      existing.summary.debtUnspecifiedLTCG += rep.summary.debtUnspecifiedLTCG || 0;
      existing.summary.goldSTCG = (existing.summary.goldSTCG || 0) + (rep.summary.goldSTCG || 0);
      existing.summary.goldLTCG = (existing.summary.goldLTCG || 0) + (rep.summary.goldLTCG || 0);
    }

    // Append trades
    existing.trades.push(...rep.trades);
  }

  // Calculate total realized P&L for each person
  for (const rep of personMap.values()) {
    rep.summary.totalRealizedPnL =
      rep.summary.equitySTCG +
      rep.summary.equityLTCG +
      (rep.summary.goldSTCG || 0) +
      (rep.summary.goldLTCG || 0) +
      rep.summary.debtSpecifiedSTCG +
      rep.summary.debtSpecifiedLTCG +
      rep.summary.debtUnspecifiedSTCG +
      rep.summary.debtUnspecifiedLTCG +
      rep.summary.intradayPnL +
      rep.summary.buybackPnL;
  }

  return Array.from(personMap.values());
}
