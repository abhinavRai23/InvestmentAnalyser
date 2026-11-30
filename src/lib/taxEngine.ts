import { PersonTaxReport, TaxSlabConfig, Holding } from './types';
import { classifyHolding } from './taxonomy';

export const LTCG_EQUITY_EXEMPTION_LIMIT = 125000; // ₹1.25 Lakh per financial year (Budget 2024, Sec 112A)
export const STCG_EQUITY_TAX_RATE = 0.20; // 20% (Budget 2024, Sec 111A, effective July 23, 2024)
export const LTCG_EQUITY_TAX_RATE = 0.125; // 12.5% (Budget 2024, Sec 112A, effective July 23, 2024)
export const CESS_RATE = 0.04; // 4% Health & Education Cess

export interface TaxLiabilityBreakdown {
  // Income & Slab
  approximateIncome: number;
  slabRate: number;
  regime: 'new' | 'old';
  annualSalary?: number;
  interestIncome?: number;
  otherIncome?: number;
  standardDeduction?: number;
  taxableNormalIncome?: number;
  is87ARebateEligible?: boolean;

  // Basic Exemption Limit (BEL) & Unexhausted Adjustment (Sec 112/112A/111A Provisos)
  basicExemptionLimit: number;
  unexhaustedBasicExemption: number;
  unexhaustedBasicExemptionRemaining: number;
  goldLTCGAbsorbedByBEL: number;
  goldSTCGAbsorbedByBEL?: number;
  equityLTCGAbsorbedByBEL: number;
  equitySTCGAbsorbedByBEL: number;
  taxableGoldLTCG: number;
  taxableGoldSTCG?: number;
  taxableEquitySTCG: number;
  taxableDebtSTCG: number;

  // Realized gains
  equitySTCG: number;
  equityLTCG: number;
  goldSTCG: number;
  goldLTCG: number;
  debtSpecifiedSTCG: number;
  debtSpecifiedLTCG: number;
  debtUnspecifiedSTCG: number;
  debtUnspecifiedLTCG: number;
  intradayPnL: number;
  dividends: number;
  totalRealizedGains: number;

  // LTCG Exemption & Harvesting
  ltcgExemptionLimit: number;
  ltcgExempted: number;
  taxableEquityLTCG: number;
  ltcgHarvestingHeadroomRemaining: number;
  ltcgUtilizationPercentage: number;

  // Potential harvesting from active holdings
  activeUnrealizedGains: number;
  activeUnrealizedLosses: number;
  activeUnrealizedShortTermLosses: number; // Eligible to offset STCG under Sec 70(2)
  activeUnrealizedLongTermLosses: number; // Ineligible to offset STCG under Sec 70(3)
  actionableHarvestingGainAmount: number; // Potential tax-free gain to harvest before March 31
  actionableLossHarvestingTaxSaved: number; // Potential 20% tax saved by booking unrealized short-term losses

  // Tax calculations
  taxOnEquitySTCG: number;
  taxOnEquityLTCG: number;
  taxOnGoldSTCG: number;
  taxOnGoldLTCG: number;
  taxOnDebtSTCG: number;
  taxOnDebtLTCG: number;
  taxOnIntraday: number;
  taxOnDividends: number;
  totalTaxBeforeCess: number;
  cessAmount: number;
  totalTaxPayable: number;

  // Broker charges & Zerodha comparison
  currentCharges: {
    brokerage: number;
    dpCharges: number;
    stt: number;
    exchangeCharges: number;
    stampDuty: number;
    sebiCharges: number;
    gst: number;
    otherCharges: number;
    total: number;
  };
  zerodhaComparison: {
    zerodhaBrokerage: number; // 0 for equity delivery!
    zerodhaAmc: number; // ₹300/yr + 18% GST = ₹354 Demat AMC (Groww is ₹0)
    zerodhaDpCharges: number; // ₹15.93 per distinct scrip sell day
    zerodhaRegulatoryCharges: number; // STT, exchange, stamp duty
    zerodhaGst: number;
    zerodhaTotal: number;
    potentialSavings: number;
    savingsPercentage: number;
    recommendation: string;
  };
}

