import { PersonTaxReport, TaxSlabConfig, Holding, TradeTransaction } from './types';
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
  advanceTaxPaid: number;
  netTaxPayable: number;
  refundDue: number;
  carryForwardSTCL?: number;
  carryForwardLTCL?: number;
  debtLTCGAbsorbedByBEL?: number;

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

export const DEFAULT_BEL_NEW_REGIME = 300000; // ₹3 Lakh under Section 115BAC (FY 2024-25)
export const FY27_BEL_NEW_REGIME = 400000;    // ₹4 Lakh under FY 2025-26 / FY 2026-27 New Tax Regime
export const DEFAULT_BEL_OLD_REGIME = 250000; // ₹2.5 Lakh for individuals < 60 years

export function getBasicExemptionLimit(
  regime: 'new' | 'old' = 'new',
  financialYear: string = 'FY 2026-27',
  customBEL?: number
): number {
  if (customBEL && customBEL > 0) return customBEL;
  if (regime === 'new') {
    const isLegacy2024 = financialYear.includes('2024-25') || financialYear.includes('24-25');
    return isLegacy2024 ? DEFAULT_BEL_NEW_REGIME : FY27_BEL_NEW_REGIME;
  }
  return DEFAULT_BEL_OLD_REGIME;
}

export function get87ARebateLimit(
  regime: 'new' | 'old' = 'new',
  financialYear: string = 'FY 2026-27'
): number {
  if (regime === 'old') return 500000;
  const isLegacy2024 = financialYear.includes('2024-25') || financialYear.includes('24-25');
  return isLegacy2024 ? 700000 : 1200000; // ₹12 Lakh for FY 2025-26 & FY 2026-27 New Tax Regime
}

export function getSlabRateFromIncome(
  income: number,
  regime: 'new' | 'old' = 'new',
  financialYear: string = 'FY 2026-27'
): number {
  if (regime === 'new') {
    const isLegacy2024 = financialYear.includes('2024-25') || financialYear.includes('24-25');
    if (isLegacy2024) {
      if (income <= 300000) return 0;
      if (income <= 700000) return 0.05;
      if (income <= 1000000) return 0.10;
      if (income <= 1200000) return 0.15;
      if (income <= 1500000) return 0.20;
      return 0.30;
    }

    // FY 2025-26 & FY 2026-27 New Tax Regime Slabs (4L / 8L / 12L / 16L / 20L / 24L)
    if (income <= 400000) return 0;
    if (income <= 800000) return 0.05;
    if (income <= 1200000) return 0.10;
    if (income <= 1600000) return 0.15;
    if (income <= 2000000) return 0.20;
    if (income <= 2400000) return 0.25;
    return 0.30;
  } else {
    // Old Tax Regime
    if (income <= 250000) return 0;
    if (income <= 500000) return 0.05;
    if (income <= 1000000) return 0.20;
    return 0.30;
  }
}

