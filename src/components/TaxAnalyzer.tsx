"use client";

import React, { useState, useMemo, useRef } from "react";
import { usePortfolioStore } from "@/store/portfolioStore";
import { PersonTaxReport } from "@/lib/types";
import {
  calculatePersonTaxLiability,
  combineFamilyTaxLiability,
  getSlabRateFromIncome,
  getHoldingPeriodTag,
  isEligibleEquityAsset,
  aggregateRealizedTrades,
  STCG_EQUITY_TAX_RATE,
  CESS_RATE,
} from "@/lib/taxEngine";
import { scoreHoldings } from "@/lib/scoringEngine";
import { parseTaxReport, combineTaxReports } from "@/lib/taxParser";
import { useGrowwCache, resolveDisplayName } from "@/hooks/useGrowwCache";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Receipt,
  TrendingUp,
  TrendingDown,
  Scale,
  ShieldCheck,
  Percent,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Sparkles,
  IndianRupee,
  AlertCircle,
  UploadCloud,
  CheckCircle2,
  Building2,
  FileSpreadsheet,
  Search,
  SlidersHorizontal,
  HelpCircle,
  AlertTriangle,
  Coins,
  Clock,
  ArrowRightLeft,
} from "lucide-react";

function formatINR(val: number, decimals = 2): string {
  const rounded = Number(val.toFixed(decimals));
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: decimals,
    minimumFractionDigits: decimals > 0 && Math.abs(rounded) % 1 !== 0 ? 2 : 0,
  }).format(rounded);
}

function formatTradeQty(qty: number): string {
  const rounded = Number(qty.toFixed(3));
  return new Intl.NumberFormat("en-IN", {
    maximumFractionDigits: 3,
  }).format(rounded);
}