export const DEFAULT_BEL_NEW_REGIME = 300000; // ₹3 Lakh under Section 115BAC (Finance Act 2024)
export const FY27_BEL_NEW_REGIME = 400000;    // ₹4 Lakh under FY 2026-27 rules
export const DEFAULT_BEL_OLD_REGIME = 250000; // ₹2.5 Lakh for individuals < 60 years

export function getBasicExemptionLimit(
  regime: 'new' | 'old' = 'new',
  financialYear: string = 'FY 2026-27',
  customBEL?: number
): number {
  if (customBEL && customBEL > 0) return customBEL;
  if (regime === 'new') {
    return financialYear.includes('2026') || financialYear.includes('26') ? FY27_BEL_NEW_REGIME : DEFAULT_BEL_NEW_REGIME;
  }
  return DEFAULT_BEL_OLD_REGIME;
}

export function getSlabRateFromIncome(
  income: number,
  regime: 'new' | 'old' = 'new',
  financialYear: string = 'FY 2026-27'
): number {
  if (regime === 'new') {
    const bel = getBasicExemptionLimit('new', financialYear);
    if (income <= bel) return 0;
    if (income <= 700000) return 0.05; // 87A rebate applies if total taxable income <= 7L
    if (income <= 1000000) return 0.10;
    if (income <= 1200000) return 0.15;
    if (income <= 1500000) return 0.20;
    return 0.30;
  } else {
    // Old Tax Regime
    if (income <= 250000) return 0;
    if (income <= 500000) return 0.05;
    if (income <= 1000000) return 0.20;
    return 0.30;
  }
}

export const KNOWN_LONG_TERM_NAMES = [
  'yes bank',
  'indian rail tour corp',
  'irctc',
  'tata chemicals',
  'tata consultancy',
  'tcs',
  'avenue supermarts',
  'dmart',
  'borosil renewables',
  'hindustan unilever',
  'hul',
  'indraprastha gas',
  'igl',
  'life insura corp',
  'lic',
];

export function getHoldingPeriodTag(
  holding: Holding,
  tags: Record<string, 'short_term' | 'long_term'> = {}
): 'short_term' | 'long_term' {
  if (tags[holding.id]) return tags[holding.id];
  const nameLower = holding.name.toLowerCase().trim();
  if (tags[nameLower]) return tags[nameLower];
  if (holding.isin && tags[holding.isin.toLowerCase()]) return tags[holding.isin.toLowerCase()];

  // Check if it matches known 2021 holdings identified by user
  if (KNOWN_LONG_TERM_NAMES.some(n => nameLower.includes(n))) {
    return 'long_term';
  }

  // Mutual fund statements do not contain purchase date / holding duration.
  // Mutual funds are typically held long-term (> 1 year), so default to 'long_term'
  // when purchase date is not present, unless explicitly tagged by user.
  if (holding.assetType === 'mutual_fund') {
    return 'long_term';
  }

  // Default to short_term if bought recently / in this FY or unspecified
  return 'short_term';
}

/**
 * Under Section 112A of the Income-tax Act, 1961:
 * The ₹1,25,000 LTCG tax-free exemption limit applies STRICTLY to:
 * 1. Listed equity shares
 * 2. Units of equity-oriented mutual funds (holding >= 65% in domestic equities)
 * 3. Units of equity ETFs
 *
 * It does NOT apply to:
 * - Debt mutual funds (Sec 50AA deemed STCG taxed at slab rate, or non-equity Sec 112)
 * - Gold funds / Gold ETFs / Silver ETFs / SGBs (Sec 112 @ 12.5% non-equity)
 * - Fixed Deposits / Cash / PF / Other non-equity assets
 */