export function computeProgressiveSlabTax(
  taxableIncome: number,
  regime: 'new' | 'old' = 'new',
  financialYear: string = 'FY 2026-27'
): number {
  if (taxableIncome <= 0) return 0;

  const isLegacy2024 = financialYear.includes('2024-25') || financialYear.includes('24-25');
  const brackets: Array<{ upTo: number; rate: number }> =
    regime === 'old'
      ? [
          { upTo: 250000, rate: 0 },
          { upTo: 500000, rate: 0.05 },
          { upTo: 1000000, rate: 0.20 },
          { upTo: Infinity, rate: 0.30 },
        ]
      : isLegacy2024
      ? [
          { upTo: 300000, rate: 0 },
          { upTo: 700000, rate: 0.05 },
          { upTo: 1000000, rate: 0.10 },
          { upTo: 1200000, rate: 0.15 },
          { upTo: 1500000, rate: 0.20 },
          { upTo: Infinity, rate: 0.30 },
        ]
      : [
          { upTo: 400000, rate: 0 },
          { upTo: 800000, rate: 0.05 },
          { upTo: 1200000, rate: 0.10 },
          { upTo: 1600000, rate: 0.15 },
          { upTo: 2000000, rate: 0.20 },
          { upTo: 2400000, rate: 0.25 },
          { upTo: Infinity, rate: 0.30 },
        ];

  let tax = 0;
  let prevCap = 0;
  for (const b of brackets) {
    if (taxableIncome <= prevCap) break;
    const slice = Math.min(taxableIncome, b.upTo) - prevCap;
    if (slice > 0) tax += slice * b.rate;
    prevCap = b.upTo;
  }
  return tax;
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
  const rebateLimit = get87ARebateLimit(regime, financialYear);

  const rawEquitySTCG = report?.summary.equitySTCG ?? 0;
  const rawEquityLTCG = report?.summary.equityLTCG ?? 0;
  const rawGoldSTCG = report?.summary.goldSTCG ?? 0;
  const rawGoldLTCG = report?.summary.goldLTCG ?? 0;
  const rawDebtSpecifiedSTCG = report?.summary.debtSpecifiedSTCG ?? 0;
  const rawDebtSpecifiedLTCG = report?.summary.debtSpecifiedLTCG ?? 0;
  const rawDebtUnspecifiedSTCG = report?.summary.debtUnspecifiedSTCG ?? 0;
  const rawDebtUnspecifiedLTCG = report?.summary.debtUnspecifiedLTCG ?? 0;
  const intradayPnL = report?.summary.intradayPnL ?? 0;
  const dividends = report?.summary.dividends ?? 0;

  const equitySTCG = rawEquitySTCG;
  const equityLTCG = rawEquityLTCG;
  const goldSTCG = rawGoldSTCG;
  const goldLTCG = rawGoldLTCG;
  const debtSpecifiedSTCG = rawDebtSpecifiedSTCG;
  const debtSpecifiedLTCG = rawDebtSpecifiedLTCG;
  const debtUnspecifiedSTCG = rawDebtUnspecifiedSTCG;
  const debtUnspecifiedLTCG = rawDebtUnspecifiedLTCG;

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

  // ── Intra-head Capital Loss Set-Off (Section 70) ───────────────────────────
  // Step A: Long-Term Capital Losses (Sec 70(3)) can ONLY offset Long-Term Capital Gains.
  let netGoldLTCG = Math.max(0, rawGoldLTCG);
  let netDebtUnspecifiedLTCG = Math.max(0, rawDebtUnspecifiedLTCG);
  let netEquityLTCG = Math.max(0, rawEquityLTCG);

  let ltclPool =
    Math.max(0, -rawGoldLTCG) +
    Math.max(0, -rawDebtUnspecifiedLTCG) +
    Math.max(0, -rawEquityLTCG);

  if (ltclPool > 0) {
    // Offset non-exempt Sec 112 LTCG first before Sec 112A (which has ₹1.25L exemption)
    const usedAgainstDebtLtcg = Math.min(netDebtUnspecifiedLTCG, ltclPool);
    netDebtUnspecifiedLTCG -= usedAgainstDebtLtcg;
    ltclPool -= usedAgainstDebtLtcg;

    const usedAgainstGoldLtcg = Math.min(netGoldLTCG, ltclPool);
    netGoldLTCG -= usedAgainstGoldLtcg;
    ltclPool -= usedAgainstGoldLtcg;

    const usedAgainstEquityLtcg = Math.min(netEquityLTCG, ltclPool);
    netEquityLTCG -= usedAgainstEquityLtcg;
    ltclPool -= usedAgainstEquityLtcg;
  }

  // Step B: Short-Term Capital Losses (Sec 70(2)) can offset BOTH STCG and LTCG.
  const rawDebtSpecifiedNet = rawDebtSpecifiedSTCG + rawDebtSpecifiedLTCG;
  let netEquitySTCG = Math.max(0, rawEquitySTCG);
  let netDebtSTCG = Math.max(0, rawDebtSpecifiedNet) + Math.max(0, rawDebtUnspecifiedSTCG);
  let netGoldSTCG = Math.max(0, rawGoldSTCG);

  let stclPool =
    Math.max(0, -rawEquitySTCG) +
    Math.max(0, -rawGoldSTCG) +
    Math.max(0, -rawDebtSpecifiedNet) +
    Math.max(0, -rawDebtUnspecifiedSTCG);

  if (stclPool > 0) {
    // Optimal order: offset higher-taxed STCG first (slab rate > 20% vs 20% Sec 111A)
    if (slabRate > STCG_EQUITY_TAX_RATE) {
      const usedDebt = Math.min(netDebtSTCG, stclPool);
      netDebtSTCG -= usedDebt;
      stclPool -= usedDebt;

      const usedGoldSt = Math.min(netGoldSTCG, stclPool);
      netGoldSTCG -= usedGoldSt;
      stclPool -= usedGoldSt;

      const usedEqSt = Math.min(netEquitySTCG, stclPool);
      netEquitySTCG -= usedEqSt;
      stclPool -= usedEqSt;
    } else {
      const usedEqSt = Math.min(netEquitySTCG, stclPool);
      netEquitySTCG -= usedEqSt;
      stclPool -= usedEqSt;

      const usedDebt = Math.min(netDebtSTCG, stclPool);
      netDebtSTCG -= usedDebt;
      stclPool -= usedDebt;

      const usedGoldSt = Math.min(netGoldSTCG, stclPool);
      netGoldSTCG -= usedGoldSt;
      stclPool -= usedGoldSt;
    }

    // Remaining STCL offsets LTCG (Sec 112 first, then Sec 112A)
    const usedDebtLtcg = Math.min(netDebtUnspecifiedLTCG, stclPool);
    netDebtUnspecifiedLTCG -= usedDebtLtcg;
    stclPool -= usedDebtLtcg;

    const usedGoldLtcg = Math.min(netGoldLTCG, stclPool);
    netGoldLTCG -= usedGoldLtcg;
    stclPool -= usedGoldLtcg;

    const usedEqLtcg = Math.min(netEquityLTCG, stclPool);
    netEquityLTCG -= usedEqLtcg;
    stclPool -= usedEqLtcg;
  }

  const carryForwardSTCL = stclPool;
  const carryForwardLTCL = ltclPool;

  // LTCG Exemption (Sec 112A: ₹1.25 Lakh per financial year for net equity LTCG)
  const ltcgExempted = Math.min(netEquityLTCG, LTCG_EQUITY_EXEMPTION_LIMIT);
  const ltcgHarvestingHeadroomRemaining = Math.max(0, LTCG_EQUITY_EXEMPTION_LIMIT - netEquityLTCG);
  const ltcgUtilizationPercentage = Math.min(100, Math.max(0, (netEquityLTCG / LTCG_EQUITY_EXEMPTION_LIMIT) * 100));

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
  const maxShortTermLossOffsettable = Math.min(netEquitySTCG, activeUnrealizedShortTermLosses);
  const actionableLossHarvestingTaxSaved = maxShortTermLossOffsettable * STCG_EQUITY_TAX_RATE * (1 + CESS_RATE);

  // ── 1. Normal-Slab Income & Short-Term Debt / Gold Gains (Basic Exemption Limit) ──
  const positiveIntraday = Math.max(0, intradayPnL);
  const positiveDividends = Math.max(0, dividends);
  const nonCapitalNormalIncome = taxableNormalIncome + positiveIntraday + positiveDividends;
  const normalSlabGains = netDebtSTCG + netGoldSTCG;
  const totalNormalAndSlabIncome = nonCapitalNormalIncome + normalSlabGains;

  // Normal income consumes BEL first:
  const belConsumedByNormal = Math.min(basicExemptionLimit, nonCapitalNormalIncome);
  const belLeftForSlabGains = Math.max(0, basicExemptionLimit - belConsumedByNormal);

  // Debt gains (taxed at slab under Sec 50AA) consume remaining BEL:
  const debtAbsorbedByBEL = Math.min(netDebtSTCG, belLeftForSlabGains);
  const taxableDebtSTCG = Math.max(0, netDebtSTCG - debtAbsorbedByBEL);

  // Gold STCG (taxed at slab) consumes any remaining BEL after debt:
  const belLeftForGoldSTCG = Math.max(0, belLeftForSlabGains - debtAbsorbedByBEL);
  const goldSTCGAbsorbedByBEL = Math.min(netGoldSTCG, belLeftForGoldSTCG);
  const taxableGoldSTCG = Math.max(0, netGoldSTCG - goldSTCGAbsorbedByBEL);

  // Unexhausted Basic Exemption Limit remaining after all slab-taxed income:
  const unexhaustedBasicExemption = Math.max(0, basicExemptionLimit - totalNormalAndSlabIncome);
  let unexhaustedBEL = unexhaustedBasicExemption;

  // ── 2. Total Taxable Income & Section 87A Rebate Eligibility (FY 2026-27) ────
  // Eligibility checks Total Income (including special-rate capital gains),
  // while rebate ONLY applies to normal slab-rate tax (NEVER Sec 111A / 112 / 112A).
  const totalTaxableIncomeFor87A =
    totalNormalAndSlabIncome + netEquitySTCG + netGoldLTCG + netDebtUnspecifiedLTCG + netEquityLTCG;
  const is87ARebateEligible =
    slabConfig?.apply87ARebate !== false && totalTaxableIncomeFor87A <= rebateLimit;

  let taxOnDebtSTCG = 0;
  let taxOnGoldSTCG = 0;
  let taxOnIntraday = 0;
  let taxOnDividends = 0;

  const incrementalSlabSlice = taxableDebtSTCG + taxableGoldSTCG + positiveIntraday + positiveDividends;
  if (incrementalSlabSlice > 0) {
    if (is87ARebateEligible) {
      // Section 87A wipes out tax on normal slab-rate income (Debt MF Sec 50AA, Gold STCG, Intraday, Dividends)
      taxOnDebtSTCG = 0;
      taxOnGoldSTCG = 0;
      taxOnIntraday = 0;
      taxOnDividends = 0;
    } else if (slabConfig?.slabRate !== undefined && slabConfig.slabRate > 0 && taxableNormalIncome > basicExemptionLimit) {
      // Caller explicitly pinned a marginal slab rate above BEL (e.g. 30% bracket)
      taxOnDebtSTCG = taxableDebtSTCG * slabConfig.slabRate;
      taxOnGoldSTCG = taxableGoldSTCG * slabConfig.slabRate;
      taxOnIntraday = positiveIntraday * slabConfig.slabRate;
      taxOnDividends = positiveDividends * slabConfig.slabRate;
    } else {
      // Progressive slab calculation across brackets (prevents 0% * gains bug when salary = 0 and Debt > ₹12L)
      let totalSlabTaxBeforeRebate = computeProgressiveSlabTax(totalNormalAndSlabIncome, regime, financialYear);
      const baseSalaryTaxBeforeRebate = computeProgressiveSlabTax(taxableNormalIncome, regime, financialYear);

      // Section 87A marginal relief check for New Regime when normal+slab income is slightly above ₹12L (or ₹7L legacy)
      if (regime === 'new' && slabConfig?.apply87ARebate !== false && totalTaxableIncomeFor87A > rebateLimit) {
        const excessOverRebate = totalTaxableIncomeFor87A - rebateLimit;
        if (totalSlabTaxBeforeRebate > excessOverRebate) {
          totalSlabTaxBeforeRebate = excessOverRebate;
        }
      }

      const incrementalTax = Math.max(0, totalSlabTaxBeforeRebate - baseSalaryTaxBeforeRebate);
      taxOnDebtSTCG = incrementalTax * (taxableDebtSTCG / incrementalSlabSlice);
      taxOnGoldSTCG = incrementalTax * (taxableGoldSTCG / incrementalSlabSlice);
      taxOnIntraday = incrementalTax * (positiveIntraday / incrementalSlabSlice);
      taxOnDividends = incrementalTax * (positiveDividends / incrementalSlabSlice);
    }
  }

  // ── 3. Unexhausted BEL Shortfall Adjustment (Provisos to Sec 111A, 112, 112A) ──
  // Adjust in most beneficial order for resident individual: 20% STCG first, then 12.5% LTCG!
  // Priority 1: Section 111A (Equity STCG @ 20%)
  const equitySTCGAbsorbedByBEL = Math.min(netEquitySTCG, unexhaustedBEL);
  const taxableEquitySTCG = Math.max(0, netEquitySTCG - equitySTCGAbsorbedByBEL);
  unexhaustedBEL = Math.max(0, unexhaustedBEL - equitySTCGAbsorbedByBEL);
  const taxOnEquitySTCG = taxableEquitySTCG * STCG_EQUITY_TAX_RATE;

  // Priority 2: Section 112 (Gold LTCG @ 12.5% without ₹1.25L exemption)
  const goldLTCGAbsorbedByBEL = Math.min(netGoldLTCG, unexhaustedBEL);
  const taxableGoldLTCG = Math.max(0, netGoldLTCG - goldLTCGAbsorbedByBEL);
  unexhaustedBEL = Math.max(0, unexhaustedBEL - goldLTCGAbsorbedByBEL);
  const taxOnGoldLTCG = taxableGoldLTCG * 0.125;

  // Priority 3: Section 112 (Unspecified pre-Apr 2023 Debt LTCG @ 12.5% without indexation)
  const debtLTCGAbsorbedByBEL = Math.min(netDebtUnspecifiedLTCG, unexhaustedBEL);
  const taxableDebtLTCG = Math.max(0, netDebtUnspecifiedLTCG - debtLTCGAbsorbedByBEL);
  unexhaustedBEL = Math.max(0, unexhaustedBEL - debtLTCGAbsorbedByBEL);
  const taxOnDebtLTCG = taxableDebtLTCG * 0.125;

  // Priority 4: Section 112A (Equity LTCG exceeding ₹1.25L exemption @ 12.5%)
  const taxableEquityLTCGBeforeBEL = Math.max(0, netEquityLTCG - LTCG_EQUITY_EXEMPTION_LIMIT);
  const equityLTCGAbsorbedByBEL = Math.min(taxableEquityLTCGBeforeBEL, unexhaustedBEL);
  const taxableEquityLTCG = Math.max(0, taxableEquityLTCGBeforeBEL - equityLTCGAbsorbedByBEL);
  unexhaustedBEL = Math.max(0, unexhaustedBEL - equityLTCGAbsorbedByBEL);
  const taxOnEquityLTCG = taxableEquityLTCG * LTCG_EQUITY_TAX_RATE;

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
  const advanceTaxPaid = Math.max(0, slabConfig?.advanceTaxPaid ?? 0);
  const netTaxPayable = Math.max(0, totalTaxPayable - advanceTaxPaid);
  const refundDue = Math.max(0, advanceTaxPaid - totalTaxPayable);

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
    advanceTaxPaid,
    netTaxPayable,
    refundDue,
    carryForwardSTCL,
    carryForwardLTCL,
    debtLTCGAbsorbedByBEL,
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
  totalAdvanceTaxPaid: number;
  totalNetTaxPayable: number;
  totalRefundDue: number;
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
      totalAdvanceTaxPaid: acc.totalAdvanceTaxPaid + b.advanceTaxPaid,
      totalNetTaxPayable: acc.totalNetTaxPayable + b.netTaxPayable,
      totalRefundDue: acc.totalRefundDue + b.refundDue,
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
      totalAdvanceTaxPaid: 0,
      totalNetTaxPayable: 0,
      totalRefundDue: 0,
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

export interface AggregatedTradeGroup {
  key: string;
  name: string;
  isin: string;
  assetType: TradeTransaction['assetType'];
  category: string;
  hasShortTerm: boolean;
  hasLongTerm: boolean;
  totalQuantity: number;
  totalBuyValue: number;
  totalSellValue: number;
  totalRealizedPnL: number;
  returnPercentage: number;
  avgBuyPrice: number;
  avgSellPrice: number;
  earliestBuyDate: string;
  latestSellDate: string;
  lots: TradeTransaction[];
}

function parseSortableDate(dateStr: string): number {
  if (!dateStr) return 0;
  // Handle YYYY-MM-DD or DD-MM-YYYY / DD/MM/YYYY
  const isoMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return new Date(`${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`).getTime() || 0;
  const dmyMatch = dateStr.match(/^(\d{2})[-/](\d{2})[-/](\d{4})/);
  if (dmyMatch) return new Date(`${dmyMatch[3]}-${dmyMatch[2]}-${dmyMatch[1]}`).getTime() || 0;
  const parsed = new Date(dateStr).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Aggregates individual realized trade lots (e.g., multiple SIP installments for the same mutual fund
 * or multiple sell tranches for the same stock) into one accumulated holding summary while keeping
 * all underlying lots attached for expandable inspection.
 */
export function aggregateRealizedTrades(trades: TradeTransaction[]): AggregatedTradeGroup[] {
  const groups = new Map<string, AggregatedTradeGroup>();

  for (const t of trades) {
    const family = t.assetType === 'stock' ? 'stock' : 'mf';
    const idPart = (t.isin || t.name).trim().toLowerCase();
    const key = `${family}:${idPart}`;

    const existing = groups.get(key);
    if (!existing) {
      const buyVal = Number.isFinite(t.buyValue) ? t.buyValue : 0;
      const sellVal = Number.isFinite(t.sellValue) ? t.sellValue : 0;
      const qty = Number.isFinite(t.quantity) ? t.quantity : 0;
      const pnl = Number.isFinite(t.realizedPnL) ? t.realizedPnL : 0;

      groups.set(key, {
        key,
        name: t.name,
        isin: t.isin || '',
        assetType: t.assetType,
        category: t.category || 'Equity',
        hasShortTerm: t.tradeType !== 'long_term',
        hasLongTerm: t.tradeType === 'long_term',
        totalQuantity: qty,
        totalBuyValue: buyVal,
        totalSellValue: sellVal,
        totalRealizedPnL: pnl,
        returnPercentage: buyVal > 0 ? (pnl / buyVal) * 100 : 0,
        avgBuyPrice: qty > 0 ? buyVal / qty : t.buyPrice || 0,
        avgSellPrice: qty > 0 ? sellVal / qty : t.sellPrice || 0,
        earliestBuyDate: t.buyDate,
        latestSellDate: t.sellDate,
        lots: [t],
      });
    } else {
      const buyVal = Number.isFinite(t.buyValue) ? t.buyValue : 0;
      const sellVal = Number.isFinite(t.sellValue) ? t.sellValue : 0;
      const qty = Number.isFinite(t.quantity) ? t.quantity : 0;
      const pnl = Number.isFinite(t.realizedPnL) ? t.realizedPnL : 0;

      existing.totalQuantity += qty;
      existing.totalBuyValue += buyVal;
      existing.totalSellValue += sellVal;
      existing.totalRealizedPnL += pnl;
      existing.returnPercentage =
        existing.totalBuyValue > 0 ? (existing.totalRealizedPnL / existing.totalBuyValue) * 100 : 0;
      existing.avgBuyPrice =
        existing.totalQuantity > 0 ? existing.totalBuyValue / existing.totalQuantity : existing.avgBuyPrice;
      existing.avgSellPrice =
        existing.totalQuantity > 0 ? existing.totalSellValue / existing.totalQuantity : existing.avgSellPrice;

      if (t.tradeType === 'long_term') existing.hasLongTerm = true;
      else existing.hasShortTerm = true;

      const buyTs = parseSortableDate(t.buyDate);
      const existingBuyTs = parseSortableDate(existing.earliestBuyDate);
      if (buyTs > 0 && (existingBuyTs === 0 || buyTs < existingBuyTs)) {
        existing.earliestBuyDate = t.buyDate;
      }

      const sellTs = parseSortableDate(t.sellDate);
      const existingSellTs = parseSortableDate(existing.latestSellDate);
      if (sellTs > existingSellTs) {
        existing.latestSellDate = t.sellDate;
      }

      existing.lots.push(t);
    }
  }

  const result = Array.from(groups.values());
  for (const g of result) {
    g.lots.sort((a, b) => {
      const sellDiff = parseSortableDate(b.sellDate) - parseSortableDate(a.sellDate);
      if (sellDiff !== 0) return sellDiff;
      return parseSortableDate(a.buyDate) - parseSortableDate(b.buyDate);
    });
  }

  result.sort((a, b) => {
    const sellDiff = parseSortableDate(b.latestSellDate) - parseSortableDate(a.latestSellDate);
    if (sellDiff !== 0) return sellDiff;
    return b.totalSellValue - a.totalSellValue;
  });

  return result;
}