export function TaxAnalyzer() {
  const {
    data,
    filters,
    taxSlabConfigs,
    setTaxSlabConfig,
    holdingPeriodTags,
    setHoldingPeriodTag,
    addTaxReports,
  } = usePortfolioStore();

  const [expandedPersonTrades, setExpandedPersonTrades] = useState<Record<string, boolean>>({});
  const [expandedHarvestingAdvisor, setExpandedHarvestingAdvisor] = useState<Record<string, boolean>>({});
  const [expandedBrokerCharges, setExpandedBrokerCharges] = useState<Record<string, boolean>>({});
  const [harvestingTab, setHarvestingTab] = useState<Record<string, "gain" | "loss" | "st_loss" | "lt_gain" | "lt_loss">>({});
  const [showAllGainHoldings, setShowAllGainHoldings] = useState<Record<string, boolean>>({});
  const [showLtLossDetails, setShowLtLossDetails] = useState<Record<string, boolean>>({});
  const [lossPeriodFilter, setLossPeriodFilter] = useState<Record<string, "short_term" | "all">>({});
  const [harvestingSortBy, setHarvestingSortBy] = useState<Record<string, "weakness" | "rating" | "expense" | "score" | "gain" | "return" | "loss">>({});
  const [showTaxBreakdownDetails, setShowTaxBreakdownDetails] = useState<Record<string, boolean>>({});
  const [tradeSearchQuery, setTradeSearchQuery] = useState<Record<string, string>>({});
  const [tradeTypeFilter, setTradeTypeFilter] = useState<Record<string, string>>({});
  const [tradeViewMode, setTradeViewMode] = useState<Record<string, "grouped" | "lots">>({});
  const [expandedTradeGroups, setExpandedTradeGroups] = useState<Record<string, boolean>>({});
  const [showConfigForPerson, setShowConfigForPerson] = useState<Record<string, boolean>>({});
  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const { cache: growwCache } = useGrowwCache();

  // Read selected owners from global filters at the top
  const selectedOwnerIds = useMemo(() => {
    return filters.selectedOwnerIds || (filters.ownerId === "ALL" ? ["ALL"] : [filters.ownerId]);
  }, [filters.selectedOwnerIds, filters.ownerId]);

  // People in portfolio - strictly sorted alphabetically by name
  const people = useMemo(() => {
    return [...(data?.people || [])].sort((a, b) => a.name.localeCompare(b.name));
  }, [data?.people]);

  // Tax reports map
  const taxReports = useMemo(() => data?.taxReports || [], [data?.taxReports]);

  // Match tax reports to people
  const personReportMap = useMemo(() => {
    const map = new Map<string, PersonTaxReport>();
    taxReports.forEach((rep) => {
      // Index by lower case name, UCC, and ownerId
      map.set(rep.ownerId.toLowerCase(), rep);
      if (rep.ownerName) map.set(rep.ownerName.toLowerCase(), rep);
      if (rep.ucc) map.set(rep.ucc.toLowerCase(), rep);
    });
    return map;
  }, [taxReports]);

  // Filter which people to display strictly based on Global Filters at the top
  const isAllSelected = useMemo(() => {
    return (
      selectedOwnerIds.includes("ALL") ||
      selectedOwnerIds.length === 0 ||
      (people.length > 0 && selectedOwnerIds.length === people.length)
    );
  }, [selectedOwnerIds, people]);

  const peopleToDisplay = useMemo(() => {
    if (isAllSelected) return people;
    return people.filter(
      (p) =>
        selectedOwnerIds.includes(p.id) ||
        selectedOwnerIds.includes(p.name) ||
        selectedOwnerIds.some((sel) => {
          const sLower = sel.toLowerCase().trim();
          const idLower = p.id.toLowerCase().trim();
          const nameLower = p.name.toLowerCase().trim();
          return (
            sLower === idLower ||
            sLower === nameLower ||
            nameLower.startsWith(sLower) ||
            sLower.startsWith(nameLower)
          );
        })
    );
  }, [people, selectedOwnerIds, isAllSelected]);

  // Calculate tax breakdown for each person
  const personBreakdowns = useMemo(() => {
    return peopleToDisplay.map((person) => {
      const report =
        personReportMap.get(person.id.toLowerCase()) ||
        personReportMap.get(person.name.toLowerCase()) ||
        null;

      const rawSlabConfig = taxSlabConfigs[person.id] || taxSlabConfigs[person.name] || {
        personId: person.id,
        approximateIncome: 2500000,
        slabRate: 0.30,
        regime: "new",
      };

      // Guard: If slabRate is explicitly 0 and no salary was configured, normal income must be 0
      const slabConfig = rawSlabConfig.slabRate === 0 && (rawSlabConfig.annualSalary === undefined || rawSlabConfig.annualSalary === 0)
        ? { ...rawSlabConfig, approximateIncome: 0 }
        : rawSlabConfig;

      const personHoldings = (data?.holdings || []).filter(
        (h) => h.ownerId === person.id || h.ownerId === person.name
      );

      const breakdown = calculatePersonTaxLiability(report, slabConfig, personHoldings, holdingPeriodTags);

      // Score holdings for health scores and buy/exit ratings
      const scoredItems = scoreHoldings(personHoldings, people);
      const scoreMap = new Map<string, typeof scoredItems[0]>();
      scoredItems.forEach((s) => {
        scoreMap.set(s.holdingId, s);
        scoreMap.set(s.holdingName.toLowerCase().trim(), s);
      });

      // Loss holdings (candidates to offset STCG)
      const lossHoldings = personHoldings
        .filter((h) => h.absoluteReturn < 0)
        .map((h) => {
          const entry = (h.isin && growwCache[h.isin]) || growwCache[h.name];
          const fundRating = typeof entry?.groww_rating === "number" ? entry.groww_rating : 0;
          const ret1yRaw = entry?.return_stats?.[0]?.return1y ?? entry?.simple_return?.return1y ?? (h as any)._liveReturn1y;
          const return1y = typeof ret1yRaw === "number" ? ret1yRaw : undefined;
          const ret3yRaw = entry?.return_stats?.[0]?.return3y ?? entry?.simple_return?.return3y;
          const return3y = typeof ret3yRaw === "number" ? ret3yRaw : undefined;
          const expenseRatio = typeof entry?.expense_ratio === "number"
            ? entry.expense_ratio
            : typeof entry?.expenseRatio === "number"
              ? entry.expenseRatio
              : (h.expenseRatio || 0);
          const displayName = resolveDisplayName(h, growwCache);

          const rec = scoreMap.get(h.id) || scoreMap.get(h.name.toLowerCase().trim());
          const periodTag = getHoldingPeriodTag(h, holdingPeriodTags);
          const isShortTerm = periodTag === "short_term";
          // Under Section 70(3), LTCL cannot offset STCG! Only short-term loss saves 20.8% STCG!
          const taxSaved = isShortTerm ? Math.abs(h.absoluteReturn) * STCG_EQUITY_TAX_RATE * (1 + CESS_RATE) : 0;
          return {
            ...h,
            periodTag,
            isShortTerm,
            displayName,
            fundRating,
            return1y,
            return3y,
            expenseRatio,
            score: rec?.score ?? (h.returnPercentage < -25 ? 30 : h.returnPercentage < -15 ? 50 : 70),
            action: rec?.action ?? (h.returnPercentage < -25 ? ("EXIT" as const) : ("REDUCE" as const)),
            reasons: rec?.reasons?.length ? rec.reasons : [`Negative return of ${h.returnPercentage.toFixed(1)}%`],
            taxSaved,
          };
        });

      // Gain holdings (candidates for LTCG tax-gain harvesting / rebalancing under Section 112A)
      // Must be an eligible EQUITY asset (stocks, equity mutual funds, equity ETFs).
      // Debt funds (Sec 50AA) and Gold/Silver funds (Sec 112) do NOT qualify for Section 112A harvesting!
      const gainHoldings = personHoldings
        .filter((h) => h.absoluteReturn > 0 && isEligibleEquityAsset(h))
        .map((h) => {
          const entry = (h.isin && growwCache[h.isin]) || growwCache[h.name];
          const fundRating = typeof entry?.groww_rating === "number" ? entry.groww_rating : 0;
          const ret1yRaw = entry?.return_stats?.[0]?.return1y ?? entry?.simple_return?.return1y ?? (h as any)._liveReturn1y;
          const return1y = typeof ret1yRaw === "number" ? ret1yRaw : undefined;
          const ret3yRaw = entry?.return_stats?.[0]?.return3y ?? entry?.simple_return?.return3y;
          const return3y = typeof ret3yRaw === "number" ? ret3yRaw : undefined;
          const expenseRatio = typeof entry?.expense_ratio === "number"
            ? entry.expense_ratio
            : typeof entry?.expenseRatio === "number"
              ? entry.expenseRatio
              : (h.expenseRatio || 0);
          const displayName = resolveDisplayName(h, growwCache);

          const rec = scoreMap.get(h.id) || scoreMap.get(h.name.toLowerCase().trim());
          const periodTag = getHoldingPeriodTag(h, holdingPeriodTags);
          const isLongTerm = periodTag === "long_term";

          // Generate clear red-flag reasons based on fund rating, 1Y/3Y returns, expense ratio, or health score
          const reasons: string[] = [];
          if (fundRating > 0 && fundRating <= 2) {
            reasons.push(`Low ${fundRating}★ rating (bottom tier)`);
          }
          if (return3y !== undefined && return3y < 12) {
            reasons.push(`3Y return (${return3y.toFixed(1)}%) lagging market benchmarks`);
          } else if (return1y !== undefined && return1y < 8) {
            reasons.push(`1Y return (${return1y.toFixed(1)}%) trailing peers`);
          }
          if (expenseRatio > 1.2) {
            reasons.push(`High expense ratio (${expenseRatio.toFixed(2)}%) eroding returns`);
          }
          if (rec?.reasons?.length) {
            reasons.push(...rec.reasons);
          }
          const action = rec?.action ?? (fundRating === 1 ? ("EXIT" as const) : fundRating === 2 ? ("REDUCE" as const) : ("KEEP" as const));
          if (reasons.length === 0) {
            if (action === "EXIT" || action === "REDUCE") {
              reasons.push(`Portfolio rebalance candidate (${action})`);
            } else {
              reasons.push(`Harvest gains tax-free under Section 112A`);
            }
          }

          return {
            ...h,
            periodTag,
            isLongTerm,
            displayName,
            fundRating,
            return1y,
            return3y,
            expenseRatio,
            score: rec?.score ?? (fundRating === 1 ? 35 : fundRating === 2 ? 50 : 75),
            action,
            reasons,
          };
        });

      return {
        person,
        report,
        slabConfig,
        breakdown,
        holdingsCount: personHoldings.length,
        lossHoldings,
        gainHoldings,
      };
    });
  }, [peopleToDisplay, personReportMap, taxSlabConfigs, data?.holdings, people, holdingPeriodTags, growwCache]);

  // Family aggregated totals
  const familySummary = useMemo(() => {
    return combineFamilyTaxLiability(personBreakdowns.map((p) => p.breakdown));
  }, [personBreakdowns]);

  // Handle file upload for tax reports
  const handleTaxFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsUploading(true);

    try {
      const parsedReports: PersonTaxReport[] = [];
      const formData = new FormData();

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        formData.append("files", file);

        const buffer = await file.arrayBuffer();
        const parsed = parseTaxReport(buffer, file.name);
        if (parsed) {
          const combined = combineTaxReports([{ ...parsed, filename: file.name }]);
          parsedReports.push(...combined);
        }
      }

      // Also send to backend API to persist to disk in local mode
      try {
        const res = await fetch("/api/upload-reports", {
          method: "POST",
          body: formData,
        });
        if (res.ok) {
          const json = await res.json();
          if (json.data?.taxReports) {
            addTaxReports(json.data.taxReports);
            setIsUploading(false);
            return;
          }
        }
      } catch (backendErr) {
        console.warn("Backend tax upload failed, falling back to client store:", backendErr);
      }

      if (parsedReports.length > 0) {
        addTaxReports(parsedReports);
      }
    } catch (err) {
      console.error("Error processing tax file upload:", err);
      alert("Failed to parse tax report. Please make sure it is a valid Groww Capital Gains Excel report.");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const toggleTrades = (personId: string) => {
    setExpandedPersonTrades((prev) => ({
      ...prev,
      [personId]: !prev[personId],
    }));
  };

  const toggleHarvestingAdvisor = (personId: string) => {
    setExpandedHarvestingAdvisor((prev) => ({
      ...prev,
      [personId]: !prev[personId],
    }));
  };

  const toggleBrokerCharges = (personId: string) => {
    setExpandedBrokerCharges((prev) => ({
      ...prev,
      [personId]: !prev[personId],
    }));
  };

  const toggleTaxBreakdown = (personId: string) => {
    setShowTaxBreakdownDetails((prev) => ({
      ...prev,
      [personId]: !prev[personId],
    }));
  };

  const toggleConfig = (personId: string) => {
    setShowConfigForPerson((prev) => ({
      ...prev,
      [personId]: !prev[personId],
    }));
  };

  return (
    <div className="space-y-6">
      {/* Hidden file input for uploading statements */}
      <input
        type="file"
        ref={fileInputRef}
        onChange={handleTaxFileUpload}
        accept=".xlsx"
        className="hidden"
        multiple
      />

      {/* Top Header Card */}
      <div className="bg-card border border-border rounded-xl p-5 shadow-2xs space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 rounded-lg">
                <Receipt className="h-5 w-5" />
              </div>
              <h2 className="text-xl font-bold tracking-tight text-foreground">
                Taxes & Capital Gains Center
              </h2>
              <Badge variant="outline" className="border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
                FY 2026-27 (Post-Budget 2024 Rules)
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Realized capital gains, Indian tax liability under Union Budget 2024 (12.5% LTCG above ₹1.25L, 20% STCG, Sec 50AA Debt slab rate), tax harvesting headroom, and broker charge savings advisor.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="default"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              disabled={isUploading}
              className="h-8.5 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium shadow-2xs"
            >
              <UploadCloud className="h-3.5 w-3.5" />
              {isUploading ? "Parsing Statement..." : "Upload Tax Report (.xlsx)"}
            </Button>
          </div>
        </div>

        {/* Indian Tax Rules Info Strip */}
        <div className="bg-muted/40 border border-border/60 rounded-lg p-3 text-xs text-muted-foreground grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-500 mt-0.5 shrink-0" />
            <div>
              <span className="font-semibold text-foreground">Equity LTCG (Sec 112A): </span>
              <span>12.5% on gains exceeding ₹1.25 Lakh exemption limit. First ₹1.25L is 100% tax-free!</span>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Coins className="h-4 w-4 text-amber-500 mt-0.5 shrink-0" />
            <div>
              <span className="font-semibold text-foreground">Gold & Commodities (Sec 112): </span>
              <span>Flat 12.5% without indexation (held &gt; 24m). No ₹1.25L exemption.</span>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Percent className="h-4 w-4 text-rose-500 mt-0.5 shrink-0" />
            <div>
              <span className="font-semibold text-foreground">Equity STCG (Sec 111A): </span>
              <span>Flat 20% tax on gains held for 12 months or less (+ 4% Health & Education cess).</span>
            </div>
          </div>
          <div className="flex items-start gap-2">
            <Building2 className="h-4 w-4 text-blue-500 mt-0.5 shrink-0" />
            <div>
              <span className="font-semibold text-foreground">Debt & Other Funds (Sec 50AA): </span>
              <span>Taxed at individual slab rate (purchased on/after April 1, 2023 without indexation).</span>
            </div>
          </div>
        </div>
      </div>

      {/* Family Summary Cards (Shown when "ALL" or multiple members are displayed) */}
      {peopleToDisplay.length > 1 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <Scale className="h-4 w-4 text-primary" />
              Combined Family Tax & Harvesting Summary ({peopleToDisplay.length} Members)
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* Total Realized Gains */}
            <Card className="border border-border/70 shadow-2xs bg-gradient-to-br from-card to-card/50">
              <CardContent className="p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium">Total Realized Gains</span>
                  <div className={`p-1.5 rounded-md ${familySummary.totalRealizedGains >= 0 ? "bg-emerald-500/10 text-emerald-600" : "bg-rose-500/10 text-rose-600"}`}>
                    {familySummary.totalRealizedGains >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
                  </div>
                </div>
                <div className="text-2xl font-bold tracking-tight text-foreground">
                  ₹{formatINR(familySummary.totalRealizedGains)}
                </div>
                <div className="text-[11px] text-muted-foreground flex items-center justify-between">
                  <span>STCG & Debt: ₹{formatINR(personBreakdowns.reduce((s, p) => s + p.breakdown.equitySTCG + p.breakdown.debtSpecifiedSTCG + p.breakdown.debtSpecifiedLTCG + p.breakdown.debtUnspecifiedSTCG + p.breakdown.goldSTCG, 0))}</span>
                  <span>LTCG (Eq+Gold): ₹{formatINR(personBreakdowns.reduce((s, p) => s + p.breakdown.equityLTCG + p.breakdown.goldLTCG, 0))}</span>
                </div>
              </CardContent>
            </Card>

            {/* Total Estimated Tax Liability */}
            <Card className="border border-border/70 shadow-2xs bg-gradient-to-br from-card to-card/50">
              <CardContent className="p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium">
                    {familySummary.totalAdvanceTaxPaid > 0 ? "Net Tax Payable" : "Total Estimated Tax"}
                  </span>
                  <div className="p-1.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400">
                    <Receipt className="h-4 w-4" />
                  </div>
                </div>
                <div className={`text-2xl font-bold tracking-tight ${familySummary.totalNetTaxPayable === 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                  ₹{formatINR(familySummary.totalNetTaxPayable)}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {familySummary.totalAdvanceTaxPaid > 0 ? (
                    <span>
                      Gross: ₹{formatINR(familySummary.totalTaxPayable)} • Paid: ₹{formatINR(familySummary.totalAdvanceTaxPaid)}
                      {familySummary.totalRefundDue > 0 && (
                        <span className="text-emerald-600 dark:text-emerald-400 font-medium"> • Refund: ₹{formatINR(familySummary.totalRefundDue)}</span>
                      )}
                    </span>
                  ) : (
                    "Includes 4% Health & Education Cess"
                  )}
                </div>
              </CardContent>
            </Card>

            {/* Total LTCG Harvesting Headroom Remaining */}
            <Card className="border border-border/70 shadow-2xs bg-gradient-to-br from-card to-card/50">
              <CardContent className="p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium">Tax-Free LTCG Headroom</span>
                  <div className="p-1.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                    <Sparkles className="h-4 w-4" />
                  </div>
                </div>
                <div className="text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
                  ₹{formatINR(familySummary.totalLtcgHarvestingHeadroom)}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  ₹1.25L limit per person ({peopleToDisplay.length} × ₹1.25L capacity)
                </div>
              </CardContent>
            </Card>

            {/* Total Broker Charges Paid & Savings */}
            <Card className="border border-border/70 shadow-2xs bg-gradient-to-br from-card to-card/50">
              <CardContent className="p-4 space-y-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="font-medium">Broker Charges Paid</span>
                  <div className="p-1.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400">
                    <IndianRupee className="h-4 w-4" />
                  </div>
                </div>
                <div className="text-2xl font-bold tracking-tight text-foreground">
                  ₹{formatINR(familySummary.totalCurrentCharges)}
                </div>
                <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                  {familySummary.totalPotentialBrokerSavings > 0
                    ? `Save ~₹${formatINR(familySummary.totalPotentialBrokerSavings)} on Zerodha (after ₹354/yr AMC)`
                    : "Groww ₹0 Demat AMC is cost-effective"}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      )}

      {/* Dedicated Blocks For Each Person */}
      <div className="space-y-6">
        {personBreakdowns.map(({ person, report, breakdown, slabConfig, holdingsCount, lossHoldings, gainHoldings }) => {
          const isTradesExpanded = !!expandedPersonTrades[person.id];
          const isAdvisorExpanded = !!expandedHarvestingAdvisor[person.id];
          const isConfigExpanded = !!showConfigForPerson[person.id];
          const isTaxBreakdownExpanded = !!showTaxBreakdownDetails[person.id];
          const rawActiveTab = harvestingTab[person.id];
          const activeHarvestTab =
            rawActiveTab === "loss" || rawActiveTab === "st_loss"
              ? "loss"
              : rawActiveTab === "gain" || rawActiveTab === "lt_gain"
              ? "gain"
              : breakdown.equitySTCG > 0 && breakdown.ltcgHarvestingHeadroomRemaining === 0
              ? "loss"
              : "gain";
          const activeHarvestSort = harvestingSortBy[person.id] || "weakness";
          const hasReport = !!report;
          const trades = report?.trades || [];

          // Split loss holdings into Short-Term (Sec 70(2) eligible) vs Long-Term (Sec 70(3))
          const stLossHoldings = lossHoldings.filter((h) => h.isShortTerm);
          const ltLossHoldings = lossHoldings.filter((h) => !h.isShortTerm);

          const actionPriority: Record<string, number> = { EXIT: 0, REDUCE: 1, REVIEW: 2, KEEP: 3 };

          const sortHoldings = <T extends { score: number; action: string; returnPercentage: number; absoluteReturn: number }>(list: T[]) => {
            return [...list].sort((a, b) => {
              if (activeHarvestSort === "score") {
                const pA = actionPriority[a.action] ?? 3;
                const pB = actionPriority[b.action] ?? 3;
                if (pA !== pB) return pA - pB;
                return a.score - b.score;
              }
              if (activeHarvestSort === "loss" || activeHarvestSort === "gain") {
                return a.absoluteReturn - b.absoluteReturn;
              }
              return a.returnPercentage - b.returnPercentage;
            });
          };

          // Split gain holdings into Long-Term (Sec 112A eligible) vs Short-Term (Held <= 1 yr, ineligible for Sec 112A)
          const ltGainHoldings = gainHoldings.filter((h) => h.isLongTerm);

          const sortedStLossHoldings = sortHoldings(stLossHoldings);
          const sortedLtLossHoldings = sortHoldings(ltLossHoldings);

          // Objective fund weakness scoring for Tax Harvesting:
          // Evaluates Fund Rating (1★ to 5★), 3Y/1Y returns, and Expense Ratio (NOT personal purchase XIRR/timing).
          const getFundWeaknessScore = (h: typeof ltGainHoldings[0]) => {
            let weakness = 0;

            // 1. Fund Rating (Groww / Crisil 1★ to 5★):
            // Low rating is the most critical red flag
            if (h.fundRating === 1) weakness += 600;
            else if (h.fundRating === 2) weakness += 400;
            else if (h.fundRating === 3) weakness += 100;
            else if (h.fundRating === 4) weakness -= 250; // Protect 4★
            else if (h.fundRating === 5) weakness -= 500; // Heavily protect 5★

            // 2. Fund Performance: 3-Year Return (objective annualized CAGR)
            if (h.return3y !== undefined) {
              if (h.return3y < 8) weakness += 350;       // Severely lagging
              else if (h.return3y < 12) weakness += 200; // Trailing Nifty 50 benchmark
              else if (h.return3y < 15) weakness += 80;  // Mediocre
              else if (h.return3y >= 20) weakness -= 200; // Strong compounder
            }

            // 3. Fund Performance: 1-Year Return
            if (h.return1y !== undefined) {
              if (h.return1y < 5) weakness += 180;
              else if (h.return1y < 10) weakness += 90;
              else if (h.return1y >= 20) weakness -= 100;
            }

            // 4. High Expense Ratio (>0.9% in direct / expensive regular fund)
            if (h.expenseRatio && h.expenseRatio > 0.8) {
              if (h.expenseRatio >= 1.5) weakness += 220;
              else if (h.expenseRatio >= 1.2) weakness += 140;
              else weakness += 60;
            }

            // 5. Portfolio Health Action & Health Score
            const p = actionPriority[h.action] ?? 3;
            weakness += (3 - p) * 100; // EXIT (+300), REDUCE (+150)
            weakness += (100 - h.score) * 1.5;

            return weakness;
          };

          const sortedLtGainHoldings = [...ltGainHoldings].sort((a, b) => {
            if (activeHarvestSort === "rating") {
              const rA = a.fundRating > 0 ? a.fundRating : 99;
              const rB = b.fundRating > 0 ? b.fundRating : 99;
              if (rA !== rB) return rA - rB; // lowest rating first
              return (a.return3y ?? 999) - (b.return3y ?? 999);
            }
            if (activeHarvestSort === "expense") {
              return (b.expenseRatio || 0) - (a.expenseRatio || 0); // highest expense first
            }
            if (activeHarvestSort === "score") {
              const pA = actionPriority[a.action] ?? 3;
              const pB = actionPriority[b.action] ?? 3;
              if (pA !== pB) return pA - pB;
              return a.score - b.score;
            }
            if (activeHarvestSort === "gain") {
              return b.absoluteReturn - a.absoluteReturn;
            }
            if (activeHarvestSort === "loss") {
              return b.absoluteReturn - a.absoluteReturn;
            }
            // Default "weakness" / "return": worst rated, worst 1y/3y returns, high expense first!
            const wA = getFundWeaknessScore(a);
            const wB = getFundWeaknessScore(b);
            if (wA !== wB) return wB - wA;
            const r3yA = a.return3y ?? a.return1y ?? 999;
            const r3yB = b.return3y ?? b.return1y ?? 999;
            return r3yA - r3yB;
          });

          // Headroom & Curated Gain Harvesting Selection
          const headroomRemaining = breakdown.ltcgHarvestingHeadroomRemaining;
          let cumulativeGain = 0;
          const suggestedGainHarvesting: {
            holding: typeof sortedLtGainHoldings[0];
            gainToHarvest: number;
            cumulativeGain: number;
            rebalanceReason: string;
          }[] = [];

          if (headroomRemaining > 0) {
            for (const h of sortedLtGainHoldings) {
              if (cumulativeGain >= headroomRemaining && suggestedGainHarvesting.length >= 2) break;
              if (suggestedGainHarvesting.length >= 4) break;

              const gainFromThis = Math.min(h.absoluteReturn, Math.max(0, headroomRemaining - cumulativeGain));
              cumulativeGain += h.absoluteReturn;

              let rebalanceReason = "";
              if (h.fundRating > 0 && h.fundRating <= 2) {
                rebalanceReason = `Rated ${h.fundRating}★ (bottom tier)${h.return3y !== undefined ? ` with 3Y return of ${h.return3y.toFixed(1)}%` : ""}. Prime candidate to exit 100% tax-free and rebalance into top-tier funds.`;
              } else if (h.return3y !== undefined && h.return3y < 12) {
                rebalanceReason = `3-Year return of ${h.return3y.toFixed(1)}% trails equity index benchmark. Exit tax-free under Section 112A to reallocate into stronger compounders.`;
              } else if (h.expenseRatio && h.expenseRatio > 1.2) {
                rebalanceReason = `High expense ratio of ${h.expenseRatio.toFixed(2)}% eroding net returns. Sell tax-free to switch to a lower-cost alternative.`;
              } else if (h.action === "EXIT" || h.score < 60) {
                rebalanceReason = `Health score is low (${h.score}/100) • ${h.action}. Prime candidate to exit 100% tax-free.`;
              } else if (h.return1y !== undefined && h.return1y < 8) {
                rebalanceReason = `1-Year return (${h.return1y.toFixed(1)}%) lagging broader equity market.`;
              } else {
                rebalanceReason = `Sell to lock in gains tax-free under Section 112A and immediately rebuy to step up cost basis with ₹0 tax liability.`;
              }

              suggestedGainHarvesting.push({
                holding: h,
                gainToHarvest: gainFromThis > 0 ? gainFromThis : h.absoluteReturn,
                cumulativeGain: Math.min(cumulativeGain, headroomRemaining),
                rebalanceReason,
              });
            }
          }

          const totalSuggestedGain = suggestedGainHarvesting.reduce((sum, s) => sum + s.gainToHarvest, 0);
          const headroomFulfillmentPct = headroomRemaining > 0
            ? Math.min(100, Math.round((totalSuggestedGain / headroomRemaining) * 100))
            : 100;
          const potentialGainTaxSaved = totalSuggestedGain * 0.125 * (1 + CESS_RATE);

          // Curated Short-Term Loss Harvesting Selection
          const stcgToOffset = breakdown.equitySTCG;
          let cumulativeLoss = 0;
          const suggestedLossHarvesting: {
            holding: typeof sortedStLossHoldings[0];
            lossToHarvest: number;
            taxSaved: number;
            offsetReason: string;
          }[] = [];

          if (stcgToOffset > 0) {
            for (const h of sortedStLossHoldings) {
              if (cumulativeLoss >= stcgToOffset) break;
              if (suggestedLossHarvesting.length >= 3) break;

              const lossAmount = Math.abs(h.absoluteReturn);
              const lossToHarvest = Math.min(lossAmount, Math.max(0, stcgToOffset - cumulativeLoss));
              cumulativeLoss += lossAmount;
              const taxSaved = lossToHarvest * STCG_EQUITY_TAX_RATE * (1 + CESS_RATE);

              suggestedLossHarvesting.push({
                holding: h,
                lossToHarvest,
                taxSaved,
                offsetReason: `Under Section 70(2), booking this -${Math.abs(h.returnPercentage).toFixed(1)}% loss wipes out ₹${formatINR(lossToHarvest)} of your ₹${formatINR(stcgToOffset)} realized STCG, saving ₹${formatINR(taxSaved)} in cash tax.`,
              });
            }
          }
          const potentialLossTaxSaved = suggestedLossHarvesting.reduce((sum, s) => sum + s.taxSaved, 0);

          // Filter trades
          const q = (tradeSearchQuery[person.id] || "").toLowerCase().trim();
          const tType = tradeTypeFilter[person.id] || "ALL";

          const filteredTrades = trades.filter((t) => {
            if (tType === "debt" && !t.category?.includes("Debt")) return false;
            if (tType === "gold" && !t.category?.includes("Gold")) return false;
            if (tType === "equity" && (t.category?.includes("Debt") || t.category?.includes("Gold"))) return false;
            if (tType !== "ALL" && tType !== "debt" && tType !== "gold" && tType !== "equity" && t.tradeType !== tType) return false;
            if (q) {
              const nameMatch = t.name.toLowerCase().includes(q);
              const isinMatch = (t.isin || "").toLowerCase().includes(q);
              return nameMatch || isinMatch;
            }
            return true;
          });

          const activeTradeView = tradeViewMode[person.id] || "grouped";
          const allGroupedTradesCount = aggregateRealizedTrades(trades).length;
          const groupedTrades = aggregateRealizedTrades(filteredTrades);
          const filteredTotals = filteredTrades.reduce(
            (acc, t) => ({
              buyValue: acc.buyValue + (Number.isFinite(t.buyValue) ? t.buyValue : 0),
              sellValue: acc.sellValue + (Number.isFinite(t.sellValue) ? t.sellValue : 0),
              pnl: acc.pnl + (Number.isFinite(t.realizedPnL) ? t.realizedPnL : 0),
            }),
            { buyValue: 0, sellValue: 0, pnl: 0 }
          );
          const filteredTotalReturnPct =
            filteredTotals.buyValue > 0 ? (filteredTotals.pnl / filteredTotals.buyValue) * 100 : 0;

          return (
            <div
              key={person.id}
              className="bg-card border border-border/90 rounded-2xl shadow-sm overflow-hidden transition-all"
            >
              {/* Person Header Banner */}
              <div className="px-5 py-4 bg-muted/30 border-b border-border/70 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="h-9 w-9 rounded-full bg-primary/10 text-primary font-bold flex items-center justify-center text-sm">
                    {person.name.charAt(0)}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-bold text-base text-foreground">{person.name}</h3>
                      {hasReport ? (
                        <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 text-[11px] font-semibold gap-1">
                          <CheckCircle2 className="h-3 w-3" /> Report Uploaded
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30 text-[11px] font-semibold gap-1">
                          <AlertCircle className="h-3 w-3" /> No Report Uploaded
                        </Badge>
                      )}
                      {report?.ucc && (
                        <span className="text-xs text-muted-foreground font-mono">UCC: {report.ucc}</span>
                      )}
                      {report?.pan && (
                        <span className="text-xs text-muted-foreground font-mono">PAN: {report.pan}</span>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground flex items-center gap-2 mt-0.5">
                      <span>{report?.financialYear || "FY 2026-27"}</span>
                      <span>•</span>
                      <span>Income Tax Slab: <strong>{(breakdown.slabRate * 100).toFixed(0)}%</strong> ({breakdown.regime === "new" ? "New Regime" : "Old Regime"})</span>
                      <span>•</span>
                      <span>Active Holdings: {holdingsCount}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => toggleConfig(person.id)}
                    className="h-8 text-xs gap-1.5"
                    title="Customize approximate annual income or tax slab"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>{isConfigExpanded ? "Hide Slab Settings" : "Configure Tax Slab"}</span>
                  </Button>

                  {!hasReport && (
                    <Button
                      variant="default"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      className="h-8 text-xs gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-medium"
                    >
                      <UploadCloud className="h-3.5 w-3.5" />
                      <span>Upload Statement</span>
                    </Button>
                  )}
                </div>
              </div>

              {/* Collapsible Tax Slab / Income Estimator Bar */}
              {isConfigExpanded && (
                <div className="px-5 py-4 bg-muted/60 border-b border-border/70 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <SlidersHorizontal className="h-3.5 w-3.5 text-primary" />
                        Income Tax Bracket & Regime Settings for {person.name}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Configure exact salary, interest income, or approximate taxable income to accurately calculate Section 50AA debt fund taxes, marginal slab rates, and Section 87A rebate eligibility.
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-muted-foreground">Regime:</span>
                      <div className="flex rounded-md border border-border p-0.5 bg-background">
                        <button
                          onClick={() => {
                            const sal = slabConfig.annualSalary || 0;
                            const stdDed = sal > 0 ? 75000 : 0;
                            const intr = slabConfig.interestIncome || 0;
                            const oth = slabConfig.otherIncome || 0;
                            const net = sal > 0 || intr > 0 || oth > 0 ? Math.max(0, sal - stdDed + intr + oth) : (slabConfig.slabRate === 0 ? 0 : slabConfig.approximateIncome);
                            const rate = slabConfig.slabRate === 0 ? 0 : getSlabRateFromIncome(net, "new");
                            setTaxSlabConfig(person.id, {
                              regime: "new",
                              standardDeduction: stdDed,
                              approximateIncome: net,
                              slabRate: rate,
                            });
                          }}
                          className={`px-2.5 py-1 text-xs rounded font-medium transition-colors ${breakdown.regime === "new" ? "bg-primary text-primary-foreground font-semibold" : "text-muted-foreground hover:text-foreground"}`}
                        >
                          New (FY 26-27)
                        </button>
                        <button
                          onClick={() => {
                            const sal = slabConfig.annualSalary || 0;
                            const stdDed = sal > 0 ? 50000 : 0;
                            const intr = slabConfig.interestIncome || 0;
                            const oth = slabConfig.otherIncome || 0;
                            const d80c = slabConfig.deductions80C || 0;
                            const d80d = slabConfig.deductions80D || 0;
                            const net = sal > 0 || intr > 0 || oth > 0 ? Math.max(0, sal - stdDed + intr + oth - d80c - d80d) : (slabConfig.slabRate === 0 ? 0 : slabConfig.approximateIncome);
                            const rate = slabConfig.slabRate === 0 ? 0 : getSlabRateFromIncome(net, "old");
                            setTaxSlabConfig(person.id, {
                              regime: "old",
                              standardDeduction: stdDed,
                              approximateIncome: net,
                              slabRate: rate,
                            });
                          }}
                          className={`px-2.5 py-1 text-xs rounded font-medium transition-colors ${breakdown.regime === "old" ? "bg-primary text-primary-foreground font-semibold" : "text-muted-foreground hover:text-foreground"}`}
                        >
                          Old Regime
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Detailed Income Inputs Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-1">
                    <div>
                      <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                        Annual Gross Salary (₹)
                      </label>
                      <Input
                        type="number"
                        placeholder="e.g. 600000"
                        value={slabConfig.annualSalary !== undefined ? slabConfig.annualSalary : ""}
                        onChange={(e) => {
                          const valStr = e.target.value;
                          const sal = valStr === "" ? 0 : Number(valStr);
                          const reg = breakdown.regime;
                          const stdDed = sal > 0 ? (reg === "old" ? 50000 : 75000) : 0;
                          const intr = slabConfig.interestIncome || 0;
                          const oth = slabConfig.otherIncome || 0;
                          const d80c = slabConfig.deductions80C || 0;
                          const d80d = slabConfig.deductions80D || 0;
                          const net = Math.max(0, sal - stdDed + intr + oth - (reg === "old" ? d80c + d80d : 0));
                          const rate = getSlabRateFromIncome(net, reg);
                          setTaxSlabConfig(person.id, {
                            annualSalary: sal,
                            standardDeduction: stdDed,
                            approximateIncome: net,
                            slabRate: rate,
                          });
                        }}
                        className="h-8 text-xs font-mono bg-background"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                        Standard Deduction (₹)
                      </label>
                      <Input
                        type="number"
                        placeholder={breakdown.regime === "old" ? "50000" : "75000"}
                        value={slabConfig.standardDeduction !== undefined ? slabConfig.standardDeduction : (slabConfig.annualSalary ? (breakdown.regime === "old" ? 50000 : 75000) : "")}
                        onChange={(e) => {
                          const stdDed = Number(e.target.value) || 0;
                          const sal = slabConfig.annualSalary || 0;
                          const intr = slabConfig.interestIncome || 0;
                          const oth = slabConfig.otherIncome || 0;
                          const reg = breakdown.regime;
                          const d80c = slabConfig.deductions80C || 0;
                          const d80d = slabConfig.deductions80D || 0;
                          const net = Math.max(0, sal - stdDed + intr + oth - (reg === "old" ? d80c + d80d : 0));
                          const rate = getSlabRateFromIncome(net, reg);
                          setTaxSlabConfig(person.id, {
                            standardDeduction: stdDed,
                            approximateIncome: net,
                            slabRate: rate,
                          });
                        }}
                        className="h-8 text-xs font-mono bg-background"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                        Bank / FD Interest (₹)
                      </label>
                      <Input
                        type="number"
                        placeholder="e.g. 10000"
                        value={slabConfig.interestIncome || ""}
                        onChange={(e) => {
                          const intr = Number(e.target.value) || 0;
                          const sal = slabConfig.annualSalary || 0;
                          const reg = breakdown.regime;
                          const stdDed = sal > 0 ? (slabConfig.standardDeduction ?? (reg === "old" ? 50000 : 75000)) : 0;
                          const oth = slabConfig.otherIncome || 0;
                          const d80c = slabConfig.deductions80C || 0;
                          const d80d = slabConfig.deductions80D || 0;
                          const net = Math.max(0, sal - stdDed + intr + oth - (reg === "old" ? d80c + d80d : 0));
                          const rate = getSlabRateFromIncome(net, reg);
                          setTaxSlabConfig(person.id, {
                            interestIncome: intr,
                            approximateIncome: net,
                            slabRate: rate,
                          });
                        }}
                        className="h-8 text-xs font-mono bg-background"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-medium text-muted-foreground block mb-1">
                        Other Income (₹)
                      </label>
                      <Input
                        type="number"
                        placeholder="0"
                        value={slabConfig.otherIncome || ""}
                        onChange={(e) => {
                          const oth = Number(e.target.value) || 0;
                          const sal = slabConfig.annualSalary || 0;
                          const reg = breakdown.regime;
                          const stdDed = sal > 0 ? (slabConfig.standardDeduction ?? (reg === "old" ? 50000 : 75000)) : 0;
                          const intr = slabConfig.interestIncome || 0;
                          const d80c = slabConfig.deductions80C || 0;
                          const d80d = slabConfig.deductions80D || 0;
                          const net = Math.max(0, sal - stdDed + intr + oth - (reg === "old" ? d80c + d80d : 0));
                          const rate = getSlabRateFromIncome(net, reg);
                          setTaxSlabConfig(person.id, {
                            otherIncome: oth,
                            approximateIncome: net,
                            slabRate: rate,
                          });
                        }}
                        className="h-8 text-xs font-mono bg-background"
                      />
                    </div>
                  </div>

                  {/* Computed Net Taxable Status & Presets */}
                  <div className="pt-2 border-t border-border/50 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 flex-wrap">
                      <div className="bg-background px-3 py-1.5 rounded-lg border border-border flex items-center gap-2">
                        <span className="text-muted-foreground">Net Taxable Regular Income:</span>
                        <span className="font-bold font-mono text-foreground">
                          ₹{formatINR(breakdown.taxableNormalIncome || breakdown.approximateIncome)}
                        </span>
                      </div>

                      {breakdown.is87ARebateEligible ? (
                        <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30 font-semibold gap-1 py-1">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Sec 87A Rebate Active (Normal Slab Tax is ₹0.00)
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="bg-muted text-muted-foreground border-border py-1">
                          No 87A Rebate (&gt; {breakdown.regime === "new" ? "₹12L" : "₹5L"})
                        </Badge>
                      )}
                    </div>

                    <div className="flex items-center gap-3 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-muted-foreground">Quick Preset:</span>
                        <select
                          value={breakdown.taxableNormalIncome ?? breakdown.approximateIncome}
                          onChange={(e) => {
                            const inc = Number(e.target.value);
                            const rate = inc === 0 ? 0 : getSlabRateFromIncome(inc, breakdown.regime);
                            setTaxSlabConfig(person.id, {
                              annualSalary: 0,
                              interestIncome: 0,
                              otherIncome: 0,
                              approximateIncome: inc,
                              slabRate: rate,
                            });
                          }}
                          className="h-7 text-xs rounded-md border border-border bg-background px-2 py-0.5 text-foreground"
                        >
                          <option value={0}>₹0 / Zero Salary (Non-Earning / Homemaker / Senior Citizen)</option>
                          <option value={400000}>Up to ₹4 Lakhs (0% Tax)</option>
                          <option value={600000}>₹4 - 8 Lakhs (5%)</option>
                          <option value={1000000}>₹8 - 12 Lakhs (10%)</option>
                          <option value={1400000}>₹12 - 16 Lakhs (15%)</option>
                          <option value={1800000}>₹16 - 20 Lakhs (20%)</option>
                          <option value={2200000}>₹20 - 24 Lakhs (25%)</option>
                          <option value={2500000}>Above ₹24 Lakhs (30%)</option>
                        </select>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-muted-foreground">Marginal Slab Rate:</span>
                        <select
                          value={breakdown.slabRate}
                          onChange={(e) => {
                            const rate = Number(e.target.value);
                            if (rate === 0) {
                              setTaxSlabConfig(person.id, {
                                slabRate: 0,
                                approximateIncome: 0,
                                annualSalary: 0,
                                interestIncome: 0,
                                otherIncome: 0,
                              });
                            } else {
                              const defaultIncomeForRate: Record<number, number> = {
                                0.05: 600000,
                                0.10: 1000000,
                                0.15: 1400000,
                                0.20: 1800000,
                                0.25: 2200000,
                                0.30: 2500000,
                              };
                              setTaxSlabConfig(person.id, {
                                slabRate: rate,
                                approximateIncome: slabConfig.annualSalary ? slabConfig.approximateIncome : (defaultIncomeForRate[rate] ?? 2500000),
                              });
                            }
                          }}
                          className="h-7 text-xs rounded-md border border-border bg-background px-2 py-0.5 text-foreground font-semibold"
                        >
                          <option value={0}>0%</option>
                          <option value={0.05}>5%</option>
                          <option value={0.10}>10%</option>
                          <option value={0.15}>15%</option>
                          <option value={0.20}>20%</option>
                          <option value={0.25}>25%</option>
                          <option value={0.30}>30%</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Person KPI Cards */}
              <div className="p-5 space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {/* Card 1: Short-Term & Debt Capital Gains */}
                  <Card className="border border-border/80 shadow-2xs">
                    <CardContent className="p-4 space-y-2">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span className="font-medium">
                          {breakdown.equitySTCG > 0 && (breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG) > 0
                            ? "Short-Term & Debt Gains"
                            : (breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG) > 0
                            ? "Debt Capital Gains (Sec 50AA)"
                            : "Short-Term Capital Gains"}
                        </span>
                        <Badge variant="outline" className="text-[10px] font-mono border-amber-500/30 text-amber-600 dark:text-amber-400">
                          {breakdown.equitySTCG > 0 && (breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG) > 0
                            ? "20% + Slab"
                            : (breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG) > 0
                            ? `@ ${(breakdown.slabRate * 100).toFixed(0)}% Slab`
                            : "@ 20%"}
                        </Badge>
                      </div>
                      <div className="text-2xl font-bold tracking-tight text-foreground">
                        ₹{formatINR(breakdown.equitySTCG + breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG + breakdown.debtUnspecifiedSTCG + breakdown.goldSTCG)}
                      </div>
                      <div className="text-[11px] text-muted-foreground pt-0.5 border-t border-border/50 space-y-0.5">
                        {breakdown.equitySTCG > 0 && (
                          <div className="flex items-center justify-between">
                            <span>Equity STCG (Sec 111A @ 20%):</span>
                            <span className="font-semibold text-rose-600 dark:text-rose-400">
                              ₹{formatINR(breakdown.taxOnEquitySTCG * (1 + CESS_RATE))}
                            </span>
                          </div>
                        )}
                        {(breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG) > 0 && (
                          <div className="flex items-center justify-between text-blue-700 dark:text-blue-400 font-medium">
                            <span>Debt Funds (Sec 50AA @ {(breakdown.slabRate * 100).toFixed(0)}%):</span>
                            <span className="font-semibold text-rose-600 dark:text-rose-400">
                              ₹{formatINR(breakdown.taxOnDebtSTCG * (1 + CESS_RATE))}
                            </span>
                          </div>
                        )}
                        {breakdown.goldSTCG > 0 && (
                          <div className="flex items-center justify-between text-amber-700 dark:text-amber-400 font-medium">
                            <span>Gold STCG (Sec 112 @ {(breakdown.slabRate * 100).toFixed(0)}%):</span>
                            <span className="font-semibold text-rose-600 dark:text-rose-400">
                              ₹{formatINR(breakdown.taxOnGoldSTCG * (1 + CESS_RATE))}
                            </span>
                          </div>
                        )}
                        {breakdown.equitySTCG === 0 && (breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG) === 0 && breakdown.goldSTCG === 0 && (
                          <div className="flex items-center justify-between">
                            <span>Tax @ 20% (+ 4% cess):</span>
                            <span className="font-semibold text-muted-foreground">₹0.00</span>
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>

                  {/* Card 2: Long-Term Capital Gains */}
                  <Card className="border border-border/80 shadow-2xs">
                    <CardContent className="p-4 space-y-2">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span className="font-medium">
                          {breakdown.goldLTCG > 0 ? "Long-Term Gains (Equity + Gold)" : "Long-Term Capital Gains"}
                        </span>
                        <Badge variant="outline" className="text-[10px] font-mono border-emerald-500/30 text-emerald-600 dark:text-emerald-400">
                          {breakdown.goldLTCG > 0 ? "Equity ₹1.25L Exempt | Gold 12.5%" : "₹1.25L Exempt"}
                        </Badge>
                      </div>
                      <div className="text-2xl font-bold tracking-tight text-foreground">
                        ₹{formatINR(breakdown.equityLTCG + breakdown.goldLTCG)}
                      </div>
                      <div className="text-[11px] text-muted-foreground pt-0.5 border-t border-border/50 space-y-0.5">
                        <div className="flex items-center justify-between">
                          <span>Equity LTCG (Sec 112A):</span>
                          <span className="font-semibold text-foreground">
                            ₹{formatINR(breakdown.equityLTCG)} {breakdown.taxableEquityLTCG > 0 ? `(Taxable: ₹${formatINR(breakdown.taxableEquityLTCG)})` : "(Tax-free)"}
                          </span>
                        </div>
                        {breakdown.goldLTCG > 0 && (
                          <div className="flex items-center justify-between text-amber-700 dark:text-amber-400 font-medium">
                            <span>Gold Funds (Sec 112 @ 12.5%):</span>
                            <span className="font-semibold text-foreground">
                              ₹{formatINR(breakdown.goldLTCG)} {breakdown.taxableGoldLTCG === 0 ? "(Exempt via Basic Exemption)" : `(Taxable: ₹${formatINR(breakdown.taxableGoldLTCG)})`}
                            </span>
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>

                  {/* Card 3: Total Estimated Tax Liability */}
                  <Card className="border border-border/80 shadow-2xs bg-rose-50/30 dark:bg-rose-950/10">
                    <CardContent className="p-4 space-y-2">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span className="font-medium text-rose-700 dark:text-rose-300">
                          {breakdown.advanceTaxPaid > 0 ? "Net Tax Payable" : "Total Tax Payable"}
                        </span>
                        <button
                          type="button"
                          onClick={() => toggleTaxBreakdown(person.id)}
                          className="text-[10px] text-muted-foreground hover:text-foreground flex items-center gap-1 underline decoration-dotted"
                          title="View exact calculation breakdown"
                        >
                          <span>{isTaxBreakdownExpanded ? "Hide Details" : "Why ₹" + formatINR(breakdown.totalTaxPayable) + "?"}</span>
                          <HelpCircle className="h-3 w-3 text-muted-foreground" />
                        </button>
                      </div>
                      <div className={`text-2xl font-bold tracking-tight ${breakdown.netTaxPayable === 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                        ₹{formatINR(breakdown.netTaxPayable)}
                      </div>
                      {breakdown.advanceTaxPaid > 0 && (
                        <div className="text-[10px] flex items-center justify-between text-muted-foreground">
                          <span>Gross Tax Liability: ₹{formatINR(breakdown.totalTaxPayable)}</span>
                          {breakdown.refundDue > 0 && (
                            <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                              Refund: ₹{formatINR(breakdown.refundDue)}
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border/50">
                        <label
                          htmlFor={`advance-tax-${person.id}`}
                          className="text-[10px] font-medium text-muted-foreground whitespace-nowrap"
                        >
                          Advance Tax Paid
                        </label>
                        <div className="relative w-24">
                          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground font-mono">
                            ₹
                          </span>
                          <Input
                            id={`advance-tax-${person.id}`}
                            type="number"
                            min={0}
                            placeholder="0"
                            value={slabConfig.advanceTaxPaid ? slabConfig.advanceTaxPaid : ""}
                            onChange={(e) => {
                              const val = e.target.value === "" ? 0 : Math.max(0, Number(e.target.value) || 0);
                              setTaxSlabConfig(person.id, { advanceTaxPaid: val });
                            }}
                            className="h-6 pl-5 pr-1.5 text-right text-[11px] font-mono bg-background"
                          />
                        </div>
                      </div>
                      <div className="text-[10px] text-muted-foreground pt-1 border-t border-border/50 space-y-0.5">
                        {breakdown.taxOnEquitySTCG > 0 && (
                          <div className="flex justify-between">
                            <span>STCG Tax (20% + 4% cess):</span>
                            <span className="font-semibold text-foreground">
                              ₹{formatINR(breakdown.taxOnEquitySTCG * (1 + CESS_RATE))}
                            </span>
                          </div>
                        )}
                        {breakdown.taxOnGoldLTCG > 0 && (
                          <div className="flex justify-between text-amber-700 dark:text-amber-400 font-medium">
                            <span>Gold LTCG (12.5% + 4% cess):</span>
                            <span className="font-semibold text-foreground">
                              +₹{formatINR(breakdown.taxOnGoldLTCG * (1 + CESS_RATE))}
                            </span>
                          </div>
                        )}
                        {breakdown.taxOnDebtSTCG > 0 && (
                          <div className="flex justify-between text-blue-700 dark:text-blue-400 font-medium">
                            <span>Debt Fund Tax (Sec 50AA @ {(breakdown.slabRate * 100).toFixed(0)}%):</span>
                            <span className="font-semibold text-foreground">
                              +₹{formatINR(breakdown.taxOnDebtSTCG * (1 + CESS_RATE))}
                            </span>
                          </div>
                        )}
                        {breakdown.taxOnDividends > 0 && (
                          <div className="flex justify-between text-amber-700 dark:text-amber-400 font-medium">
                            <span>Dividend Tax ({(breakdown.slabRate * 100).toFixed(0)}% slab):</span>
                            <span className="font-semibold text-foreground">
                              +₹{formatINR(breakdown.taxOnDividends * (1 + CESS_RATE))}
                            </span>
                          </div>
                        )}
                        {breakdown.taxOnEquityLTCG > 0 && (
                          <div className="flex justify-between">
                            <span>Equity LTCG (12.5% + 4% cess):</span>
                            <span className="font-semibold text-foreground">
                              +₹{formatINR(breakdown.taxOnEquityLTCG * (1 + CESS_RATE))}
                            </span>
                          </div>
                        )}
                        {breakdown.totalTaxPayable === 0 && (
                          <div className="flex justify-between text-emerald-600 dark:text-emerald-400">
                            <span>
                              {breakdown.unexhaustedBasicExemption > 0 && (breakdown.goldLTCGAbsorbedByBEL > 0 || breakdown.equitySTCGAbsorbedByBEL > 0 || breakdown.equityLTCGAbsorbedByBEL > 0)
                                ? "No Tax (Absorbed by Basic Exemption)"
                                : "No Tax Payable (Zero Liability)"}
                            </span>
                            <span className="font-semibold">₹0.00</span>
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>

                  {/* Card 4: Tax Harvesting Headroom */}
                  <Card className="border border-border/80 shadow-2xs bg-emerald-50/30 dark:bg-emerald-950/10">
                    <CardContent className="p-4 space-y-2">
                      <div className="flex items-center justify-between text-xs text-muted-foreground">
                        <span className="font-medium text-emerald-700 dark:text-emerald-300">Tax Harvesting Left</span>
                        <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          {breakdown.ltcgUtilizationPercentage.toFixed(1)}% Used
                        </span>
                      </div>
                      <div className="text-2xl font-bold tracking-tight text-emerald-600 dark:text-emerald-400">
                        ₹{formatINR(breakdown.ltcgHarvestingHeadroomRemaining)}
                      </div>
                      {/* Visual progress meter */}
                      <div className="space-y-1">
                        <div className="w-full bg-emerald-200/50 dark:bg-emerald-950/40 h-1.5 rounded-full overflow-hidden">
                          <div
                            className="bg-emerald-500 h-full rounded-full transition-all duration-500"
                            style={{ width: `${Math.min(100, breakdown.ltcgUtilizationPercentage)}%` }}
                          />
                        </div>
                        <div className="text-[10px] text-muted-foreground flex justify-between">
                          <span>Used: ₹{formatINR(breakdown.ltcgExempted)}</span>
                          <span>Max: ₹1,25,000</span>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </div>

                {/* Detailed Tax Math Explanation Banner */}
                {isTaxBreakdownExpanded && (
                  <div className="p-4 bg-rose-500/10 border border-rose-500/25 rounded-xl text-xs space-y-2 animate-in fade-in-50">
                    <div className="font-semibold text-rose-700 dark:text-rose-300 flex items-center justify-between">
                      <span className="flex items-center gap-1.5 font-bold">
                        <Receipt className="h-4 w-4" />
                        Exact Math Behind Total Tax Payable of ₹{formatINR(breakdown.totalTaxPayable)}:
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleTaxBreakdown(person.id)}
                        className="text-[10px] text-muted-foreground hover:text-foreground font-medium"
                      >
                        ✕ Close
                      </button>
                    </div>
                    <div className="space-y-1.5 text-muted-foreground text-[11px] pt-1">
                      {breakdown.equitySTCG > 0 ? (
                        <div className="space-y-0.5">
                          <div className="flex justify-between">
                            <span>
                              1. Equity STCG: ₹{formatINR(breakdown.equitySTCG)} realized gains
                              {breakdown.equitySTCGAbsorbedByBEL > 0
                                ? ` (₹${formatINR(breakdown.equitySTCGAbsorbedByBEL)} absorbed by Basic Exemption, taxable: ₹${formatINR(breakdown.taxableEquitySTCG)} @ 20% + 4% cess)`
                                : ` (taxed @ 20% = ₹${formatINR(breakdown.taxOnEquitySTCG)} + 4% cess = ₹${formatINR(breakdown.taxOnEquitySTCG * CESS_RATE)})`}:
                            </span>
                            <span className="font-semibold text-foreground">₹{formatINR(breakdown.taxOnEquitySTCG * (1 + CESS_RATE))}</span>
                          </div>
                          {breakdown.equitySTCGAbsorbedByBEL > 0 && (
                            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 pl-3 italic">
                              ↳ Benefit under Section 111A(1) Proviso: Unexhausted Basic Exemption Limit absorbed ₹{formatINR(breakdown.equitySTCGAbsorbedByBEL)} of STCG tax-free.
                            </div>
                          )}
                          {trades.length > 0 && (
                            <div className="text-[10px] text-muted-foreground pl-3 italic">
                              ↳ Realized trades breakdown: {trades.filter(t => t.tradeType === 'short_term').map(t => `${t.name}: ₹${formatINR(t.realizedPnL)}`).join(" + ")}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="flex justify-between">
                          <span>1. Equity STCG: ₹0.00 realized gains:</span>
                          <span className="font-semibold text-foreground">₹0.00</span>
                        </div>
                      )}
                      <div className="space-y-0.5">
                        <div className="flex justify-between">
                          <span>
                            2. Equity LTCG: ₹{formatINR(breakdown.equityLTCG)} {
                              breakdown.equityLTCG <= 125000
                                ? "is within the ₹1,25,000 exemption limit (Section 112A, Tax: ₹0.00)"
                                : breakdown.equityLTCGAbsorbedByBEL > 0
                                  ? `(exceeds ₹1.25L exemption by ₹${formatINR(breakdown.equityLTCG - 125000)}, with ₹${formatINR(breakdown.equityLTCGAbsorbedByBEL)} absorbed by Basic Exemption; taxable: ₹${formatINR(breakdown.taxableEquityLTCG)})`
                                  : `exceeds ₹1.25L exemption by ₹${formatINR(breakdown.taxableEquityLTCG)} (taxed @ 12.5% + 4% cess)`
                            }:
                          </span>
                          <span className="font-semibold text-foreground">₹{formatINR(breakdown.taxOnEquityLTCG * (1 + CESS_RATE))}</span>
                        </div>
                        {breakdown.equityLTCGAbsorbedByBEL > 0 && (
                          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 pl-3 italic">
                            ↳ Benefit under Section 112A(2) Proviso: Unexhausted Basic Exemption Limit absorbed ₹{formatINR(breakdown.equityLTCGAbsorbedByBEL)} of taxable LTCG.
                          </div>
                        )}
                      </div>
                      {breakdown.goldLTCG > 0 && (
                        <div className="space-y-0.5 text-amber-700 dark:text-amber-300 font-medium">
                          <div className="flex justify-between">
                            <span>
                              3. Gold Mutual Funds & ETFs (Sec 112): ₹{formatINR(breakdown.goldLTCG)} realized gains
                              {breakdown.goldLTCGAbsorbedByBEL > 0
                                ? ` (₹${formatINR(breakdown.goldLTCGAbsorbedByBEL)} absorbed by Basic Exemption Limit; taxable: ₹${formatINR(breakdown.taxableGoldLTCG)})`
                                : ` (taxed @ 12.5% without indexation = ₹${formatINR(breakdown.taxOnGoldLTCG)} + 4% cess = ₹${formatINR(breakdown.taxOnGoldLTCG * CESS_RATE)})`}:
                            </span>
                            <span className="font-semibold text-foreground">
                              {breakdown.taxOnGoldLTCG > 0 ? `+₹${formatINR(breakdown.taxOnGoldLTCG * (1 + CESS_RATE))}` : "₹0.00"}
                            </span>
                          </div>
                          {breakdown.goldLTCGAbsorbedByBEL > 0 && (
                            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 pl-3 italic">
                              ↳ Benefit under Section 112(1) Proviso: As a resident individual, your unexhausted Basic Exemption Limit (₹{formatINR(breakdown.basicExemptionLimit)}) absorbs ₹{formatINR(breakdown.goldLTCGAbsorbedByBEL)} of Gold LTCG tax-free.
                            </div>
                          )}
                          <div className="text-[10px] text-muted-foreground pl-3 italic">
                            ↳ Note: Gold mutual funds holding &lt;65% domestic equity are classified as Non-Equity (Sec 112) and taxed at 12.5% LTCG after 24 months, with shortfall adjustment against Basic Exemption.
                          </div>
                        </div>
                      )}
                      {(breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG) > 0 && (
                        <div className="space-y-0.5 text-blue-700 dark:text-blue-300 font-medium">
                          <div className="flex justify-between">
                            <span>
                              {breakdown.goldLTCG > 0 ? "4" : "3"}. Debt Mutual Funds (Sec 50AA): ₹{formatINR(breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG)} deemed STCG, taxed at {breakdown.taxOnDebtSTCG === 0 ? "0%" : `${(breakdown.slabRate * 100).toFixed(0)}%`} slab rate (= ₹{formatINR(breakdown.taxOnDebtSTCG)}) + 4% cess (= ₹{formatINR(breakdown.taxOnDebtSTCG * CESS_RATE)}):
                            </span>
                            <span className="font-semibold text-foreground">+₹{formatINR(breakdown.taxOnDebtSTCG * (1 + CESS_RATE))}</span>
                          </div>
                          {breakdown.taxOnDebtSTCG === 0 && breakdown.taxableDebtSTCG === 0 ? (
                            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 pl-3 italic">
                              ↳ Within Basic Exemption Limit: ₹{formatINR(breakdown.debtSpecifiedSTCG + breakdown.debtSpecifiedLTCG)} falls completely within the ₹{formatINR(breakdown.basicExemptionLimit)} Basic Exemption Limit (0% tax).
                            </div>
                          ) : breakdown.taxOnDebtSTCG === 0 && breakdown.is87ARebateEligible ? (
                            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 pl-3 italic">
                              ↳ Section 87A Rebate: Total taxable income is within the ₹{breakdown.regime === "new" ? "12,00,000" : "5,00,000"} rebate limit, reducing tax on Sec 50AA slab-rate debt gains to ₹0.
                            </div>
                          ) : (breakdown.annualSalary !== undefined && breakdown.annualSalary > 0) ? (
                            <div className="text-[10px] text-muted-foreground pl-3 italic">
                              ↳ Based on ₹{formatINR(breakdown.taxableNormalIncome || 0)} normal taxable income (Salary ₹{formatINR(breakdown.annualSalary)} - Standard Deduction ₹{formatINR(breakdown.standardDeduction || 0)} + Interest ₹{formatINR(breakdown.interestIncome || 0)}) under {breakdown.regime === "new" ? "New Regime" : "Old Regime"}.
                            </div>
                          ) : (
                            <div className="text-[10px] text-muted-foreground pl-3 italic">
                              ↳ Taxed at configured {breakdown.regime === "new" ? "New Regime" : "Old Regime"} slab rate ({(breakdown.slabRate * 100).toFixed(0)}%) on ₹{formatINR(breakdown.taxableDebtSTCG)} above Basic Exemption.
                            </div>
                          )}
                        </div>
                      )}
                      {breakdown.dividends > 0 && (
                        <div className="flex justify-between text-amber-700 dark:text-amber-300 font-medium">
                          <span>
                            {breakdown.goldLTCG > 0 ? "5" : "4"}. Dividend Income: ₹{formatINR(breakdown.dividends)} taxed at {(breakdown.slabRate * 100).toFixed(0)}% slab rate (= ₹{formatINR(breakdown.taxOnDividends)}) + 4% cess (= ₹{formatINR(breakdown.taxOnDividends * CESS_RATE)}):
                          </span>
                          <span className="font-semibold text-foreground">+₹{formatINR(breakdown.taxOnDividends * (1 + CESS_RATE))}</span>
                        </div>
                      )}
                      <div className="flex justify-between font-bold text-foreground pt-1.5 border-t border-rose-500/25 text-xs">
                        <span>Total Tax Liability:</span>
                        <span className="text-rose-600 dark:text-rose-400 font-mono">₹{formatINR(breakdown.totalTaxPayable)}</span>
                      </div>
                      {breakdown.advanceTaxPaid > 0 && (
                        <>
                          <div className="flex justify-between text-emerald-700 dark:text-emerald-400 font-medium">
                            <span>Less: Advance Tax Paid:</span>
                            <span className="font-mono">-₹{formatINR(breakdown.advanceTaxPaid)}</span>
                          </div>
                          <div className="flex justify-between font-bold text-foreground pt-1 border-t border-rose-500/25 text-xs">
                            <span>{breakdown.refundDue > 0 ? "Excess Paid / Refund Due:" : "Net Balance Tax Payable:"}</span>
                            <span className={`font-mono ${breakdown.refundDue > 0 || breakdown.netTaxPayable === 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                              ₹{formatINR(breakdown.refundDue > 0 ? breakdown.refundDue : breakdown.netTaxPayable)}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {/* Collapsible Smart Tax Harvesting & Exit Recommendations (Hidden behind collapse by default) */}
                <div className="border border-border/80 rounded-xl overflow-hidden bg-card shadow-2xs">
                  <button
                    type="button"
                    onClick={() => toggleHarvestingAdvisor(person.id)}
                    className="w-full px-4 py-3.5 bg-muted/30 hover:bg-muted/50 transition-colors flex items-center justify-between text-left"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="p-1.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
                        <Sparkles className="h-4 w-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-xs text-foreground">
                            Smart Tax Harvesting: Worst Holdings to Exit (Rebalance & Tax Exemption)
                          </span>
                          {breakdown.equitySTCG > 0 && (
                            <Badge variant="outline" className="text-[10px] bg-rose-500/10 text-rose-600 border-rose-500/30 font-semibold">
                              Offset ₹{formatINR(breakdown.equitySTCG)} STCG
                            </Badge>
                          )}
                          <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 border-emerald-500/30 font-semibold">
                            ₹{formatINR(breakdown.ltcgHarvestingHeadroomRemaining)} Headroom
                          </Badge>
                        </div>
                        <p className="text-[11px] text-muted-foreground mt-0.5">
                          {breakdown.ltcgHarvestingHeadroomRemaining > 0
                            ? `Curated suggestions to fulfill up to ₹${formatINR(breakdown.ltcgHarvestingHeadroomRemaining)} tax-free headroom by pruning worst-rated & lowest-performing equity funds.`
                            : "Section 112A ₹1.25L exemption limit fully utilized for this financial year."}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Badge variant="secondary" className="text-[10px]">
                        {isAdvisorExpanded ? "Click to collapse" : "Click to view suggestions"}
                      </Badge>
                      {isAdvisorExpanded ? (
                        <ChevronUp className="h-4 w-4 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-muted-foreground" />
                      )}
                    </div>
                  </button>

                  {isAdvisorExpanded && (
                    <div className="p-4 space-y-3 border-t border-border/60 bg-card">
                      {/* Sub-Tabs: Gain Harvesting Suggestions vs Short-Term Loss Suggestions */}
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 border-b border-border/60 pb-3">
                        <div className="flex rounded-lg border border-border p-1 bg-muted/40 gap-1 flex-wrap">
                          <button
                            type="button"
                            onClick={() =>
                              setHarvestingTab((prev) => ({
                                ...prev,
                                [person.id]: "gain",
                              }))
                            }
                            className={`px-3 py-1.5 text-xs rounded-md font-semibold transition-all flex items-center gap-1.5 ${
                              activeHarvestTab === "gain"
                                ? "bg-background text-emerald-600 shadow-xs border border-border"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <TrendingUp className="h-3.5 w-3.5" />
                            <span>Tax-Free Gain Harvesting (Sec 112A)</span>
                            {headroomRemaining > 0 && (
                              <Badge variant="outline" className="text-[10px] ml-1 bg-emerald-500/10 text-emerald-600 border-emerald-500/20 font-mono font-bold">
                                ₹{formatINR(headroomRemaining)} Left
                              </Badge>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setHarvestingTab((prev) => ({
                                ...prev,
                                [person.id]: "loss",
                              }))
                            }
                            className={`px-3 py-1.5 text-xs rounded-md font-semibold transition-all flex items-center gap-1.5 ${
                              activeHarvestTab === "loss"
                                ? "bg-background text-rose-600 shadow-xs border border-border"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <TrendingDown className="h-3.5 w-3.5" />
                            <span>Short-Term Loss Offset (Sec 70)</span>
                            {breakdown.equitySTCG > 0 ? (
                              <Badge variant="outline" className="text-[10px] ml-1 bg-rose-500/10 text-rose-600 border-rose-500/20 font-mono font-bold">
                                ₹{formatINR(breakdown.equitySTCG)} STCG
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px] ml-1 bg-muted text-muted-foreground font-mono">
                                ₹0 STCG
                              </Badge>
                            )}
                          </button>
                        </div>

                        {/* Rank / Sort options */}
                        <div className="flex items-center gap-2 text-xs">
                          <span className="text-muted-foreground text-[11px]">Rank by:</span>
                          <select
                            value={activeHarvestSort}
                            onChange={(e) =>
                              setHarvestingSortBy((prev) => ({
                                ...prev,
                                [person.id]: e.target.value as any,
                              }))
                            }
                            className="h-7 text-xs rounded border border-border bg-background px-2 py-0.5 text-foreground font-medium"
                          >
                            <option value="weakness">Worst Rated & Lowest 1Y/3Y Returns (Default)</option>
                            <option value="rating">Lowest Fund Rating (1★ – 2★ First)</option>
                            <option value="expense">Highest Expense Ratio First</option>
                            <option value="score">Lowest Health Score First</option>
                            <option value="gain">Largest Gain (₹) First</option>
                          </select>
                        </div>
                      </div>

                      {/* Tab 1: Tax-Free Gain Harvesting (Curated Suggestions) */}
                      {activeHarvestTab === "gain" && (
                        <div className="space-y-3">
                          {/* Curated Recommendations or Clean Empty States */}
                          {headroomRemaining <= 0 ? (
                            <div className="p-4 text-center text-xs text-muted-foreground bg-muted/20 border border-border/60 rounded-xl flex items-center justify-center gap-2">
                              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                              <span><strong>Exemption Limit Fully Utilized:</strong> You have already realized ₹1,25,000+ in long-term equity gains this FY (Sec 112A).</span>
                            </div>
                          ) : suggestedGainHarvesting.length === 0 ? (
                            <div className="p-4 text-center text-xs text-muted-foreground bg-muted/20 border border-border/60 rounded-xl flex items-center justify-center gap-2">
                              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                              <span><strong>No Eligible Gain Holdings:</strong> No long-term equity holdings with unrealized profit are available to harvest in this portfolio.</span>
                            </div>
                          ) : (
                            <div className="rounded-xl border border-border/80 overflow-hidden shadow-2xs bg-card">
                              <div className="p-3 bg-muted/40 border-b border-border/70 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <Badge className="bg-emerald-600 text-white text-[10px] font-bold">
                                    Curated Rebalance Plan
                                  </Badge>
                                  <span className="text-xs font-bold text-foreground">
                                    Top {suggestedGainHarvesting.length} Worst-Performing Holding{suggestedGainHarvesting.length > 1 ? "s" : ""} to Exit (Fulfills ₹{formatINR(totalSuggestedGain)} of ₹{formatINR(headroomRemaining)} Headroom)
                                  </span>
                                </div>
                                <div className="text-[11px] text-muted-foreground flex items-center gap-2">
                                  <span>Exemption: <strong className="text-foreground">100% Tax-Free (Sec 112A)</strong></span>
                                  <span>•</span>
                                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Save ₹{formatINR(potentialGainTaxSaved)} LTCG Tax</span>
                                </div>
                              </div>

                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                  <thead className="bg-muted/60 text-muted-foreground font-semibold border-b border-border text-[11px]">
                                    <tr>
                                      <th className="p-2.5 w-10 text-center">#</th>
                                      <th className="p-2.5 min-w-[200px]">Holding / Fund Name</th>
                                      <th className="p-2.5 text-center min-w-[90px]">Fund Rating</th>
                                      <th className="p-2.5 text-center min-w-[130px]">1Y / 3Y Returns</th>
                                      <th className="p-2.5 text-center min-w-[85px]">Expense Ratio</th>
                                      <th className="p-2.5 min-w-[220px]">Why Sell? (Red Flags)</th>
                                      <th className="p-2.5 text-right whitespace-nowrap">Current Value</th>
                                      <th className="p-2.5 text-right whitespace-nowrap text-emerald-700 dark:text-emerald-300 font-bold">Gain to Harvest</th>
                                      <th className="p-2.5 text-right whitespace-nowrap">Tax on Sale</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-border/60">
                                    {suggestedGainHarvesting.map((item, idx) => {
                                      const { holding: h, gainToHarvest, rebalanceReason } = item;
                                      const futureTaxSaved = gainToHarvest * 0.125 * (1 + CESS_RATE);

                                      return (
                                        <tr key={h.id} className="hover:bg-muted/30 transition-colors">
                                          <td className="p-2.5 text-center font-bold text-muted-foreground">
                                            #{idx + 1}
                                          </td>
                                          <td className="p-2.5">
                                            <div className="font-semibold text-foreground flex items-center gap-1.5 flex-wrap">
                                              <span>{h.displayName || h.name}</span>
                                              <Badge variant="outline" className="text-[9px] uppercase px-1 py-0 font-mono">
                                                {h.assetType === "stock" ? "Stock" : "Equity MF"}
                                              </Badge>
                                            </div>
                                            {h.category && (
                                              <div className="text-[10px] text-muted-foreground">
                                                {h.category} {h.subCategory && `• ${h.subCategory}`}
                                              </div>
                                            )}
                                          </td>
                                          <td className="p-2.5 text-center">
                                            {h.fundRating > 0 ? (
                                              <Badge
                                                variant="outline"
                                                className={`text-[10px] font-bold px-1.5 py-0.5 font-mono ${
                                                  h.fundRating <= 2
                                                    ? "border-rose-500/40 text-rose-600 dark:text-rose-400 bg-rose-500/10"
                                                    : h.fundRating === 3
                                                    ? "border-amber-500/40 text-amber-600 dark:text-amber-400 bg-amber-500/10"
                                                    : "border-emerald-500/40 text-emerald-600 dark:text-emerald-400 bg-emerald-500/10"
                                                }`}
                                              >
                                                {h.fundRating} ★
                                              </Badge>
                                            ) : (
                                              <span className="text-muted-foreground text-[11px]">-</span>
                                            )}
                                          </td>
                                          <td className="p-2.5 text-center font-mono text-[11px]">
                                            <div className="flex items-center justify-center gap-2">
                                              <span title="1-Year Return">
                                                1Y:{" "}
                                                <strong
                                                  className={
                                                    h.return1y !== undefined && h.return1y < 8
                                                      ? "text-rose-600 dark:text-rose-400"
                                                      : h.return1y !== undefined && h.return1y < 12
                                                      ? "text-amber-600 dark:text-amber-400"
                                                      : "text-foreground"
                                                  }
                                                >
                                                  {h.return1y !== undefined ? `${h.return1y > 0 ? "+" : ""}${h.return1y.toFixed(1)}%` : "-"}
                                                </strong>
                                              </span>
                                              <span className="text-muted-foreground">•</span>
                                              <span title="3-Year Annualized Return">
                                                3Y:{" "}
                                                <strong
                                                  className={
                                                    h.return3y !== undefined && h.return3y < 12
                                                      ? "text-rose-600 dark:text-rose-400"
                                                      : h.return3y !== undefined && h.return3y < 15
                                                      ? "text-amber-600 dark:text-amber-400"
                                                      : "text-foreground"
                                                  }
                                                >
                                                  {h.return3y !== undefined ? `${h.return3y > 0 ? "+" : ""}${h.return3y.toFixed(1)}%` : "-"}
                                                </strong>
                                              </span>
                                            </div>
                                          </td>
                                          <td className="p-2.5 text-center font-mono text-[11px]">
                                            {h.expenseRatio && h.expenseRatio > 0 ? (
                                              <Badge
                                                variant="outline"
                                                className={`text-[10px] font-mono px-1.5 py-0 ${
                                                  h.expenseRatio > 1.2
                                                    ? "border-rose-500/40 text-rose-600 bg-rose-500/10 font-bold"
                                                    : h.expenseRatio > 0.9
                                                    ? "border-amber-500/40 text-amber-600 bg-amber-500/10 font-medium"
                                                    : "border-border text-muted-foreground"
                                                }`}
                                              >
                                                {h.expenseRatio.toFixed(2)}%
                                              </Badge>
                                            ) : (
                                              <span className="text-muted-foreground">-</span>
                                            )}
                                          </td>
                                          <td className="p-2.5">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              {h.fundRating > 0 && h.fundRating <= 2 && (
                                                <Badge variant="outline" className="text-[9px] border-rose-500/40 text-rose-600 bg-rose-500/10 font-semibold px-1 py-0">
                                                  {h.fundRating}★ Underperformer
                                                </Badge>
                                              )}
                                              {h.return3y !== undefined && h.return3y < 12 && (
                                                <Badge variant="outline" className="text-[9px] border-rose-500/40 text-rose-600 bg-rose-500/10 font-semibold px-1 py-0">
                                                  3Y Lagging Market
                                                </Badge>
                                              )}
                                              {h.expenseRatio && h.expenseRatio > 1.2 && (
                                                <Badge variant="outline" className="text-[9px] border-amber-500/40 text-amber-600 bg-amber-500/10 font-semibold px-1 py-0">
                                                  High Expense
                                                </Badge>
                                              )}
                                            </div>
                                            <div className="text-[10px] text-muted-foreground mt-0.5 line-clamp-1" title={rebalanceReason}>
                                              {rebalanceReason}
                                            </div>
                                          </td>
                                          <td className="p-2.5 text-right font-mono font-medium text-foreground">
                                            ₹{formatINR(h.currentValue)}
                                          </td>
                                          <td className="p-2.5 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                            <div>₹{formatINR(gainToHarvest)}</div>
                                            <div className="text-[9px] text-muted-foreground font-normal">
                                              of +₹{formatINR(h.absoluteReturn)} gain
                                            </div>
                                          </td>
                                          <td className="p-2.5 text-right font-mono font-bold">
                                            <div className="text-emerald-600 dark:text-emerald-400">₹0.00</div>
                                            <div className="text-[9px] text-muted-foreground font-normal">
                                              Save ₹{formatINR(futureTaxSaved)}
                                            </div>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                  <tfoot className="bg-muted/40 border-t border-border font-semibold text-xs">
                                    <tr>
                                      <td colSpan={6} className="p-2.5 text-foreground">
                                        Total Harvested from {suggestedGainHarvesting.length} Worst-Performing Funds:
                                      </td>
                                      <td className="p-2.5 text-right font-mono text-foreground">
                                        ₹{formatINR(suggestedGainHarvesting.reduce((sum, s) => sum + s.holding.currentValue, 0))}
                                      </td>
                                      <td className="p-2.5 text-right font-mono text-emerald-600 dark:text-emerald-400 font-bold text-sm">
                                        ₹{formatINR(totalSuggestedGain)}
                                      </td>
                                      <td className="p-2.5 text-right font-mono font-bold">
                                        <div className="text-emerald-600 dark:text-emerald-400 text-sm">₹0.00 Tax</div>
                                        <div className="text-[10px] text-muted-foreground font-normal">Save ₹{formatINR(potentialGainTaxSaved)}</div>
                                      </td>
                                    </tr>
                                  </tfoot>
                                </table>
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Tab 2: Short-Term Loss Harvesting (Curated Suggestions) */}
                      {activeHarvestTab === "loss" && (
                        <div className="space-y-3">
                          {breakdown.equitySTCG === 0 ? (
                            <div className="p-4 text-center text-xs text-muted-foreground bg-muted/20 border border-border/60 rounded-xl flex items-center justify-center gap-2">
                              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                              <span><strong>No Realized STCG:</strong> You have ₹0 realized short-term capital gains this FY. No loss harvesting needed.</span>
                            </div>
                          ) : suggestedLossHarvesting.length === 0 ? (
                            <div className="p-4 text-center text-xs text-muted-foreground bg-muted/20 border border-border/60 rounded-xl flex items-center justify-center gap-2">
                              <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
                              <span><strong>No Short-Term Loss Positions:</strong> All recently purchased equity holdings (held ≤ 1 yr) are currently in profit.</span>
                            </div>
                          ) : (
                            <div className="rounded-xl border border-border/80 overflow-hidden shadow-2xs bg-card">
                              <div className="p-3 bg-rose-500/10 border-b border-border/70 flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <Badge className="bg-rose-600 text-white text-[10px] font-bold">
                                    STCG Loss Offset
                                  </Badge>
                                  <span className="text-xs font-bold text-foreground">
                                    Top {suggestedLossHarvesting.length} Worst Loss Position{suggestedLossHarvesting.length > 1 ? "s" : ""} to Wipe Out ₹{formatINR(breakdown.equitySTCG)} STCG (Sec 70(2))
                                  </span>
                                </div>
                                <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                                  Save up to ₹{formatINR(potentialLossTaxSaved)} in 20.8% STCG Cash Tax
                                </div>
                              </div>

                              <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                  <thead className="bg-muted/60 text-muted-foreground font-semibold border-b border-border text-[11px]">
                                    <tr>
                                      <th className="p-2.5 w-10 text-center">#</th>
                                      <th className="p-2.5 min-w-[200px]">Position Name</th>
                                      <th className="p-2.5 text-center min-w-[90px]">Fund Rating</th>
                                      <th className="p-2.5 text-center min-w-[130px]">1Y / 3Y Returns</th>
                                      <th className="p-2.5 text-right whitespace-nowrap">Loss %</th>
                                      <th className="p-2.5 min-w-[200px]">Why Sell? (Red Flags)</th>
                                      <th className="p-2.5 text-right whitespace-nowrap">Current Value</th>
                                      <th className="p-2.5 text-right whitespace-nowrap text-rose-600 font-bold">Unrealized Loss</th>
                                      <th className="p-2.5 text-right whitespace-nowrap text-emerald-600 dark:text-emerald-400 font-bold">Cash Tax Saved (20.8%)</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-border/60">
                                    {suggestedLossHarvesting.map((item, idx) => {
                                      const { holding: h, lossToHarvest, taxSaved } = item;
                                      return (
                                        <tr key={h.id} className="hover:bg-muted/30 transition-colors">
                                          <td className="p-2.5 text-center font-bold text-muted-foreground">
                                            #{idx + 1}
                                          </td>
                                          <td className="p-2.5">
                                            <div className="font-semibold text-foreground flex items-center gap-1.5">
                                              <span>{h.displayName || h.name}</span>
                                              <Badge variant="outline" className="text-[9px] uppercase px-1 py-0 font-mono">
                                                {h.assetType === "stock" ? "Stock" : "Mutual Fund"}
                                              </Badge>
                                            </div>
                                            <div className="text-[10px] text-muted-foreground">
                                              Invested: ₹{formatINR(h.investedValue)}
                                            </div>
                                          </td>
                                          <td className="p-2.5 text-center">
                                            {h.fundRating > 0 ? (
                                              <Badge
                                                variant="outline"
                                                className={`text-[10px] font-bold px-1.5 py-0.5 font-mono ${
                                                  h.fundRating <= 2
                                                    ? "border-rose-500/40 text-rose-600 bg-rose-500/10"
                                                    : "border-border text-foreground"
                                                }`}
                                              >
                                                {h.fundRating} ★
                                              </Badge>
                                            ) : (
                                              <span className="text-muted-foreground text-[11px]">-</span>
                                            )}
                                          </td>
                                          <td className="p-2.5 text-center font-mono text-[11px]">
                                            <div className="flex items-center justify-center gap-2">
                                              <span>1Y: <strong>{h.return1y !== undefined ? `${h.return1y > 0 ? "+" : ""}${h.return1y.toFixed(1)}%` : "-"}</strong></span>
                                              <span>•</span>
                                              <span>3Y: <strong>{h.return3y !== undefined ? `${h.return3y > 0 ? "+" : ""}${h.return3y.toFixed(1)}%` : "-"}</strong></span>
                                            </div>
                                          </td>
                                          <td className="p-2.5 text-right font-mono font-semibold text-rose-600 dark:text-rose-400">
                                            {h.returnPercentage.toFixed(1)}%
                                          </td>
                                          <td className="p-2.5">
                                            <Badge
                                              variant="outline"
                                              className="text-[9px] font-mono border-rose-500/30 text-rose-600 bg-rose-500/10 font-bold px-1.5 py-0"
                                            >
                                              Score: {h.score}/100 • {h.action}
                                            </Badge>
                                            <div className="text-[10px] text-muted-foreground mt-0.5 line-clamp-1">
                                              {h.reasons[0] || `Loss of ${Math.abs(h.returnPercentage).toFixed(1)}%`}
                                            </div>
                                          </td>
                                          <td className="p-2.5 text-right font-mono font-medium text-foreground">
                                            ₹{formatINR(h.currentValue)}
                                          </td>
                                          <td className="p-2.5 text-right font-mono font-bold text-rose-600 dark:text-rose-400">
                                            -₹{formatINR(Math.abs(h.absoluteReturn))}
                                          </td>
                                          <td className="p-2.5 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                            +₹{formatINR(taxSaved)}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                  <tfoot className="bg-muted/40 border-t border-border font-semibold text-xs">
                                    <tr>
                                      <td colSpan={6} className="p-2.5 text-foreground">
                                        Total Short-Term Losses Offset:
                                      </td>
                                      <td className="p-2.5 text-right font-mono text-foreground">
                                        ₹{formatINR(suggestedLossHarvesting.reduce((sum, s) => sum + s.holding.currentValue, 0))}
                                      </td>
                                      <td className="p-2.5 text-right font-mono text-rose-600 dark:text-rose-400 font-bold text-sm">
                                        -₹{formatINR(suggestedLossHarvesting.reduce((sum, s) => sum + s.lossToHarvest, 0))}
                                      </td>
                                      <td className="p-2.5 text-right font-mono text-emerald-600 dark:text-emerald-400 font-bold text-sm">
                                        +₹{formatINR(potentialLossTaxSaved)}
                                      </td>
                                    </tr>
                                  </tfoot>
                                </table>
                              </div>
                            </div>
                          )}

                          {/* Compact Long-Term Loss Note for older holdings */}
                          {breakdown.activeUnrealizedLongTermLosses > 0 && (
                            <div className="p-3 bg-muted/30 border border-border/70 rounded-xl text-xs space-y-2">
                              <div className="flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                  <AlertCircle className="h-4 w-4 text-amber-500 shrink-0" />
                                  <span className="font-semibold text-foreground">
                                    Older Long-Term Losses in Portfolio: ₹{formatINR(breakdown.activeUnrealizedLongTermLosses)}
                                  </span>
                                </div>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setShowLtLossDetails((prev) => ({ ...prev, [person.id]: !prev[person.id] }))}
                                  className="h-6 text-[10px] text-muted-foreground hover:text-foreground"
                                >
                                  {showLtLossDetails[person.id] ? "Hide" : `View ${ltLossHoldings.length} Positions`}
                                </Button>
                              </div>
                              <p className="text-[10px] text-muted-foreground leading-relaxed">
                                Under <strong>Section 70(3)</strong>, Long-Term Capital Losses cannot offset STCG. However, booking these losses sets off taxable LTCG and can be carried forward for up to 8 years under Section 74 to offset future LTCG.
                              </p>

                              {showLtLossDetails[person.id] && (
                                <div className="mt-2 pt-2 border-t border-border/60 rounded-lg overflow-x-auto">
                                  <table className="w-full text-left text-xs">
                                    <thead className="bg-muted/50 text-muted-foreground font-medium border-b border-border">
                                      <tr>
                                        <th className="p-2">Holding Name</th>
                                        <th className="p-2 text-right">Current Value</th>
                                        <th className="p-2 text-right">Unrealized Loss</th>
                                        <th className="p-2 text-right">Tax Strategy</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-border/60">
                                      {ltLossHoldings.map((h) => (
                                        <tr key={h.id} className="hover:bg-muted/20">
                                          <td className="p-2 font-medium text-foreground">{h.name}</td>
                                          <td className="p-2 text-right font-mono">₹{formatINR(h.currentValue)}</td>
                                          <td className="p-2 text-right font-mono text-rose-600 font-semibold">
                                            -₹{formatINR(Math.abs(h.absoluteReturn))}
                                          </td>
                                          <td className="p-2 text-right text-[10px] text-muted-foreground">
                                            Carry forward LTCL (Sec 74)
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                {/* Collapsible Broker Charges & Savings Advisor */}
                {breakdown.currentCharges.total > 0 && (
                  <div className="border border-border/80 rounded-xl overflow-hidden bg-card shadow-2xs">
                    <button
                      type="button"
                      onClick={() => toggleBrokerCharges(person.id)}
                      className="w-full px-4 py-3 bg-muted/30 hover:bg-muted/50 transition-colors flex items-center justify-between text-left"
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="p-1.5 rounded-md bg-blue-500/10 text-blue-600 dark:text-blue-400 shrink-0">
                          <Building2 className="h-4 w-4" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-xs text-foreground">
                              Broker Charges Analysis & Comparison (Groww vs Zerodha)
                            </span>
                            <Badge variant="outline" className="text-[10px] font-semibold border-amber-500/30 text-amber-600">
                              Paid: ₹{formatINR(breakdown.currentCharges.total)}
                            </Badge>
                            {breakdown.zerodhaComparison.potentialSavings > 0 ? (
                              <Badge variant="outline" className="text-[10px] font-semibold border-emerald-500/30 text-emerald-600 bg-emerald-500/10">
                                Save ₹{formatINR(breakdown.zerodhaComparison.potentialSavings)} ({breakdown.zerodhaComparison.savingsPercentage}%) on Zerodha
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="text-[10px] font-semibold border-border text-muted-foreground bg-muted/40">
                                Groww is Cheaper (₹0 AMC)
                              </Badge>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-0.5">
                            Itemized trading friction (brokerage, DP charges, STT, exchange charges, GST) and zero-brokerage comparison factoring in Zerodha's ₹300/yr Demat AMC.
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge variant="secondary" className="text-[10px]">
                          {expandedBrokerCharges[person.id] ? "Click to collapse" : "Click to view charges"}
                        </Badge>
                        {expandedBrokerCharges[person.id] ? (
                          <ChevronUp className="h-4 w-4 text-muted-foreground" />
                        ) : (
                          <ChevronDown className="h-4 w-4 text-muted-foreground" />
                        )}
                      </div>
                    </button>

                    {expandedBrokerCharges[person.id] && (
                      <div className="p-4 space-y-3 bg-card border-t border-border/60">
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                          {/* Current Charges Breakdown */}
                          <div className="space-y-1.5 text-xs lg:col-span-1 border-r border-border/60 pr-0 lg:pr-4">
                            <div className="font-semibold text-foreground text-xs pb-1">Current Charges Paid (Groww)</div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>Annual Demat AMC:</span>
                              <span className="font-semibold text-emerald-600 dark:text-emerald-400">₹0 (Free for Life)</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>Delivery Brokerage:</span>
                              <span className="font-semibold text-foreground">₹{formatINR(breakdown.currentCharges.brokerage)}</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>CDSL + Groww DP Charges:</span>
                              <span className="font-semibold text-foreground">₹{formatINR(breakdown.currentCharges.dpCharges)}</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>STT (Securities Tax):</span>
                              <span className="font-semibold text-foreground">₹{formatINR(breakdown.currentCharges.stt)}</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>Exchange & Stamp Duty:</span>
                              <span className="font-semibold text-foreground">₹{formatINR(breakdown.currentCharges.exchangeCharges + breakdown.currentCharges.stampDuty + breakdown.currentCharges.sebiCharges)}</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>GST (18%):</span>
                              <span className="font-semibold text-foreground">₹{formatINR(breakdown.currentCharges.gst)}</span>
                            </div>
                            <div className="flex justify-between text-muted-foreground">
                              <span>Pledge / Other Charges:</span>
                              <span className="font-semibold text-foreground">₹{formatINR(breakdown.currentCharges.otherCharges)}</span>
                            </div>
                            <div className="flex justify-between font-bold text-foreground pt-1.5 border-t border-border text-sm">
                              <span>Total Paid:</span>
                              <span>₹{formatINR(breakdown.currentCharges.total)}</span>
                            </div>
                          </div>

                          {/* Zerodha Comparison & Recommendation */}
                          <div className="lg:col-span-2 space-y-3 flex flex-col justify-between">
                            <div className="space-y-2">
                              <div className="font-semibold text-foreground text-xs">Zerodha Benchmark Comparison (Incl. Demat AMC)</div>
                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                                <div className="p-2.5 rounded-lg bg-muted/40 border border-border/50">
                                  <span className="text-[10px] text-muted-foreground block">Equity Delivery Brokerage</span>
                                  <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">₹0 (Free)</span>
                                  <span className="text-[10px] text-muted-foreground block line-through">vs ₹{formatINR(breakdown.currentCharges.brokerage)}</span>
                                </div>
                                <div className="p-2.5 rounded-lg bg-muted/40 border border-border/50">
                                  <span className="text-[10px] text-muted-foreground block">Annual Demat AMC</span>
                                  <span className="text-sm font-bold text-amber-600 dark:text-amber-400">₹354 / yr</span>
                                  <span className="text-[10px] text-muted-foreground block">₹300 + 18% GST</span>
                                </div>
                                <div className="p-2.5 rounded-lg bg-muted/40 border border-border/50">
                                  <span className="text-[10px] text-muted-foreground block">Estimated DP Charges</span>
                                  <span className="text-sm font-bold text-foreground">₹{formatINR(breakdown.zerodhaComparison.zerodhaDpCharges)}</span>
                                  <span className="text-[10px] text-muted-foreground block">₹15.93 / scrip sell</span>
                                </div>
                                <div className="p-2.5 rounded-lg bg-muted/40 border border-border/50">
                                  <span className="text-[10px] text-muted-foreground block">Estimated Total on Zerodha</span>
                                  <span className="text-sm font-bold text-foreground">₹{formatINR(breakdown.zerodhaComparison.zerodhaTotal)}</span>
                                  <span className={`text-[10px] font-semibold block ${
                                    breakdown.zerodhaComparison.potentialSavings > 0
                                      ? "text-emerald-600 dark:text-emerald-400"
                                      : "text-muted-foreground"
                                  }`}>
                                    {breakdown.zerodhaComparison.potentialSavings > 0
                                      ? `Save ₹${formatINR(breakdown.zerodhaComparison.potentialSavings)} (${breakdown.zerodhaComparison.savingsPercentage}%)`
                                      : "Groww is cheaper"}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {/* Recommendation Box */}
                            <div className={`p-3 rounded-lg text-xs space-y-1 ${
                              breakdown.zerodhaComparison.potentialSavings > 0
                                ? "bg-emerald-500/10 border border-emerald-500/20"
                                : "bg-muted/40 border border-border/60"
                            }`}>
                              <div className={`font-semibold flex items-center gap-1.5 ${
                                breakdown.zerodhaComparison.potentialSavings > 0
                                  ? "text-emerald-700 dark:text-emerald-300"
                                  : "text-foreground"
                              }`}>
                                <CheckCircle2 className="h-4 w-4" />
                                Broker Advisor Verdict
                              </div>
                              <p className="text-foreground leading-relaxed">
                                {breakdown.zerodhaComparison.recommendation}
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Collapsible Sold Transactions Dropdown */}
                {trades.length > 0 && (
                  <div className="border border-border/80 rounded-xl overflow-hidden">
                    <button
                      onClick={() => toggleTrades(person.id)}
                      className="w-full px-4 py-3 bg-muted/30 hover:bg-muted/50 transition-colors flex items-center justify-between text-left"
                    >
                      <div className="flex items-center gap-2">
                        <FileSpreadsheet className="h-4 w-4 text-primary" />
                        <span className="font-semibold text-xs text-foreground">
                          View Sold Transactions / Realized Trades (
                          {allGroupedTradesCount < trades.length
                            ? `${allGroupedTradesCount} holdings • ${trades.length} SIP/sell lots`
                            : `${trades.length} trades`}{" "}
                          this FY)
                        </span>
                        <Badge variant="secondary" className="text-[10px] px-2 py-0">
                          {isTradesExpanded ? "Click to collapse" : "Click to view details"}
                        </Badge>
                      </div>
                      {isTradesExpanded ? (
                        <ChevronUp className="h-4 w-4 text-muted-foreground" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-muted-foreground" />
                      )}
                    </button>

                    {isTradesExpanded && (
                      <div className="p-4 space-y-3 bg-card border-t border-border/60">
                        {/* Search, Filter & Grouped/Lots Toggle Toolbar */}
                        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-2.5">
                          <div className="relative flex-1 max-w-sm">
                            <Search className="h-3.5 w-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
                            <Input
                              type="text"
                              placeholder="Search sold fund, stock or ISIN..."
                              value={tradeSearchQuery[person.id] || ""}
                              onChange={(e) =>
                                setTradeSearchQuery((prev) => ({
                                  ...prev,
                                  [person.id]: e.target.value,
                                }))
                              }
                              className="h-8 pl-8 text-xs"
                            />
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1 overflow-x-auto">
                              {([
                                { id: "ALL", label: `All (${trades.length})` },
                                ...(trades.some((t) => t.category?.includes("Debt"))
                                  ? [{ id: "debt", label: `Debt Funds (${trades.filter((t) => t.category?.includes("Debt")).length})` }]
                                  : []),
                                ...(trades.some((t) => t.category?.includes("Gold"))
                                  ? [{ id: "gold", label: `Gold Funds (${trades.filter((t) => t.category?.includes("Gold")).length})` }]
                                  : []),
                                ...(trades.some((t) => !t.category?.includes("Debt") && !t.category?.includes("Gold"))
                                  ? [{ id: "equity", label: `Equity (${trades.filter((t) => !t.category?.includes("Debt") && !t.category?.includes("Gold")).length})` }]
                                  : []),
                                { id: "short_term", label: `Short Term (${trades.filter((t) => t.tradeType === "short_term").length})` },
                                { id: "long_term", label: `Long Term (${trades.filter((t) => t.tradeType === "long_term").length})` },
                              ]).map((typ) => {
                                const isSelected = (tradeTypeFilter[person.id] || "ALL") === typ.id;

                                return (
                                  <button
                                    key={typ.id}
                                    onClick={() =>
                                      setTradeTypeFilter((prev) => ({
                                        ...prev,
                                        [person.id]: typ.id,
                                      }))
                                    }
                                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                                      isSelected
                                        ? "bg-primary text-primary-foreground font-semibold"
                                        : "bg-muted hover:bg-muted/80 text-muted-foreground"
                                    }`}
                                  >
                                    {typ.label}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Grouped vs Individual Lots Switcher */}
                            <div className="inline-flex items-center rounded-md border border-border bg-muted/40 p-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setTradeViewMode((prev) => ({ ...prev, [person.id]: "grouped" }))
                                }
                                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                                  activeTradeView === "grouped"
                                    ? "bg-background text-foreground shadow-2xs font-semibold"
                                    : "text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                Accumulated ({groupedTrades.length})
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setTradeViewMode((prev) => ({ ...prev, [person.id]: "lots" }))
                                }
                                className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                                  activeTradeView === "lots"
                                    ? "bg-background text-foreground shadow-2xs font-semibold"
                                    : "text-muted-foreground hover:text-foreground"
                                }`}
                              >
                                All Lots ({filteredTrades.length})
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Trades Table */}
                        <div className="rounded-lg border border-border/80 overflow-x-auto max-h-[28rem] overflow-y-auto">
                          {activeTradeView === "grouped" ? (
                            <table className="w-full text-left text-xs">
                              <thead className="bg-muted/60 text-muted-foreground font-medium sticky top-0 border-b border-border z-10">
                                <tr>
                                  <th className="p-2.5">Fund / Stock</th>
                                  <th className="p-2.5">Type / Tax Class</th>
                                  <th className="p-2.5 text-right">Total Qty</th>
                                  <th className="p-2.5 text-right">Total Invested</th>
                                  <th className="p-2.5 text-right">Total Sold</th>
                                  <th className="p-2.5 text-right">Realised P&L</th>
                                  <th className="p-2.5 text-right">Return %</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border/60">
                                {groupedTrades.length === 0 ? (
                                  <tr>
                                    <td colSpan={7} className="p-4 text-center text-muted-foreground">
                                      No transactions match your search.
                                    </td>
                                  </tr>
                                ) : (
                                  groupedTrades.map((g) => {
                                    const isGain = g.totalRealizedPnL >= 0;
                                    const hasMultipleLots = g.lots.length > 1;
                                    const groupExpandKey = `${person.id}:${g.key}`;
                                    const isGroupExpanded = !!expandedTradeGroups[groupExpandKey];
                                    const termLabel = g.category?.includes("Gold")
                                      ? "Gold (Sec 112)"
                                      : g.category?.includes("Debt")
                                      ? "Debt (Sec 50AA)"
                                      : g.hasLongTerm && g.hasShortTerm
                                      ? "Equity (LTCG + STCG)"
                                      : g.hasLongTerm
                                      ? "Equity LTCG"
                                      : "Equity STCG";

                                    return (
                                      <React.Fragment key={g.key}>
                                        <tr
                                          onClick={() => {
                                            if (!hasMultipleLots) return;
                                            setExpandedTradeGroups((prev) => ({
                                              ...prev,
                                              [groupExpandKey]: !prev[groupExpandKey],
                                            }));
                                          }}
                                          className={`transition-colors ${
                                            hasMultipleLots ? "cursor-pointer hover:bg-muted/40" : "hover:bg-muted/30"
                                          } ${isGroupExpanded ? "bg-muted/30" : ""}`}
                                        >
                                          <td className="p-2.5 font-medium text-foreground">
                                            <div className="flex items-start gap-1.5">
                                              {hasMultipleLots ? (
                                                <span className="mt-0.5 text-muted-foreground shrink-0">
                                                  {isGroupExpanded ? (
                                                    <ChevronDown className="h-3.5 w-3.5" />
                                                  ) : (
                                                    <ChevronRight className="h-3.5 w-3.5" />
                                                  )}
                                                </span>
                                              ) : (
                                                <span className="w-3.5 shrink-0" />
                                              )}
                                              <div>
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                  <span className="font-semibold">{g.name}</span>
                                                  {hasMultipleLots && (
                                                    <Badge variant="secondary" className="text-[10px] px-1.5 py-0 font-mono">
                                                      {g.lots.length} lots
                                                    </Badge>
                                                  )}
                                                </div>
                                                {g.isin && (
                                                  <div className="text-[10px] text-muted-foreground font-mono mt-0.5">
                                                    {g.isin}
                                                    {hasMultipleLots && ` • Click to ${isGroupExpanded ? "hide" : "inspect"} SIP/sell lots`}
                                                  </div>
                                                )}
                                              </div>
                                            </div>
                                          </td>
                                          <td className="p-2.5">
                                            <Badge
                                              variant="outline"
                                              className={`text-[10px] font-mono ${
                                                g.category?.includes("Gold")
                                                  ? "border-amber-500/30 text-amber-600 dark:text-amber-400 bg-amber-500/5"
                                                  : g.category?.includes("Debt")
                                                  ? "border-blue-500/30 text-blue-600 dark:text-blue-400 bg-blue-500/5"
                                                  : g.hasLongTerm && !g.hasShortTerm
                                                  ? "border-emerald-500/30 text-emerald-600 dark:text-emerald-400 bg-emerald-500/5"
                                                  : g.hasShortTerm && !g.hasLongTerm
                                                  ? "border-purple-500/30 text-purple-600 dark:text-purple-400 bg-purple-500/5"
                                                  : "border-indigo-500/30 text-indigo-600 dark:text-indigo-400 bg-indigo-500/5"
                                              }`}
                                            >
                                              {termLabel}
                                            </Badge>
                                          </td>
                                          <td className="p-2.5 text-right font-mono">{formatTradeQty(g.totalQuantity)}</td>
                                          <td className="p-2.5 text-right">
                                            <div className="font-mono font-medium text-foreground">
                                              ₹{formatINR(g.totalBuyValue)}
                                            </div>
                                            <div className="text-[10px] font-mono text-muted-foreground">
                                              {hasMultipleLots ? `Avg ₹${formatINR(g.avgBuyPrice)}` : `${g.earliestBuyDate} @ ₹${formatINR(g.avgBuyPrice)}`}
                                            </div>
                                          </td>
                                          <td className="p-2.5 text-right">
                                            <div className="font-mono font-medium text-foreground">
                                              ₹{formatINR(g.totalSellValue)}
                                            </div>
                                            <div className="text-[10px] font-mono text-muted-foreground">
                                              {hasMultipleLots ? `${g.latestSellDate} · Avg ₹${formatINR(g.avgSellPrice)}` : `${g.latestSellDate} @ ₹${formatINR(g.avgSellPrice)}`}
                                            </div>
                                          </td>
                                          <td className={`p-2.5 text-right font-mono font-semibold ${isGain ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                            {isGain ? "+" : ""}₹{formatINR(g.totalRealizedPnL)}
                                          </td>
                                          <td className={`p-2.5 text-right font-mono ${isGain ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                            {isGain ? "+" : ""}{g.returnPercentage.toFixed(2)}%
                                          </td>
                                        </tr>

                                        {hasMultipleLots && isGroupExpanded && g.lots.map((lot) => {
                                          const lotGain = lot.realizedPnL >= 0;
                                          return (
                                            <tr key={lot.id} className="bg-muted/20 text-[11px] text-muted-foreground hover:bg-muted/30">
                                              <td className="py-1.5 pl-8 pr-2.5">
                                                <span className="font-mono">Buy {lot.buyDate} → Sell {lot.sellDate}</span>
                                              </td>
                                              <td className="py-1.5 px-2.5">
                                                <span className="font-mono uppercase text-[10px]">
                                                  {lot.tradeType === "long_term" ? "LTCG" : "STCG"}
                                                </span>
                                              </td>
                                              <td className="py-1.5 px-2.5 text-right font-mono">{formatTradeQty(lot.quantity)}</td>
                                              <td className="py-1.5 px-2.5 text-right font-mono">
                                                <div>₹{formatINR(lot.buyValue)}</div>
                                                <div className="text-[10px]">@ ₹{formatINR(lot.buyPrice)}</div>
                                              </td>
                                              <td className="py-1.5 px-2.5 text-right font-mono">
                                                <div>₹{formatINR(lot.sellValue)}</div>
                                                <div className="text-[10px]">@ ₹{formatINR(lot.sellPrice)}</div>
                                              </td>
                                              <td className={`py-1.5 px-2.5 text-right font-mono font-medium ${lotGain ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                                {lotGain ? "+" : ""}₹{formatINR(lot.realizedPnL)}
                                              </td>
                                              <td className={`py-1.5 px-2.5 text-right font-mono ${lotGain ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                                {lotGain ? "+" : ""}{(lot.returnPercentage || 0).toFixed(2)}%
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </React.Fragment>
                                    );
                                  })
                                )}
                              </tbody>
                              {groupedTrades.length > 0 && (
                                <tfoot className="bg-muted/70 font-semibold border-t border-border sticky bottom-0 z-10">
                                  <tr>
                                    <td className="p-2.5 text-foreground" colSpan={3}>
                                      Total ({groupedTrades.length} holdings / {filteredTrades.length} lots)
                                    </td>
                                    <td className="p-2.5 text-right font-mono text-foreground">
                                      ₹{formatINR(filteredTotals.buyValue)}
                                    </td>
                                    <td className="p-2.5 text-right font-mono text-foreground">
                                      ₹{formatINR(filteredTotals.sellValue)}
                                    </td>
                                    <td className={`p-2.5 text-right font-mono ${filteredTotals.pnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                      {filteredTotals.pnl >= 0 ? "+" : ""}₹{formatINR(filteredTotals.pnl)}
                                    </td>
                                    <td className={`p-2.5 text-right font-mono ${filteredTotalReturnPct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                      {filteredTotalReturnPct >= 0 ? "+" : ""}{filteredTotalReturnPct.toFixed(2)}%
                                    </td>
                                  </tr>
                                </tfoot>
                              )}
                            </table>
                          ) : (
                            <table className="w-full text-left text-xs">
                              <thead className="bg-muted/60 text-muted-foreground font-medium sticky top-0 border-b border-border z-10">
                                <tr>
                                  <th className="p-2.5">Stock / Asset</th>
                                  <th className="p-2.5">Type / Asset Class</th>
                                  <th className="p-2.5 text-right">Qty</th>
                                  <th className="p-2.5 text-right">Buy Value</th>
                                  <th className="p-2.5 text-right">Sell Value</th>
                                  <th className="p-2.5 text-right">Realised P&L</th>
                                  <th className="p-2.5 text-right">Return %</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border/60">
                                {filteredTrades.length === 0 ? (
                                  <tr>
                                    <td colSpan={7} className="p-4 text-center text-muted-foreground">
                                      No transactions match your search.
                                    </td>
                                  </tr>
                                ) : (
                                  filteredTrades.map((t) => {
                                    const isGain = t.realizedPnL >= 0;
                                    return (
                                      <tr key={t.id} className="hover:bg-muted/30 transition-colors">
                                        <td className="p-2.5 font-medium text-foreground">
                                          <div className="font-semibold">{t.name}</div>
                                          {t.isin && <div className="text-[10px] text-muted-foreground font-mono">{t.isin}</div>}
                                        </td>
                                        <td className="p-2.5">
                                          <Badge
                                            variant="outline"
                                            className={`text-[10px] font-mono ${
                                              t.category?.includes("Gold")
                                                ? "border-amber-500/30 text-amber-600 dark:text-amber-400 bg-amber-500/5"
                                                : t.category?.includes("Debt")
                                                ? "border-blue-500/30 text-blue-600 dark:text-blue-400 bg-blue-500/5"
                                                : t.tradeType === "long_term"
                                                ? "border-emerald-500/30 text-emerald-600 dark:text-emerald-400 bg-emerald-500/5"
                                                : "border-purple-500/30 text-purple-600 dark:text-purple-400 bg-purple-500/5"
                                            }`}
                                          >
                                            {t.category?.includes("Gold")
                                              ? "Gold (Sec 112)"
                                              : t.category?.includes("Debt")
                                              ? "Debt (Sec 50AA)"
                                              : t.tradeType === "long_term"
                                              ? "Equity LTCG"
                                              : "Equity STCG"}
                                          </Badge>
                                        </td>
                                        <td className="p-2.5 text-right font-mono">{formatTradeQty(t.quantity)}</td>
                                        <td className="p-2.5 text-right">
                                          <div className="font-mono text-foreground">₹{formatINR(t.buyValue)}</div>
                                          <div className="text-[10px] font-mono text-muted-foreground">{t.buyDate} @ ₹{formatINR(t.buyPrice)}</div>
                                        </td>
                                        <td className="p-2.5 text-right">
                                          <div className="font-mono text-foreground">₹{formatINR(t.sellValue)}</div>
                                          <div className="text-[10px] font-mono text-muted-foreground">{t.sellDate} @ ₹{formatINR(t.sellPrice)}</div>
                                        </td>
                                        <td className={`p-2.5 text-right font-mono font-semibold ${isGain ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                          {isGain ? "+" : ""}₹{formatINR(t.realizedPnL)}
                                        </td>
                                        <td className={`p-2.5 text-right font-mono ${isGain ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                          {isGain ? "+" : ""}{(t.returnPercentage || 0).toFixed(2)}%
                                        </td>
                                      </tr>
                                    );
                                  })
                                )}
                              </tbody>
                              {filteredTrades.length > 0 && (
                                <tfoot className="bg-muted/70 font-semibold border-t border-border sticky bottom-0 z-10">
                                  <tr>
                                    <td className="p-2.5 text-foreground" colSpan={3}>
                                      Total ({filteredTrades.length} lots)
                                    </td>
                                    <td className="p-2.5 text-right font-mono text-foreground">
                                      ₹{formatINR(filteredTotals.buyValue)}
                                    </td>
                                    <td className="p-2.5 text-right font-mono text-foreground">
                                      ₹{formatINR(filteredTotals.sellValue)}
                                    </td>
                                    <td className={`p-2.5 text-right font-mono ${filteredTotals.pnl >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                      {filteredTotals.pnl >= 0 ? "+" : ""}₹{formatINR(filteredTotals.pnl)}
                                    </td>
                                    <td className={`p-2.5 text-right font-mono ${filteredTotalReturnPct >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}>
                                      {filteredTotalReturnPct >= 0 ? "+" : ""}{filteredTotalReturnPct.toFixed(2)}%
                                    </td>
                                  </tr>
                                </tfoot>
                              )}
                            </table>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Empty State if no report uploaded for person */}
                {!hasReport && (
                  <div className="p-6 bg-muted/20 border border-dashed border-border rounded-xl text-center space-y-3">
                    <div className="h-10 w-10 mx-auto rounded-full bg-muted flex items-center justify-center text-muted-foreground">
                      <FileSpreadsheet className="h-5 w-5" />
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-foreground">
                        No Capital Gains Report for {person.name}
                      </div>
                      <p className="text-xs text-muted-foreground max-w-md mx-auto mt-1">
                        Download your Capital Gains statement (.xlsx) from Groww (Reports $\rightarrow$ Capital Gains $\rightarrow$ Excel) and upload it here to see realized gains, tax liabilities, and broker charge analysis.
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs gap-1.5"
                    >
                      <UploadCloud className="h-3.5 w-3.5" />
                      <span>Upload Groww Capital Gains Statement (.xlsx)</span>
                    </Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