export function isEligibleEquityAsset(holding: Holding): boolean {
  if (holding.assetType === 'stock') return true;
  if (
    holding.assetType === 'gold' ||
    holding.assetType === 'silver' ||
    holding.assetType === 'sgb' ||
    holding.assetType === 'debt' ||
    holding.assetType === 'pf' ||
    holding.assetType === 'other'
  ) {
    return false;
  }

  if (
    holding.strategicAssetClass === 'Debt Mutual Funds' ||
    holding.strategicAssetClass === 'Gold' ||
    holding.strategicAssetClass === 'Silver' ||
    holding.strategicAssetClass === 'Fixed Deposits' ||
    holding.strategicAssetClass === 'Savings & Cash' ||
    holding.strategicAssetClass === 'Provident & Pension Funds'
  ) {
    return false;
  }

  const nameLower = holding.name.toLowerCase();
  const catLower = (holding.category || '').toLowerCase();
  const subCatLower = (holding.subCategory || '').toLowerCase();

  // Exclude Gold / Silver / Commodities
  if (nameLower.includes('gold') || catLower.includes('gold') || subCatLower.includes('gold')) return false;
  if (nameLower.includes('silver') || catLower.includes('silver') || subCatLower.includes('silver')) return false;
  if (nameLower.includes('sgb') || nameLower.includes('sovereign gold')) return false;

  // Exclude Debt / Liquid / Arbitrage / Gilt / Duration / Money Market / Conservative Hybrid
  if (
    catLower.includes('debt') ||
    subCatLower.includes('debt') ||
    catLower.includes('liquid') ||
    subCatLower.includes('liquid') ||
    catLower.includes('arbitrage') ||
    subCatLower.includes('arbitrage') ||
    catLower.includes('gilt') ||
    subCatLower.includes('gilt') ||
    catLower.includes('duration') ||
    subCatLower.includes('duration') ||
    catLower.includes('overnight') ||
    subCatLower.includes('overnight') ||
    catLower.includes('money market') ||
    subCatLower.includes('money market') ||
    catLower.includes('conservative hybrid') ||
    subCatLower.includes('conservative hybrid') ||
    nameLower.includes('arbitrage') ||
    nameLower.includes('liquid') ||
    nameLower.includes('gilt') ||
    nameLower.includes('overnight') ||
    nameLower.includes('floating rate') ||
    nameLower.includes('conservative hybrid')
  ) {
    return false;
  }

  // Fallback to taxonomy classifier
  const classification = classifyHolding({
    name: holding.name,
    category: holding.category,
    subCategory: holding.subCategory,
    assetType: holding.assetType,
  });

  return classification.strategicAssetClass === 'Equity';
}

