import { describe, it, expect } from 'vitest';
import {
  calculatePersonTaxLiability,
  combineFamilyTaxLiability,
  getSlabRateFromIncome,
  computeProgressiveSlabTax,
  getHoldingPeriodTag,
  isEligibleEquityAsset,
  aggregateRealizedTrades,
} from './taxEngine';
import { PersonTaxReport, Holding, TradeTransaction } from './types';

describe('Tax Engine', () => {
  it('correctly determines slab rate under FY 2026-27 New Tax Regime', () => {
    expect(getSlabRateFromIncome(350000, 'new', 'FY 2026-27')).toBe(0);
    expect(getSlabRateFromIncome(600000, 'new', 'FY 2026-27')).toBe(0.05);
    expect(getSlabRateFromIncome(1100000, 'new', 'FY 2026-27')).toBe(0.10);
    expect(getSlabRateFromIncome(1400000, 'new', 'FY 2026-27')).toBe(0.15);
    expect(getSlabRateFromIncome(1800000, 'new', 'FY 2026-27')).toBe(0.20);
    expect(getSlabRateFromIncome(2200000, 'new', 'FY 2026-27')).toBe(0.25);
    expect(getSlabRateFromIncome(2600000, 'new', 'FY 2026-27')).toBe(0.30);
    // Legacy FY 2024-25 brackets still supported
    expect(getSlabRateFromIncome(1100000, 'new', 'FY 2024-25')).toBe(0.15);
  });

  it('exempts LTCG up to ₹1,25,000 and taxes only excess above limit at 12.5%', () => {
    // Case 1: LTCG under ₹1.25L exemption limit
    const mockReportUnder: PersonTaxReport = {
      ownerId: 'Person 1',
      ownerName: 'Person 1',
      financialYear: 'FY 2026-27',
      summary: {
        equitySTCG: 0,
        equityLTCG: 15504.25,
        debtSpecifiedSTCG: 0,
        debtSpecifiedLTCG: 0,
        debtUnspecifiedSTCG: 0,
        debtUnspecifiedLTCG: 0,
        intradayPnL: 0,
        dividends: 0,
        buybackPnL: 0,
        totalRealizedPnL: 15504.25,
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
    };

    const resUnder = calculatePersonTaxLiability(mockReportUnder, {
      personId: 'Person 1',
      approximateIncome: 1500000,
      slabRate: 0.30,
      regime: 'new',
    });

    expect(resUnder.ltcgExempted).toBeCloseTo(15504.25, 2);
    expect(resUnder.taxableEquityLTCG).toBe(0);
    expect(resUnder.taxOnEquityLTCG).toBe(0);
    expect(resUnder.totalTaxPayable).toBe(0);
    expect(resUnder.ltcgHarvestingHeadroomRemaining).toBeCloseTo(125000 - 15504.25, 2);

    // Case 2: LTCG above ₹1.25L exemption limit
    const mockReportAbove: PersonTaxReport = {
      ...mockReportUnder,
      summary: {
        ...mockReportUnder.summary,
        equityLTCG: 225000,
      },
    };

    const resAbove = calculatePersonTaxLiability(mockReportAbove, {
      personId: 'Person 1',
      approximateIncome: 1500000,
      slabRate: 0.30,
      regime: 'new',
    });

    expect(resAbove.ltcgExempted).toBe(125000);
    expect(resAbove.taxableEquityLTCG).toBe(100000); // 2,25,000 - 1,25,000
    // Tax at 12.5% on 1,00,000 = 12,500; with 4% cess = 13,000
    expect(resAbove.taxOnEquityLTCG).toBe(12500);
    expect(resAbove.totalTaxPayable).toBeCloseTo(13000, 2);
    expect(resAbove.ltcgHarvestingHeadroomRemaining).toBe(0);
  });

  it('taxes STCG at 20% plus 4% cess', () => {
    const mockReport: PersonTaxReport = {
      ownerId: 'Person 2',
      ownerName: 'Person 2',
      financialYear: 'FY 2026-27',
      summary: {
        equitySTCG: 30000,
        equityLTCG: 0,
        debtSpecifiedSTCG: 0,
        debtSpecifiedLTCG: 0,
        debtUnspecifiedSTCG: 0,
        debtUnspecifiedLTCG: 0,
        intradayPnL: 0,
        dividends: 0,
        buybackPnL: 0,
        totalRealizedPnL: 30000,
      },
      charges: {
        exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
        brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
      },
      trades: [],
    };

    const res = calculatePersonTaxLiability(mockReport, {
      personId: 'Person 2',
      approximateIncome: 1500000,
      slabRate: 0.30,
      regime: 'new',
    });

    expect(res.taxOnEquitySTCG).toBe(6000); // 30,000 * 20%
    expect(res.cessAmount).toBe(240); // 6,000 * 4%
    expect(res.totalTaxPayable).toBe(6240);
  });

  it('taxes specified debt mutual funds under Section 50AA at slab rate', () => {
    const mockReport: PersonTaxReport = {
      ownerId: 'Person 3',
      ownerName: 'Person 3',
      financialYear: 'FY 2026-27',
      summary: {
        equitySTCG: 0,
        equityLTCG: 0,
        debtSpecifiedSTCG: 50000,
        debtSpecifiedLTCG: 20000, // deemed STCG under Sec 50AA
        debtUnspecifiedSTCG: 0,
        debtUnspecifiedLTCG: 0,
        intradayPnL: 0,
        dividends: 0,
        buybackPnL: 0,
        totalRealizedPnL: 70000,
      },
      charges: {
        exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
        brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
      },
      trades: [],
    };

    const res = calculatePersonTaxLiability(mockReport, {
      personId: 'Person 3',
      approximateIncome: 2000000,
      slabRate: 0.30,
      regime: 'new',
    });

    // 70,000 * 30% = 21,000; with 4% cess = 21,840
    expect(res.taxOnDebtSTCG).toBe(21000);
    expect(res.totalTaxPayable).toBe(21840);
  });

  it('calculates broker comparison with Zerodha and potential savings', () => {
    const mockReport: PersonTaxReport = {
      ownerId: 'Abhinav',
      ownerName: 'Abhinav Rai',
      financialYear: 'FY 2026-27',
      summary: {
        equitySTCG: 29800.81,
        equityLTCG: 15504.25,
        debtSpecifiedSTCG: 0,
        debtSpecifiedLTCG: 0,
        debtUnspecifiedSTCG: 0,
        debtUnspecifiedLTCG: 0,
        intradayPnL: 0,
        dividends: 0,
        buybackPnL: 0,
        totalRealizedPnL: 45305.06,
      },
      charges: {
        exchangeCharges: 22.96,
        sebiCharges: 0.64,
        stt: 141,
        stampDuty: 75,
        ipftCharges: 0,
        brokerage: 590.18,
        cdslDpCharges: 129.5,
        growwDpCharges: 495,
        pledgeCharges: 20,
        unpledgeCharges: 40,
        gst: 233.8,
        totalCharges: 1748.08,
      },
      trades: Array(62).fill({
        id: '1', name: 'Stock', tradeType: 'long_term', assetType: 'stock',
        quantity: 1, buyDate: '2020-01-01', buyPrice: 100, buyValue: 100,
        sellDate: '2026-11-01', sellPrice: 150, sellValue: 150, realizedPnL: 50,
      }),
    };

    const res = calculatePersonTaxLiability(mockReport, {
      personId: 'Abhinav',
      approximateIncome: 1500000,
      slabRate: 0.30,
      regime: 'new',
    });

    // Zerodha delivery brokerage is 0
    expect(res.zerodhaComparison.zerodhaBrokerage).toBe(0);
    // Zerodha AMC is ₹354 (₹300 + 18% GST)
    expect(res.zerodhaComparison.zerodhaAmc).toBe(354);
    // Potential savings factoring in ₹354 AMC
    expect(res.zerodhaComparison.potentialSavings).toBeGreaterThan(350);
    expect(res.zerodhaComparison.recommendation).toContain('Zerodha');
    expect(res.zerodhaComparison.recommendation).toContain('300/yr Demat AMC');
  });

  it('advises staying on Groww when trading volume is low and Zerodha AMC outweighs savings', () => {
    const lowVolumeReport: PersonTaxReport = {
      ownerId: 'LowTrader',
      ownerName: 'Low Volume Trader',
      financialYear: 'FY 2026-27',
      summary: {
        equitySTCG: 5000,
        equityLTCG: 0,
        debtSpecifiedSTCG: 0,
        debtSpecifiedLTCG: 0,
        debtUnspecifiedSTCG: 0,
        debtUnspecifiedLTCG: 0,
        intradayPnL: 0,
        dividends: 0,
        buybackPnL: 0,
        totalRealizedPnL: 5000,
      },
      charges: {
        exchangeCharges: 5,
        sebiCharges: 0.1,
        stt: 20,
        stampDuty: 10,
        ipftCharges: 0,
        brokerage: 40, // Only ₹40 Groww brokerage!
        cdslDpCharges: 15,
        growwDpCharges: 0,
        pledgeCharges: 0,
        unpledgeCharges: 0,
        gst: 10,
        totalCharges: 100.1,
      },
      trades: [{
        id: '1', name: 'Stock', tradeType: 'short_term', assetType: 'stock',
        quantity: 1, buyDate: '2026-06-01', buyPrice: 100, buyValue: 100,
        sellDate: '2026-10-01', sellPrice: 150, sellValue: 150, realizedPnL: 50,
      }],
    };

    const res = calculatePersonTaxLiability(lowVolumeReport, {
      personId: 'LowTrader',
      approximateIncome: 800000,
      slabRate: 0.10,
      regime: 'new',
    });

    // On Zerodha: AMC alone is ₹354, which exceeds Groww total charges (₹100.10)
    expect(res.zerodhaComparison.zerodhaTotal).toBeGreaterThan(res.currentCharges.total);
    expect(res.zerodhaComparison.potentialSavings).toBe(0);
    expect(res.zerodhaComparison.recommendation).toContain('Groww is more cost-effective');
    expect(res.zerodhaComparison.recommendation).toContain('300/yr Demat AMC');
  });

  it('restricts LTCL from offsetting STCG under Section 70(3) and allows only STCL under Section 70(2)', () => {
    const mockReport: PersonTaxReport = {
      ownerId: 'Person 4',
      ownerName: 'Person 4',
      financialYear: 'FY 2026-27',
      summary: {
        equitySTCG: 20000,
        equityLTCG: 0,
        debtSpecifiedSTCG: 0,
        debtSpecifiedLTCG: 0,
        debtUnspecifiedSTCG: 0,
        debtUnspecifiedLTCG: 0,
        intradayPnL: 0,
        dividends: 0,
        buybackPnL: 0,
        totalRealizedPnL: 20000,
      },
      charges: {
        exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
        brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
      },
      trades: [],
    };

    const holdings = [
      {
        id: 'h1',
        ownerId: 'Person 4',
        name: 'TATA CONSULTANCY SERV LT', // Known 2021 holding -> long_term
        assetType: 'stock' as const,
        investedValue: 18000,
        currentValue: 12000,
        absoluteReturn: -6000,
        returnPercentage: -33.33,
      },
      {
        id: 'h2',
        ownerId: 'Person 4',
        name: 'NTPC GREEN ENERGY LIMITED', // Bought this FY -> short_term
        assetType: 'stock' as const,
        investedValue: 15000,
        currentValue: 11000,
        absoluteReturn: -4000,
        returnPercentage: -26.67,
      },
    ];

    const res = calculatePersonTaxLiability(
      mockReport,
      { personId: 'Person 4', approximateIncome: 1500000, slabRate: 0.30, regime: 'new' },
      holdings
    );

    // Total unrealized losses = 6,000 + 4,000 = 10,000
    expect(res.activeUnrealizedLosses).toBe(10000);
    // Long-Term loss = 6,000 (TCS held from 2021)
    expect(res.activeUnrealizedLongTermLosses).toBe(6000);
    // Short-Term loss = 4,000 (NTPC Green)
    expect(res.activeUnrealizedShortTermLosses).toBe(4000);

    // Under Sec 70(3), the 6,00,000 LTCL CANNOT offset STCG!
    // Only the 4,000 STCL can offset STCG:
    // Tax saved = 4,000 * 20% * 1.04 = 832 (NOT 10,000 * 20.8% = 2,080)
    expect(res.actionableLossHarvestingTaxSaved).toBeCloseTo(4000 * 0.20 * 1.04, 2);
  });

  it('strictly excludes debt and gold funds from Section 112A LTCG tax harvesting', () => {
    // 1. Unit tests for isEligibleEquityAsset
    const stockHolding: Holding = {
      id: 'h-stock',
      ownerId: 'User',
      name: 'Reliance Industries Ltd.',
      assetType: 'stock',
      investedValue: 100000,
      currentValue: 130000,
      absoluteReturn: 30000,
      returnPercentage: 30,
    };
    expect(isEligibleEquityAsset(stockHolding)).toBe(true);

    const equityMFHolding: Holding = {
      id: 'h-eq-mf',
      ownerId: 'User',
      name: 'Parag Parikh Flexi Cap Fund Direct Growth',
      assetType: 'mutual_fund',
      category: 'Equity: Flexi Cap',
      investedValue: 100000,
      currentValue: 140000,
      absoluteReturn: 40000,
      returnPercentage: 40,
    };
    expect(isEligibleEquityAsset(equityMFHolding)).toBe(true);

    const debtMFHolding: Holding = {
      id: 'h-debt-mf',
      ownerId: 'User',
      name: 'HDFC Short Term Debt Fund Direct Growth',
      assetType: 'mutual_fund',
      category: 'Debt: Short Duration',
      investedValue: 100000,
      currentValue: 110000,
      absoluteReturn: 10000,
      returnPercentage: 10,
    };
    expect(isEligibleEquityAsset(debtMFHolding)).toBe(false);

    const arbitrageHolding: Holding = {
      id: 'h-arbitrage',
      ownerId: 'User',
      name: 'Kotak Arbitrage Fund Direct Growth',
      assetType: 'mutual_fund',
      category: 'Hybrid: Arbitrage',
      investedValue: 50000,
      currentValue: 54000,
      absoluteReturn: 4000,
      returnPercentage: 8,
    };
    expect(isEligibleEquityAsset(arbitrageHolding)).toBe(false);

    const goldHolding: Holding = {
      id: 'h-gold',
      ownerId: 'User',
      name: 'Nippon India ETF Gold BeES',
      assetType: 'etf',
      category: 'Commodities: Gold',
      investedValue: 50000,
      currentValue: 65000,
      absoluteReturn: 15000,
      returnPercentage: 30,
    };
    expect(isEligibleEquityAsset(goldHolding)).toBe(false);

    // 2. Integration test in calculatePersonTaxLiability:
    // User has ₹50,000 headroom in ₹1.25L exemption (75k already used).
    // Holdings:
    // - Long-term equity stock (TCS): +₹30,000 gain -> ELIGIBLE
    // - Short-term equity stock (NTPC): +₹20,000 gain -> INELIGIBLE (Short-Term, Sec 111A)
    // - Long-term Debt MF: +₹15,000 gain -> INELIGIBLE (Sec 50AA)
    // - Long-term Gold ETF: +₹10,000 gain -> INELIGIBLE (Sec 112)
    const mockReport: PersonTaxReport = {
      ownerId: 'User',
      ownerName: 'User',
      financialYear: 'FY 2026-27',
      summary: {
        equitySTCG: 0,
        equityLTCG: 75000, // 1,25,000 - 75,000 = 50,000 headroom left
        debtSpecifiedSTCG: 0,
        debtSpecifiedLTCG: 0,
        debtUnspecifiedSTCG: 0,
        debtUnspecifiedLTCG: 0,
        goldSTCG: 0,
        goldLTCG: 0,
        intradayPnL: 0,
        dividends: 0,
        buybackPnL: 0,
        totalRealizedPnL: 75000,
      },
      charges: {
        exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
        brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
      },
      trades: [],
    };

    const activeHoldings: Holding[] = [
      {
        ...stockHolding,
        id: 'tcs',
        name: 'TATA CONSULTANCY SERV LT', // Long-term equity
        absoluteReturn: 30000,
      },
      {
        id: 'ntpc',
        ownerId: 'User',
        name: 'NTPC GREEN ENERGY LIMITED', // Short-term equity
        assetType: 'stock',
        investedValue: 50000,
        currentValue: 70000,
        absoluteReturn: 20000,
        returnPercentage: 40,
      },
      debtMFHolding,
      goldHolding,
    ];

    const res = calculatePersonTaxLiability(
      mockReport,
      { personId: 'User', approximateIncome: 1500000, slabRate: 0.30, regime: 'new' },
      activeHoldings
    );

    // Headroom is 50,000
    expect(res.ltcgHarvestingHeadroomRemaining).toBe(50000);
    // ONLY TCS (+30,000) is counted in activeUnrealizedGains for Section 112A harvesting!
    // NTPC (+20,000), Debt (+10,000), and Gold (+15,000) are all excluded!
    expect(res.activeUnrealizedGains).toBe(30000);
    expect(res.actionableHarvestingGainAmount).toBe(30000);

    // If an Equity Mutual Fund is present, it defaults to long_term and is included:
    const resWithEquityMF = calculatePersonTaxLiability(
      mockReport,
      { personId: 'User', approximateIncome: 1500000, slabRate: 0.30, regime: 'new' },
      [...activeHoldings, equityMFHolding] // Parag Parikh Flexi Cap (+40,000)
    );
    // Now activeUnrealizedGains = 30,000 (TCS) + 40,000 (Parag Parikh) = 70,000
    expect(resWithEquityMF.activeUnrealizedGains).toBe(70000);
    // Actionable gain is capped at headroom (50,000)
    expect(resWithEquityMF.actionableHarvestingGainAmount).toBe(50000);
  });

  it('defaults mutual fund holdings to long_term when date duration is not present, unless manually tagged', () => {
    const equityMF: Holding = {
      id: 'mf-1',
      ownerId: 'User',
      name: 'Parag Parikh Flexi Cap Fund Direct Growth',
      assetType: 'mutual_fund',
      investedValue: 100000,
      currentValue: 130000,
      absoluteReturn: 30000,
      returnPercentage: 30,
    };

    // No tag present -> defaults to long_term
    expect(getHoldingPeriodTag(equityMF)).toBe('long_term');

    // Manual user override tag to short_term -> respects user tag
    expect(getHoldingPeriodTag(equityMF, { 'mf-1': 'short_term' })).toBe('short_term');

    // Recent stock -> defaults to short_term
    const stock: Holding = {
      id: 'stock-recent',
      ownerId: 'User',
      name: 'Zomato Limited',
      assetType: 'stock',
      investedValue: 50000,
      currentValue: 60000,
      absoluteReturn: 10000,
      returnPercentage: 20,
    };
    expect(getHoldingPeriodTag(stock)).toBe('short_term');

    // Known 2021 stock -> long_term
    const stock2021: Holding = {
      id: 'stock-2021',
      ownerId: 'User',
      name: 'TATA CONSULTANCY SERV LT',
      assetType: 'stock',
      investedValue: 50000,
      currentValue: 60000,
      absoluteReturn: 10000,
      returnPercentage: 20,
    };
    expect(getHoldingPeriodTag(stock2021)).toBe('long_term');
  });

  it('correctly classifies and taxes Gold Mutual Funds/ETFs under Section 112 at 12.5% without consuming equity exemption', () => {
    const mockReport: PersonTaxReport = {
      ownerId: 'Akanksha',
      ownerName: 'Akanksha Rai',
      financialYear: 'FY 2026-27',
      summary: {
        equitySTCG: 4704.48,
        equityLTCG: 42991.12, // Pure Equity (Bandhan ELSS)
        goldSTCG: 0,
        goldLTCG: 75391.82,   // Axis Gold + HDFC Gold FoF
        debtSpecifiedSTCG: 46849.60,
        debtSpecifiedLTCG: 68291.86,
        debtUnspecifiedSTCG: 0,
        debtUnspecifiedLTCG: 0,
        intradayPnL: 0,
        dividends: 0,
        buybackPnL: 0,
        totalRealizedPnL: 238228.88,
      },
      charges: {
        exchangeCharges: 5.91, sebiCharges: 0.17, stt: 31, stampDuty: 18, ipftCharges: 0,
        brokerage: 215.61, cdslDpCharges: 13, growwDpCharges: 66, pledgeCharges: 0, unpledgeCharges: 0, gst: 54.18, totalCharges: 403.87,
      },
      trades: [],
    };

    // Case 1: Akanksha with detailed salary of ₹6,00,000 and ₹10,000 interest
    // Total taxable income = 5,35,000 + 1,15,141.46 + 75,391.82 + 42,991.12 + 4,704.48 = ₹7,73,228.88 <= ₹12L (Sec 87A eligible!)
    const res = calculatePersonTaxLiability(mockReport, {
      personId: 'Akanksha',
      annualSalary: 600000,
      standardDeduction: 75000,
      interestIncome: 10000,
      regime: 'new',
      approximateIncome: 535000,
      slabRate: 0.05,
    });

    // 1. Equity LTCG (₹42,991.12) is within the ₹1.25L exemption limit -> 0 tax
    expect(res.ltcgExempted).toBeCloseTo(42991.12, 1);
    expect(res.taxableEquityLTCG).toBe(0);
    expect(res.taxOnEquityLTCG).toBe(0);

    // 2. Gold LTCG (₹75,391.82) is taxed under Section 112 @ 12.5% WITHOUT exemption (87A cannot offset special-rate 112 gains)
    expect(res.goldLTCG).toBeCloseTo(75391.82, 1);
    expect(res.taxOnGoldLTCG).toBeCloseTo(75391.82 * 0.125, 2); // 9,423.98

    // 3. Equity STCG: 4,704.48 * 20% = 940.90 (87A cannot offset special-rate 111A gains)
    expect(res.taxOnEquitySTCG).toBeCloseTo(4704.48 * 0.20, 2);

    // 4. Net Taxable Normal Income: 6,00,000 - 75,000 + 10,000 = 5,35,000 (Total income 7.73L <= 12L -> 87A rebate eliminates normal slab tax!)
    expect(res.taxableNormalIncome).toBe(535000);
    expect(res.is87ARebateEligible).toBe(true);
    expect(res.slabRate).toBe(0.05);

    // 5. Debt STCG (Sec 50AA) is normal slab-rate income -> wiped out by Section 87A rebate when total income <= ₹12L!
    expect(res.taxOnDebtSTCG).toBe(0);

    // 6. Total tax before cess = 940.90 (Equity STCG) + 9423.98 (Gold LTCG) = 10,364.88
    expect(res.totalTaxBeforeCess).toBeCloseTo(940.90 + 9423.98, 1);
    expect(res.totalTaxPayable).toBeCloseTo((940.90 + 9423.98) * 1.04, 1);

    // Case 2: When Salary is ₹15,00,000 (Net = ₹14,25,000 > ₹12L), NO 87A rebate applies and Debt STCG is taxed at 15% (12L-16L slab)
    const highSalRes = calculatePersonTaxLiability(mockReport, {
      personId: 'Akanksha',
      annualSalary: 1500000,
      standardDeduction: 75000,
      interestIncome: 10000,
      regime: 'new',
      approximateIncome: 1435000,
      slabRate: 0.15,
    });
    expect(highSalRes.is87ARebateEligible).toBe(false);
    expect(highSalRes.taxOnDebtSTCG).toBeCloseTo(115141.46 * 0.15, 2);
  });

  describe('Unexhausted Basic Exemption Limit Shortfall Adjustment (Sec 112, 112A, 111A)', () => {
    it('results in ₹0 tax for zero-salary resident with Gold LTCG & Debt gains below BEL (Mamta Rai case)', () => {
      const mamtaReport: PersonTaxReport = {
        ownerId: 'Mamta Rai',
        ownerName: 'Mamta Rai',
        financialYear: 'FY 2026-27',
        summary: {
          equitySTCG: 0,
          equityLTCG: 0,
          goldSTCG: 0,
          goldLTCG: 31998.47,
          debtSpecifiedSTCG: 43489.46,
          debtSpecifiedLTCG: 68291.86, // total debt = 1,11,781.32
          debtUnspecifiedSTCG: 0,
          debtUnspecifiedLTCG: 0,
          intradayPnL: 0,
          dividends: 0,
          buybackPnL: 0,
          totalRealizedPnL: 143779.79,
        },
        charges: {
          exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
          brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
        },
        trades: [],
      };

      const res = calculatePersonTaxLiability(mamtaReport, {
        personId: 'Mamta Rai',
        annualSalary: 0,
        standardDeduction: 0,
        interestIncome: 0,
        regime: 'new',
        approximateIncome: 0,
        slabRate: 0,
      });

      // BEL under FY 2026-27 is ₹4,00,000 (or at least ₹3,00,000)
      expect(res.basicExemptionLimit).toBe(400000);
      // Debt gains of ₹1,11,781.32 are within BEL -> Tax on debt = ₹0
      expect(res.taxableDebtSTCG).toBe(0);
      expect(res.taxOnDebtSTCG).toBe(0);

      // Unexhausted BEL = 4,00,000 - 1,11,781.32 = 2,88,218.68
      expect(res.unexhaustedBasicExemption).toBeCloseTo(400000 - 111781.32, 2);

      // Section 112(1) Proviso: Gold LTCG is completely absorbed by unexhausted BEL
      expect(res.goldLTCGAbsorbedByBEL).toBeCloseTo(31998.47, 2);
      expect(res.taxableGoldLTCG).toBe(0);
      expect(res.taxOnGoldLTCG).toBe(0);

      // Total tax payable is ₹0.00!
      expect(res.totalTaxPayable).toBe(0);
    });

    it('calculates ₹0 tax for Mamta Rai even if approximateIncome had stale default of ₹15L when slabRate is 0%', () => {
      const mamtaReport: PersonTaxReport = {
        ownerId: 'Mamta Rai',
        ownerName: 'Mamta Rai',
        financialYear: 'FY 2026-27',
        summary: {
          equitySTCG: 0,
          equityLTCG: 0,
          goldSTCG: 0,
          goldLTCG: 31998.47,
          debtSpecifiedSTCG: 43489.46,
          debtSpecifiedLTCG: 68291.86,
          debtUnspecifiedSTCG: 0,
          debtUnspecifiedLTCG: 0,
          intradayPnL: 0,
          dividends: 0,
          buybackPnL: 0,
          totalRealizedPnL: 143779.79,
        },
        charges: {
          exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
          brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
        },
        trades: [],
      };

      const res = calculatePersonTaxLiability(mamtaReport, {
        personId: 'Mamta Rai',
        slabRate: 0,
        approximateIncome: 1500000, // stale default from localStorage before user set 0% rate
        regime: 'new',
      });

      expect(res.taxableNormalIncome).toBe(0);
      expect(res.taxOnDebtSTCG).toBe(0);
      expect(res.goldLTCGAbsorbedByBEL).toBeCloseTo(31998.47, 2);
      expect(res.taxableGoldLTCG).toBe(0);
      expect(res.taxOnGoldLTCG).toBe(0);
      expect(res.totalTaxPayable).toBe(0);
    });

    it('calculates exact tax for zero salary with ₹6 Lakh Gold LTCG under FY 2026-27 New Regime', () => {
      // Scenario from prompt: Zero salary, ₹6L gold LTCG held >24 months
      // Basic Exemption = ₹4,00,000
      // Taxable Gold LTCG = ₹2,00,000
      // Tax @ 12.5% = ₹25,000 + 4% cess (₹1,000) = ₹26,000
      const goldReport: PersonTaxReport = {
        ownerId: 'Gold Investor',
        ownerName: 'Gold Investor',
        financialYear: 'FY 2026-27',
        summary: {
          equitySTCG: 0,
          equityLTCG: 0,
          goldSTCG: 0,
          goldLTCG: 600000,
          debtSpecifiedSTCG: 0,
          debtSpecifiedLTCG: 0,
          debtUnspecifiedSTCG: 0,
          debtUnspecifiedLTCG: 0,
          intradayPnL: 0,
          dividends: 0,
          buybackPnL: 0,
          totalRealizedPnL: 600000,
        },
        charges: {
          exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
          brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
        },
        trades: [],
      };

      const res = calculatePersonTaxLiability(goldReport, {
        personId: 'Gold Investor',
        annualSalary: 0,
        standardDeduction: 0,
        interestIncome: 0,
        regime: 'new',
        approximateIncome: 0,
        slabRate: 0,
      });

      expect(res.basicExemptionLimit).toBe(400000);
      expect(res.unexhaustedBasicExemption).toBe(400000);
      expect(res.goldLTCGAbsorbedByBEL).toBe(400000);
      expect(res.taxableGoldLTCG).toBe(200000);
      expect(res.taxOnGoldLTCG).toBe(25000);
      expect(res.cessAmount).toBe(1000);
      expect(res.totalTaxPayable).toBe(26000);
    });

    it('calculates zero tax for ₹1 Lakh STCG + ₹1 Lakh LTCG with zero salary (User Scenario C)', () => {
      const comboReport: PersonTaxReport = {
        ownerId: 'Combo Investor',
        ownerName: 'Combo Investor',
        financialYear: 'FY 2026-27',
        summary: {
          equitySTCG: 100000,
          equityLTCG: 100000,
          goldSTCG: 0,
          goldLTCG: 0,
          debtSpecifiedSTCG: 0,
          debtSpecifiedLTCG: 0,
          debtUnspecifiedSTCG: 0,
          debtUnspecifiedLTCG: 0,
          intradayPnL: 0,
          dividends: 0,
          buybackPnL: 0,
          totalRealizedPnL: 200000,
        },
        charges: {
          exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
          brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
        },
        trades: [],
      };

      const res = calculatePersonTaxLiability(comboReport, {
        personId: 'Combo Investor',
        annualSalary: 0,
        standardDeduction: 0,
        interestIncome: 0,
        regime: 'new',
        approximateIncome: 0,
        slabRate: 0,
      });

      // Equity LTCG is within ₹1.25L exemption -> 0 tax
      expect(res.taxOnEquityLTCG).toBe(0);
      // Equity STCG is ₹1,00,000, absorbed by BEL (4,00,000) under Section 111A(1) Proviso
      expect(res.equitySTCGAbsorbedByBEL).toBe(100000);
      expect(res.taxableEquitySTCG).toBe(0);
      expect(res.taxOnEquitySTCG).toBe(0);
      expect(res.totalTaxPayable).toBe(0);
    });

    it('accumulates multiple SIP/sell lots of the same mutual fund into one summary entry', () => {
      const sipLots: TradeTransaction[] = Array.from({ length: 12 }, (_, i) => {
        const month = String(i + 1).padStart(2, '0');
        return {
          id: `lot-${i + 1}`,
          name: 'Parag Parikh Flexi Cap Fund Direct Growth',
          isin: '122639',
          category: 'Equity',
          tradeType: i < 8 ? 'long_term' : 'short_term',
          assetType: 'mutual_fund',
          quantity: 10,
          buyDate: `2025-${month}-10`,
          buyPrice: 70 + i,
          buyValue: (70 + i) * 10,
          sellDate: '2026-11-15',
          sellPrice: 90,
          sellValue: 900,
          realizedPnL: 900 - (70 + i) * 10,
          returnPercentage: ((90 - (70 + i)) / (70 + i)) * 100,
        };
      });

      const stockTrade: TradeTransaction = {
        id: 'stock-1',
        name: 'YES BANK',
        isin: 'INE528G01035',
        category: 'Equity',
        tradeType: 'long_term',
        assetType: 'stock',
        quantity: 100,
        buyDate: '2023-05-01',
        buyPrice: 15,
        buyValue: 1500,
        sellDate: '2026-12-01',
        sellPrice: 25,
        sellValue: 2500,
        realizedPnL: 1000,
        returnPercentage: 66.67,
      };

      const grouped = aggregateRealizedTrades([...sipLots, stockTrade]);
      expect(grouped.length).toBe(2);

      // Sorted by latest sellDate desc: YES BANK (2026-12-01), then Parag Parikh (2026-11-15)
      expect(grouped[0].name).toBe('YES BANK');
      expect(grouped[0].lots.length).toBe(1);

      const mfGroup = grouped[1];
      expect(mfGroup.name).toBe('Parag Parikh Flexi Cap Fund Direct Growth');
      expect(mfGroup.lots.length).toBe(12);
      expect(mfGroup.totalQuantity).toBe(120);
      // Sum of (70..81)*10 = 12 * 75.5 * 10 = 9060
      expect(mfGroup.totalBuyValue).toBe(9060);
      expect(mfGroup.totalSellValue).toBe(10800);
      expect(mfGroup.totalRealizedPnL).toBe(1740);
      expect(mfGroup.returnPercentage).toBeCloseTo((1740 / 9060) * 100, 4);
      expect(mfGroup.hasLongTerm).toBe(true);
      expect(mfGroup.hasShortTerm).toBe(true);
      expect(mfGroup.earliestBuyDate).toBe('2025-01-10');
      expect(mfGroup.latestSellDate).toBe('2026-11-15');
    });

    it('computes progressive FY 2026-27 slab tax when salary is ₹0 and Debt STCG exceeds ₹12L', () => {
      const debtReport: PersonTaxReport = {
        ownerId: 'DebtInvestor',
        ownerName: 'Debt Investor',
        financialYear: 'FY 2026-27',
        summary: {
          equitySTCG: 0,
          equityLTCG: 0,
          goldSTCG: 0,
          goldLTCG: 0,
          debtSpecifiedSTCG: 1500000, // ₹15L Debt STCG -> exceeds ₹12L 87A rebate limit
          debtSpecifiedLTCG: 0,
          debtUnspecifiedSTCG: 0,
          debtUnspecifiedLTCG: 0,
          intradayPnL: 0,
          dividends: 0,
          buybackPnL: 0,
          totalRealizedPnL: 1500000,
        },
        charges: {
          exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
          brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
        },
        trades: [],
      };

      const res = calculatePersonTaxLiability(debtReport, {
        personId: 'DebtInvestor',
        annualSalary: 0,
        interestIncome: 0,
        regime: 'new',
        approximateIncome: 0,
        slabRate: 0,
      });

      // Progressive FY 2026-27 tax on ₹15L:
      // 0-4L: 0, 4-8L: 20,000, 8-12L: 40,000, 12-15L: 45,000 => ₹1,05,000 + 4% cess = ₹1,09,200
      expect(computeProgressiveSlabTax(1500000, 'new', 'FY 2026-27')).toBe(105000);
      expect(res.is87ARebateEligible).toBe(false);
      expect(res.taxOnDebtSTCG).toBe(105000);
      expect(res.totalTaxPayable).toBe(109200);
    });

    it('applies Section 70 intra-head loss set-off (STCL offsets STCG & LTCG; LTCL offsets only LTCG) and optimal BEL order', () => {
      const lossOffsetReport: PersonTaxReport = {
        ownerId: 'LossTester',
        ownerName: 'Loss Tester',
        financialYear: 'FY 2026-27',
        summary: {
          equitySTCG: 200000,
          equityLTCG: 150000,
          goldSTCG: 0,
          goldLTCG: 100000,
          debtSpecifiedSTCG: -50000, // STCL of ₹50k -> should offset 20% Equity STCG first!
          debtSpecifiedLTCG: 0,
          debtUnspecifiedSTCG: 0,
          debtUnspecifiedLTCG: 0,
          intradayPnL: 0,
          dividends: 0,
          buybackPnL: 0,
          totalRealizedPnL: 400000,
        },
        charges: {
          exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
          brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
        },
        trades: [],
      };

      const res = calculatePersonTaxLiability(lossOffsetReport, {
        personId: 'LossTester',
        annualSalary: 2500000,
        standardDeduction: 75000,
        regime: 'new',
        approximateIncome: 2425000,
        slabRate: 0.30,
      });

      // STCL ₹50k offsets Debt? No, when slabRate 30% > 20%, netDebtSTCG is 0 anyway, so STCL offsets Equity STCG (200k - 50k = 150k)!
      expect(res.taxableEquitySTCG).toBe(150000);
      expect(res.taxOnEquitySTCG).toBe(30000);
      expect(res.taxOnGoldLTCG).toBe(12500);
      expect(res.taxOnEquityLTCG).toBe(25000 * 0.125); // 3125
      expect(res.carryForwardSTCL).toBe(0);

      // Verify LTCL does NOT offset STCG (carries forward instead)
      const ltclOnlyReport: PersonTaxReport = {
        ...lossOffsetReport,
        summary: {
          ...lossOffsetReport.summary,
          equitySTCG: 100000,
          equityLTCG: -60000,
          goldLTCG: 0,
          debtSpecifiedSTCG: 0,
          totalRealizedPnL: 40000,
        },
      };
      const resLtcl = calculatePersonTaxLiability(ltclOnlyReport, {
        personId: 'LossTester',
        annualSalary: 2500000,
        standardDeduction: 75000,
        regime: 'new',
        approximateIncome: 2425000,
        slabRate: 0.30,
      });
      expect(resLtcl.taxOnEquitySTCG).toBe(20000); // LTCL cannot reduce STCG
      expect(resLtcl.carryForwardLTCL).toBe(60000);
    });

    it('deducts advanceTaxPaid into netTaxPayable and computes refundDue when overpaid', () => {
      const report: PersonTaxReport = {
        ownerId: 'TaxPayer',
        ownerName: 'Tax Payer',
        financialYear: 'FY 2026-27',
        summary: {
          equitySTCG: 30000, // 20% + 4% cess = ₹6,240
          equityLTCG: 0,
          debtSpecifiedSTCG: 0,
          debtSpecifiedLTCG: 0,
          debtUnspecifiedSTCG: 0,
          debtUnspecifiedLTCG: 0,
          intradayPnL: 0,
          dividends: 0,
          buybackPnL: 0,
          totalRealizedPnL: 30000,
        },
        charges: {
          exchangeCharges: 0, sebiCharges: 0, stt: 0, stampDuty: 0, ipftCharges: 0,
          brokerage: 0, cdslDpCharges: 0, growwDpCharges: 0, pledgeCharges: 0, unpledgeCharges: 0, gst: 0, totalCharges: 0,
        },
        trades: [],
      };

      const partial = calculatePersonTaxLiability(report, {
        personId: 'TaxPayer',
        approximateIncome: 2500000,
        slabRate: 0.30,
        regime: 'new',
        advanceTaxPaid: 4000,
      });
      expect(partial.totalTaxPayable).toBe(6240);
      expect(partial.advanceTaxPaid).toBe(4000);
      expect(partial.netTaxPayable).toBe(2240);
      expect(partial.refundDue).toBe(0);

      const overpaid = calculatePersonTaxLiability(report, {
        personId: 'TaxPayer',
        approximateIncome: 2500000,
        slabRate: 0.30,
        regime: 'new',
        advanceTaxPaid: 8000,
      });
      expect(overpaid.totalTaxPayable).toBe(6240);
      expect(overpaid.netTaxPayable).toBe(0);
      expect(overpaid.refundDue).toBe(1760);

      const family = combineFamilyTaxLiability([partial, overpaid]);
      expect(family.totalTaxPayable).toBe(12480);
      expect(family.totalAdvanceTaxPaid).toBe(12000);
      expect(family.totalNetTaxPayable).toBe(2240);
      expect(family.totalRefundDue).toBe(1760);
    });
  });
});
