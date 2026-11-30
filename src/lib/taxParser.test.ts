import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { parseStockTaxReport, parseMFTaxReport, parseTaxReport, combineTaxReports, isTaxReportFile } from './taxParser';

describe('Tax Parser', () => {
  const stocksTaxFile = path.join(process.cwd(), 'data', 'tax', 'Stocks_Capital_Gains_Report_9020149214_01-04-2026_31-03-2027.xlsx');
  const mfTaxFile = path.join(process.cwd(), 'data', 'tax', 'Mutual_Funds_Capital_Gains_Report_01-04-2026_31-03-2027_abhinav.xlsx');

  it('detects tax report file names correctly', () => {
    expect(isTaxReportFile('Stocks_Capital_Gains_Report_9020149214_01-04-2026_31-03-2027.xlsx')).toBe(true);
    expect(isTaxReportFile('Mutual_Funds_Capital_Gains_Report_01-04-2026_31-03-2027_abhinav.xlsx')).toBe(true);
    expect(isTaxReportFile('Stocks_Holdings_Statement_9020149214_22-11-2026.xlsx')).toBe(false);
  });

  it('parses Stocks Capital Gains Excel statement accurately', () => {
    if (!fs.existsSync(stocksTaxFile)) return;
    const buffer = fs.readFileSync(stocksTaxFile);
    const parsed = parseStockTaxReport(buffer, path.basename(stocksTaxFile));

    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('Abhinav Rai');
    expect(parsed!.ucc).toBe('9020149214');
    expect(parsed!.financialYear).toBe('FY 2026-27');

    // Summary gains (reflecting 25-11-2026 updated statement with -₹292.50 trade)
    expect(parsed!.summary.equitySTCG).toBeCloseTo(29508.31, 1);
    expect(parsed!.summary.equityLTCG).toBeCloseTo(15504.25, 1);
    expect(parsed!.summary.dividends).toBeCloseTo(1530.99, 1);

    // Charges
    expect(parsed!.charges.brokerage).toBeCloseTo(622.42, 1);
    expect(parsed!.charges.cdslDpCharges).toBeCloseTo(133.0, 1);
    expect(parsed!.charges.growwDpCharges).toBeCloseTo(511.5, 1);
    expect(parsed!.charges.stt).toBeCloseTo(141.0, 1);
    expect(parsed!.charges.gst).toBeCloseTo(243.39, 1);
    expect(parsed!.charges.totalCharges).toBeCloseTo(1812.93, 1);

    // Trades count: 25 STCG + 38 LTCG = 63 trades
    expect(parsed!.trades.length).toBe(63);

    const stcgTrades = parsed!.trades.filter(t => t.tradeType === 'short_term');
    const ltcgTrades = parsed!.trades.filter(t => t.tradeType === 'long_term');
    expect(stcgTrades.length).toBe(25);
    expect(ltcgTrades.length).toBe(38);

    // Verify first trade details
    const firstTrade = parsed!.trades[0];
    expect(firstTrade.name).toBe('NIP IND ETF BANK BEES');
    expect(firstTrade.isin).toBe('INF204KB15I9');
    expect(firstTrade.quantity).toBe(52);
    expect(firstTrade.buyPrice).toBe(570.75);
    expect(firstTrade.sellPrice).toBe(593.9);
    expect(firstTrade.realizedPnL).toBeCloseTo(1203.8, 1);
  });

  it('parses Mutual Funds Capital Gains Excel statement accurately without corrupting folio numbers', () => {
    if (!fs.existsSync(mfTaxFile)) return;
    const buffer = fs.readFileSync(mfTaxFile);
    const parsed = parseMFTaxReport(buffer, path.basename(mfTaxFile));

    expect(parsed).not.toBeNull();
    expect(parsed!.name).toBe('Abhinav Rai');
    expect(parsed!.pan).toBe('CBQPR6028C');
    expect(parsed!.mobile).toBe('8743960158');
    expect(parsed!.financialYear).toBe('FY 2026-27');
    expect(parsed!.summary.equitySTCG).toBe(0);
    expect(parsed!.summary.equityLTCG).toBe(0);
  });

  it('accurately parses all 4 mutual fund capital gains statements', () => {
    const taxDir = path.join(process.cwd(), 'data', 'tax');
    const files = [
      { name: 'Mutual_Funds_Capital_Gains_Report_01-04-2026_31-03-2027_abhinav.xlsx', expectedName: 'Abhinav Rai', pan: 'CBQPR6028C', stcg: 0, ltcg: 0, debtStcg: 0, goldLtcg: 0 },
      { name: 'Mutual_Funds_Capital_Gains_Report_01-04-2026_31-03-2027_akanksha.xlsx', expectedName: 'Akanksha Rai', pan: 'CVLPR5158N', stcg: 0, ltcg: 42991.12, debtStcg: 46849.60, goldLtcg: 82324.28 },
      { name: 'Mutual_Funds_Capital_Gains_Report_01-04-2026_31-03-2027_mamta.xlsx', expectedName: 'Mamta Rai', pan: 'ATOPR1817K', stcg: 0, ltcg: 0, debtStcg: 57506.63, goldLtcg: 31998.47 },
      { name: 'Mutual_Funds_Capital_Gains_Report_01-04-2026_31-03-2027_shiv_prasad.xlsx', expectedName: 'Shiv Prasad Rai', pan: 'ASQPR8657Q', stcg: 0, ltcg: 0, debtStcg: 86396.10, goldLtcg: 0 },
    ];

    for (const f of files) {
      const p = path.join(taxDir, f.name);
      if (!fs.existsSync(p)) continue;
      const buf = fs.readFileSync(p);
      const parsed = parseMFTaxReport(buf, f.name);
      expect(parsed).not.toBeNull();
      expect(parsed!.name).toBe(f.expectedName);
      expect(parsed!.pan).toBe(f.pan);
      expect(parsed!.summary.equitySTCG).toBeCloseTo(f.stcg, 1);
      expect(parsed!.summary.equityLTCG).toBeCloseTo(f.ltcg, 1);
      expect(parsed!.summary.debtSpecifiedSTCG).toBeCloseTo(f.debtStcg, 1);
      expect(parsed!.summary.goldLTCG || 0).toBeCloseTo(f.goldLtcg, 1);
      // Ensure no folio numbers or txn IDs (> 100,000,000) corrupted the summary
      expect(parsed!.summary.equitySTCG).toBeLessThan(10000000);
      expect(parsed!.summary.equityLTCG).toBeLessThan(10000000);
      expect(parsed!.summary.debtSpecifiedSTCG).toBeLessThan(10000000);
    }
  });

  it('combines Stock and Mutual Fund reports for the same person', () => {
    if (!fs.existsSync(stocksTaxFile) || !fs.existsSync(mfTaxFile)) return;

    const rep1 = parseTaxReport(fs.readFileSync(stocksTaxFile), path.basename(stocksTaxFile));
    const rep2 = parseTaxReport(fs.readFileSync(mfTaxFile), path.basename(mfTaxFile));

    const combined = combineTaxReports([rep1!, rep2!]);
    expect(combined.length).toBe(1);

    const abhinav = combined[0];
    expect(abhinav.ownerName).toBe('Abhinav Rai');
    expect(abhinav.ucc).toBe('9020149214');
    expect(abhinav.pan).toBe('CBQPR6028C');
    expect(abhinav.hasStocksReport).toBe(true);
    expect(abhinav.hasMfReport).toBe(true);
    expect(abhinav.summary.equitySTCG).toBeCloseTo(29508.31, 1);
    expect(abhinav.summary.equityLTCG).toBeCloseTo(15504.25, 1);
    expect(abhinav.summary.totalRealizedPnL).toBeCloseTo(29508.31 + 15504.25, 1);
    expect(abhinav.trades.length).toBe(63);
  });
});