export function calculatePersonTaxLiability(
  report: PersonTaxReport | null | undefined,
  slabConfig: TaxSlabConfig | null | undefined,
  activeHoldings: Holding[] = [],
  holdingPeriodTags: Record<string, 'short_term' | 'long_term'> = {}
): TaxLiabilityBreakdown {
  const regime = slabConfig?.regime ?? 'new';
  const annualSalary = slabConfig?.annualSalary ?? 0;
  const interestIncome = slabConfig?.interestIncome ?? 0;
  const otherIncome = slabConfig?.otherIncome ?? 0;
  const defaultStandardDeduction = annualSalary > 0 ? (regime === 'old' ? 50000 : 75000) : 0;
  const standardDeduction = slabConfig?.standardDeduction ?? defaultStandardDeduction;
  const deductions80C = slabConfig?.deductions80C ?? 0;
  const deductions80D = slabConfig?.deductions80D ?? 0;

  const financialYear = report?.financialYear || 'FY 2026-27';
  const basicExemptionLimit = getBasicExemptionLimit(regime, financialYear, slabConfig?.basicExemptionLimit);

  let taxableNormalIncome = 0;
  if (slabConfig?.annualSalary !== undefined || slabConfig?.interestIncome !== undefined || slabConfig?.otherIncome !== undefined) {
    const sal = slabConfig.annualSalary || 0;
    const stdDed = slabConfig.standardDeduction ?? (sal > 0 ? (regime === 'old' ? 50000 : 75000) : 0);
    const netSal = Math.max(0, sal - stdDed);
    const intr = slabConfig.interestIncome || 0;
    const oth = slabConfig.otherIncome || 0;
    const d80c = slabConfig.deductions80C || 0;
    const d80d = slabConfig.deductions80D || 0;
    const deds = regime === 'old' ? d80c + d80d : 0;
    taxableNormalIncome = Math.max(0, netSal + intr + oth - deds);
  } else if (slabConfig?.slabRate === 0) {
    // If user explicitly configured 0% marginal slab rate and gave no salary, normal income is ₹0
    taxableNormalIncome = 0;
  } else if (slabConfig?.approximateIncome !== undefined) {
    taxableNormalIncome = slabConfig.approximateIncome;
  } else {
    taxableNormalIncome = 1500000;
  }

  // Guard: A taxpayer with 0% slab rate cannot have normal income exceeding basic exemption limit
  if (slabConfig?.slabRate === 0 && taxableNormalIncome > basicExemptionLimit) {
    taxableNormalIncome = 0;
  }

  const approximateIncome = taxableNormalIncome;
  const slabRate = slabConfig?.slabRate ?? getSlabRateFromIncome(approximateIncome, regime, financialYear);
  const is87ARebateEligible = regime === 'new' ? taxableNormalIncome <= 700000 : taxableNormalIncome <= 500000;

  const equitySTCG = report?.summary.equitySTCG ?? 0;
  const equityLTCG = report?.summary.equityLTCG ?? 0;
  const goldSTCG = report?.summary.goldSTCG ?? 0;
  const goldLTCG = report?.summary.goldLTCG ?? 0;
  const debtSpecifiedSTCG = report?.summary.debtSpecifiedSTCG ?? 0;
  const debtSpecifiedLTCG = report?.summary.debtSpecifiedLTCG ?? 0;
  const debtUnspecifiedSTCG = report?.summary.debtUnspecifiedSTCG ?? 0;
  const debtUnspecifiedLTCG = report?.summary.debtUnspecifiedLTCG ?? 0;
  const intradayPnL = report?.summary.intradayPnL ?? 0;
  const dividends = report?.summary.dividends ?? 0;

  const totalRealizedGains =
    equitySTCG +
    equityLTCG +
    goldSTCG +
    goldLTCG +
    debtSpecifiedSTCG +
    debtSpecifiedLTCG +
    debtUnspecifiedSTCG +
    debtUnspecifiedLTCG +
    intradayPnL;

  // LTCG Exemption (Sec 112A: ₹1.25 Lakh per financial year for equity)
  const ltcgExempted = Math.min(Math.max(0, equityLTCG), LTCG_EQUITY_EXEMPTION_LIMIT);
  const ltcgHarvestingHeadroomRemaining = Math.max(0, LTCG_EQUITY_EXEMPTION_LIMIT - Math.max(0, equityLTCG));
  const ltcgUtilizationPercentage = Math.min(100, Math.max(0, (equityLTCG / LTCG_EQUITY_EXEMPTION_LIMIT) * 100));

  // Active holdings analysis for potential tax harvesting
  let activeUnrealizedGains = 0;
  let activeUnrealizedLosses = 0;
  let activeUnrealizedShortTermLosses = 0;
  let activeUnrealizedLongTermLosses = 0;

  for (const h of activeHoldings) {
    const isEquity = isEligibleEquityAsset(h);
    const periodTag = getHoldingPeriodTag(h, holdingPeriodTags);

    if (h.absoluteReturn > 0) {
      // Under Section 112A, tax-free gain harvesting applies EXCLUSIVELY to LONG-TERM EQUITY holdings!
      // Debt funds (Sec 50AA), Gold/Silver (Sec 112), and short-term equity cannot be harvested under the ₹1.25L exemption.
      if (isEquity && periodTag === 'long_term') {
        activeUnrealizedGains += h.absoluteReturn;
      }
    } else if (h.absoluteReturn < 0) {
      const loss = Math.abs(h.absoluteReturn);
      activeUnrealizedLosses += loss;
      if (periodTag === 'short_term') {
        activeUnrealizedShortTermLosses += loss;
      } else {
        activeUnrealizedLongTermLosses += loss;
      }
    }
  }

  // Actionable gain to harvest without paying tax = min(remaining headroom, available unrealized long-term equity gains)
  const actionableHarvestingGainAmount = Math.min(ltcgHarvestingHeadroomRemaining, activeUnrealizedGains);

  // Under Section 70(3) of Indian Income Tax Act:
  // Long-Term Capital Loss (LTCL) can ONLY offset Long-Term Capital Gain (LTCG).
  // LTCL CANNOT offset Short-Term Capital Gain (STCG)!
  // Only Short-Term Capital Losses (STCL, Sec 70(2)) can offset STCG!
  const maxShortTermLossOffsettable = Math.min(Math.max(0, equitySTCG), activeUnrealizedShortTermLosses);
  const actionableLossHarvestingTaxSaved = maxShortTermLossOffsettable * STCG_EQUITY_TAX_RATE * (1 + CESS_RATE);

  // 1. Debt, Gold STCG & Normal Slab Income that consumes Basic Exemption Limit (BEL)
  const totalSpecifiedDebtGains = Math.max(0, debtSpecifiedSTCG + debtSpecifiedLTCG);
  const totalDebtGains = totalSpecifiedDebtGains + Math.max(0, debtUnspecifiedSTCG);
  const nonCapitalNormalIncome = taxableNormalIncome + Math.max(0, intradayPnL) + Math.max(0, dividends);

  // Normal income consumes BEL first:
  const belConsumedByNormal = Math.min(basicExemptionLimit, nonCapitalNormalIncome);
  const belLeftForSlabGains = Math.max(0, basicExemptionLimit - belConsumedByNormal);

  // Debt gains (taxed at slab under Sec 50AA) consume the remaining BEL:
  const debtAbsorbedByBEL = Math.min(totalDebtGains, belLeftForSlabGains);
  const taxableDebtSTCG = Math.max(0, totalDebtGains - debtAbsorbedByBEL);
  const taxOnDebtSTCG = taxableDebtSTCG * slabRate;

  // Gold STCG (taxed at slab) consumes any remaining BEL after debt:
  const belLeftForGoldSTCG = Math.max(0, belLeftForSlabGains - debtAbsorbedByBEL);
  const goldSTCGAbsorbedByBEL = Math.min(Math.max(0, goldSTCG), belLeftForGoldSTCG);
  const taxableGoldSTCG = Math.max(0, goldSTCG - goldSTCGAbsorbedByBEL);
  const taxOnGoldSTCG = taxableGoldSTCG * slabRate;

  // Unexhausted Basic Exemption Limit remaining after all slab-taxed income:
  const normalSlabGains = totalDebtGains + Math.max(0, goldSTCG);
  const unexhaustedBasicExemption = Math.max(0, basicExemptionLimit - nonCapitalNormalIncome - normalSlabGains);
  let unexhaustedBEL = unexhaustedBasicExemption;

  // 2. Adjust Unexhausted Basic Exemption against special-rate capital gains (Provisos to Sec 112, 112A, 111A)
  // Priority 1: Section 112 (Gold LTCG @ 12.5% without any ₹1.25L exemption)
  const goldLTCGAbsorbedByBEL = Math.min(Math.max(0, goldLTCG), unexhaustedBEL);
  const taxableGoldLTCG = Math.max(0, goldLTCG - goldLTCGAbsorbedByBEL);
  unexhaustedBEL = Math.max(0, unexhaustedBEL - goldLTCGAbsorbedByBEL);
  const taxOnGoldLTCG = taxableGoldLTCG * 0.125;

  // Priority 2: Section 112A (Equity LTCG exceeding ₹1.25L exemption @ 12.5%)
  const taxableEquityLTCGBeforeBEL = Math.max(0, equityLTCG - LTCG_EQUITY_EXEMPTION_LIMIT);
  const equityLTCGAbsorbedByBEL = Math.min(taxableEquityLTCGBeforeBEL, unexhaustedBEL);
  const taxableEquityLTCG = Math.max(0, taxableEquityLTCGBeforeBEL - equityLTCGAbsorbedByBEL);
  unexhaustedBEL = Math.max(0, unexhaustedBEL - equityLTCGAbsorbedByBEL);
  const taxOnEquityLTCG = taxableEquityLTCG * LTCG_EQUITY_TAX_RATE;

  // Priority 3: Section 111A (Equity STCG @ 20%)
  const equitySTCGAbsorbedByBEL = Math.min(Math.max(0, equitySTCG), unexhaustedBEL);
  const taxableEquitySTCG = Math.max(0, equitySTCG - equitySTCGAbsorbedByBEL);
  unexhaustedBEL = Math.max(0, unexhaustedBEL - equitySTCGAbsorbedByBEL);
  const taxOnEquitySTCG = taxableEquitySTCG * STCG_EQUITY_TAX_RATE;

  // 5. Unspecified Debt Funds: LTCG taxed at 12.5% without indexation
  const taxOnDebtLTCG = Math.max(0, debtUnspecifiedLTCG) * 0.125;

  // 6. Intraday: taxed at slab rate
  const taxOnIntraday = Math.max(0, intradayPnL) * slabRate;

  // 7. Dividends: taxed at slab rate
  const taxOnDividends = Math.max(0, dividends) * slabRate;

  const totalTaxBeforeCess =
    taxOnEquitySTCG +
    taxOnEquityLTCG +
    taxOnGoldLTCG +
    taxOnGoldSTCG +
    taxOnDebtSTCG +
    taxOnDebtLTCG +
    taxOnIntraday +
    taxOnDividends;

  const cessAmount = totalTaxBeforeCess * CESS_RATE;
  const totalTaxPayable = totalTaxBeforeCess + cessAmount;

  // Charges & Broker Comparison
  const charges = report?.charges || {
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

  const currentDpCharges = charges.cdslDpCharges + charges.growwDpCharges;
  const currentTotal = charges.totalCharges || 0;

  // Zerodha calculation:
  // - Equity Delivery Brokerage: ₹0
  // - Demat Annual Maintenance Charge (AMC): ₹300 + 18% GST = ₹354 per year (Groww charges ₹0 Demat AMC for life)
  // - DP Charges: ₹13.5 + 18% GST = ₹15.93 per scrip per sell day
  // - Regulatory charges (STT, Stamp Duty, Exchange turnover, SEBI charges): mandatory government charges, exact same
  const distinctSellTradesCount = report?.trades?.filter(t => t.tradeType === 'long_term' || t.tradeType === 'short_term').length || 0;
  // Estimate distinct scrip sell occasions (~1 sell day per 2 trades on average or distinct scrips)
  const estimatedSellDays = Math.max(1, Math.min(distinctSellTradesCount, Math.ceil(distinctSellTradesCount * 0.75)));
  const zerodhaDpCharges = estimatedSellDays * 15.93;
  const zerodhaRegulatoryCharges = charges.stt + charges.exchangeCharges + charges.stampDuty + charges.sebiCharges + charges.ipftCharges;
  const zerodhaTradingGst = (charges.exchangeCharges + charges.sebiCharges) * 0.18; // GST on exchange/sebi
  const zerodhaAmcBase = 300;
  const zerodhaAmcGst = 54; // 18% GST on ₹300 AMC
  const zerodhaAmcTotal = 354;
  const zerodhaGst = zerodhaTradingGst + zerodhaAmcGst;
  const zerodhaTotal = (report?.trades?.length || 0) > 0
    ? Number((zerodhaRegulatoryCharges + zerodhaDpCharges + zerodhaTradingGst + zerodhaAmcTotal).toFixed(2))
    : 0;

  const rawSavings = currentTotal > 0 ? Number((currentTotal - zerodhaTotal).toFixed(2)) : 0;
  const potentialSavings = Math.max(0, rawSavings);
  const savingsPercentage = currentTotal > 0 && potentialSavings > 0
    ? Number(((potentialSavings / currentTotal) * 100).toFixed(1))
    : 0;

  let recommendation = "Charges are minimal. Groww's ₹0 Demat AMC is cost-effective for your portfolio.";
  if (currentTotal > 0 && zerodhaTotal >= currentTotal) {
    recommendation = `Groww is more cost-effective for your trading volume! While Zerodha offers ₹0 delivery brokerage, its ₹300/yr Demat AMC (₹354 incl. GST) outweighs the brokerage savings when annual brokerage is under ₹354. Groww charges ₹0 AMC for life.`;
  } else if (charges.brokerage > 354 || potentialSavings > 200) {
    recommendation = `Switching equity delivery trades to Zerodha would eliminate ₹${charges.brokerage.toFixed(0)} in Groww delivery brokerage. Even after paying Zerodha's ₹300/yr Demat AMC (₹354 incl. GST), you would save approx ₹${potentialSavings.toFixed(0)} net (${savingsPercentage}% lower total fees).`;
  }

  return {
    approximateIncome,
    slabRate,
    regime,
    annualSalary,
    interestIncome,
    otherIncome,
    standardDeduction,
    taxableNormalIncome,
    is87ARebateEligible,
    basicExemptionLimit,
    unexhaustedBasicExemption,
    unexhaustedBasicExemptionRemaining: unexhaustedBEL,
    goldLTCGAbsorbedByBEL,
    goldSTCGAbsorbedByBEL,
    equityLTCGAbsorbedByBEL,
    equitySTCGAbsorbedByBEL,
    taxableGoldLTCG,
    taxableGoldSTCG,
    taxableEquitySTCG,
    taxableDebtSTCG,
    equitySTCG,
    equityLTCG,
    goldSTCG,
    goldLTCG,
    debtSpecifiedSTCG,
    debtSpecifiedLTCG,
    debtUnspecifiedSTCG,
    debtUnspecifiedLTCG,
    intradayPnL,
    dividends,
    totalRealizedGains,
    ltcgExemptionLimit: LTCG_EQUITY_EXEMPTION_LIMIT,
    ltcgExempted,
    taxableEquityLTCG,
    ltcgHarvestingHeadroomRemaining,
    ltcgUtilizationPercentage,
    activeUnrealizedGains,
    activeUnrealizedLosses,
    activeUnrealizedShortTermLosses,
    activeUnrealizedLongTermLosses,
    actionableHarvestingGainAmount,
    actionableLossHarvestingTaxSaved,
    taxOnEquitySTCG,
    taxOnEquityLTCG,
    taxOnGoldSTCG,
    taxOnGoldLTCG,
    taxOnDebtSTCG,
    taxOnDebtLTCG,
    taxOnIntraday,
    taxOnDividends,
    totalTaxBeforeCess,
    cessAmount,
    totalTaxPayable,
    currentCharges: {
      brokerage: charges.brokerage,
      dpCharges: currentDpCharges,
      stt: charges.stt,
      exchangeCharges: charges.exchangeCharges,
      stampDuty: charges.stampDuty,
      sebiCharges: charges.sebiCharges,
      gst: charges.gst,
      otherCharges: charges.pledgeCharges + charges.unpledgeCharges + charges.ipftCharges,
      total: currentTotal,
    },
    zerodhaComparison: {
      zerodhaBrokerage: 0,
      zerodhaAmc: zerodhaAmcTotal,
      zerodhaDpCharges: Number(zerodhaDpCharges.toFixed(2)),
      zerodhaRegulatoryCharges: Number(zerodhaRegulatoryCharges.toFixed(2)),
      zerodhaGst: Number(zerodhaGst.toFixed(2)),
      zerodhaTotal,
      potentialSavings,
      savingsPercentage,
      recommendation,
    },
  };
}

export function combineFamilyTaxLiability(breakdowns: TaxLiabilityBreakdown[]): {
  totalRealizedGains: number;
  totalTaxPayable: number;
  totalTaxOnSTCG: number;
  totalTaxOnLTCG: number;
  totalTaxOnGold: number;
  totalTaxOnDebt: number;
  totalLtcgHarvestingHeadroom: number;
  totalCurrentCharges: number;
  totalPotentialBrokerSavings: number;
  totalActionableHarvesting: number;
} {
  return breakdowns.reduce(
    (acc, b) => ({
      totalRealizedGains: acc.totalRealizedGains + b.totalRealizedGains,
      totalTaxPayable: acc.totalTaxPayable + b.totalTaxPayable,
      totalTaxOnSTCG: acc.totalTaxOnSTCG + b.taxOnEquitySTCG,
      totalTaxOnLTCG: acc.totalTaxOnLTCG + b.taxOnEquityLTCG + b.taxOnGoldLTCG,
      totalTaxOnGold: acc.totalTaxOnGold + b.taxOnGoldLTCG + b.taxOnGoldSTCG,
      totalTaxOnDebt: acc.totalTaxOnDebt + b.taxOnDebtSTCG + b.taxOnDebtLTCG,
      totalLtcgHarvestingHeadroom: acc.totalLtcgHarvestingHeadroom + b.ltcgHarvestingHeadroomRemaining,
      totalCurrentCharges: acc.totalCurrentCharges + b.currentCharges.total,
      totalPotentialBrokerSavings: acc.totalPotentialBrokerSavings + b.zerodhaComparison.potentialSavings,
      totalActionableHarvesting: acc.totalActionableHarvesting + b.actionableHarvestingGainAmount,
    }),
    {
      totalRealizedGains: 0,
      totalTaxPayable: 0,
      totalTaxOnSTCG: 0,
      totalTaxOnLTCG: 0,
      totalTaxOnGold: 0,
      totalTaxOnDebt: 0,
      totalLtcgHarvestingHeadroom: 0,
      totalCurrentCharges: 0,
      totalPotentialBrokerSavings: 0,
      totalActionableHarvesting: 0,
    }
  );
}
