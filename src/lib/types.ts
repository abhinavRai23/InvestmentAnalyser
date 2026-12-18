export interface Person {
  id: string;
  name: string;
}

export type AssetType =
  | "stock"
  | "mutual_fund"
  | "etf"
  | "sgb"
  | "gold"
  | "silver"
  | "debt"
  | "pf"
  | "other";

import { StrategicAssetClass, ProductType } from './taxonomy';

export interface OwnerBreakdownItem {
  ownerId: string;
  ownerName: string;
  investedValue: number;
  currentValue: number;
  quantity?: number;
  percentage: number;
}

export interface Holding {
  id: string;
  ownerId: string;
  name: string;
  assetType: AssetType;
  quantity?: number;
  averagePrice?: number;
  marketPrice?: number;
  investedValue: number;
  currentValue: number;
  absoluteReturn: number;
  returnPercentage: number;
  xirr?: number;
  expenseRatio?: number;
  oneDayReturnAbsolute?: number;
  oneDayReturnPercentage?: number;

  // Excel metadata
  isin?: string;
  amc?: string;
  category?: string;
  subCategory?: string;

  // Taxonomy classifications
  strategicAssetClass?: StrategicAssetClass;
  productType?: ProductType;

  owners?: OwnerBreakdownItem[];
  rawData?: unknown;
}

export type CustomAssetCategory = "FD" | "Savings Account" | "NPS" | "PPF" | "EPF" | "Other";

export interface CustomAsset {
  id: string;
  ownerId: string;
  category: CustomAssetCategory;
  institution: string;
  accountNumber?: string;
  investedValue: number;
  currentValue: number;
  interestRate?: number;
  maturityDate?: string; // Date string (e.g. YYYY-MM-DD) or "Indefinite" / "N/A"
  minimumBalance?: number; // Optional minimum required balance for Savings Accounts
  lastUpdated?: string; // Date string when balance was last modified/updated (e.g. YYYY-MM-DD)
  notes?: string;
}

export interface TradeTransaction {
  id: string;
  name: string; // Stock or Scheme Name
  isin?: string;
  category?: string; // Equity, Debt (Specified), Debt (Unspecified), etc.
  tradeType: "intraday" | "short_term" | "long_term" | "buyback";
  assetType: "stock" | "mutual_fund" | "commodity" | "gold";
  quantity: number;
  buyDate: string;
  buyPrice: number;
  buyValue: number;
  sellDate: string;
  sellPrice: number;
  sellValue: number;
  realizedPnL: number;
  returnPercentage?: number;
  remarks?: string;
}

export interface TaxCharges {
  exchangeCharges: number;
  sebiCharges: number;
  stt: number;
  stampDuty: number;
  ipftCharges: number;
  brokerage: number;
  cdslDpCharges: number;
  growwDpCharges: number;
  pledgeCharges: number;
  unpledgeCharges: number;
  gst: number;
  totalCharges: number;
}

export interface CapitalGainsSummary {
  // Equity
  equitySTCG: number;
  equityLTCG: number;
  // Debt
  debtSpecifiedSTCG: number;
  debtSpecifiedLTCG: number;
  debtUnspecifiedSTCG: number;
  debtUnspecifiedLTCG: number;
  // Gold & other commodities (Sec 112)
  goldSTCG?: number;
  goldLTCG?: number;
  // Trading/other
  intradayPnL: number;
  dividends: number;
  buybackPnL: number;
  totalRealizedPnL: number;
}

export interface PersonTaxReport {
  ownerId: string;
  ownerName: string;
  pan?: string;
  ucc?: string;
  financialYear: string;
  summary: CapitalGainsSummary;
  charges: TaxCharges;
  trades: TradeTransaction[];
  hasStocksReport?: boolean;
  hasMfReport?: boolean;
}

export interface TaxSlabConfig {
  personId: string;
  approximateIncome: number; // e.g. 1500000 (total taxable income)
  slabRate: number; // e.g. 0.30
  regime: "new" | "old";
  annualSalary?: number; // e.g. 600000
  interestIncome?: number; // e.g. 10000
  otherIncome?: number; // e.g. 0
  standardDeduction?: number; // ₹75,000 for New Regime, ₹50,000 for Old Regime
  deductions80C?: number; // Old regime
  deductions80D?: number; // Old regime
  apply87ARebate?: boolean; // Section 87A rebate
  basicExemptionLimit?: number; // e.g. 400000 for FY 2026-27 or 300000
  advanceTaxPaid?: number; // Advance tax / TDS already paid for this FY
}

export interface PortfolioData {
  people: Person[];
  holdings: Holding[];
  customAssets?: CustomAsset[];
  mfHoldings?: Record<string, { stockName: string, sector: string, weight: number, instrumentClass?: string }[]>;
  taxReports?: PersonTaxReport[];
  taxSlabConfigs?: Record<string, TaxSlabConfig>;
}

