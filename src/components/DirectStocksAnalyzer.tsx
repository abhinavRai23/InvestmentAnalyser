import { useMemo, useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { 
  RefreshCw, 
  ExternalLink, 
  Users, 
  User, 
  ScrollText,
  Target,
  ShieldAlert,
  AlertTriangle,
  TrendingUp,
  TrendingDown,
  Info,
  SlidersHorizontal,
  Sparkles,
  Tag as TagIcon
} from "lucide-react";
import { useFilteredHoldings, usePortfolioStore } from "@/store/portfolioStore";
import { SyncLogsModal } from "./SyncLogsModal";
import { StockStrategyModal } from "./StockStrategyModal";
import { 
  StockSignalType, 
  findMatchingStockTarget, 
  evaluateStockSignal 
} from "@/lib/stockSignals";
import { resolveYahooTicker } from "@/lib/tickerMapping";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DataTable, ColumnDef } from "@/components/ui/data-table";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/utils";
import { Holding } from "@/lib/types";
import {
  useGrowwCache,
  resolveDisplayName,
  getGrowwUrl,
} from "@/hooks/useGrowwCache";

export function DirectStocksAnalyzer() {
  const holdings = useFilteredHoldings();
  const { 
    syncLivePrices, 
    isSyncing: isSyncingStore, 
    lastSynced,
    livePrices,
    stockTargets,
    loadStockTargets,
    saveStockTarget,
    deleteStockTarget
  } = usePortfolioStore();
  const { cache: growwCache, sync, isSyncing } = useGrowwCache();
  const [isLocalSyncing, setIsLocalSyncing] = useState(false);
  const [isLogsOpen, setIsLogsOpen] = useState(false);
  const [selectedStockForStrategy, setSelectedStockForStrategy] = useState<any | null>(null);
  const [isStrategyModalOpen, setIsStrategyModalOpen] = useState(false);
  const [signalFilter, setSignalFilter] = useState<'ALL' | StockSignalType | 'WITH_PLAN'>('ALL');

  useEffect(() => {
    loadStockTargets();
  }, [loadStockTargets]);

  const directStocks = useMemo(() => {
    return holdings.filter((h) => {
      // Exclude mutual funds
      if (h.assetType === "mutual_fund") return false;
      // Exclude custom bank, FD & pension assets (they belong in Bank, FD & Pension Assets tab)
      if (h.id.startsWith("custom-")) return false;
      if (
        ["FD", "Savings Account", "NPS", "PPF", "EPF"].includes(
          h.category || "",
        )
      )
        return false;
      return true;
    });
  }, [holdings]);

  const isAnySyncing = isSyncing || isSyncingStore || isLocalSyncing;

  const handleSync = async () => {
    setIsLocalSyncing(true);
    try {
      await Promise.all([
        sync(directStocks.map((h) => ({ name: h.name, isin: h.isin, assetType: h.assetType }))),
        syncLivePrices(),
      ]);
    } finally {
      setIsLocalSyncing(false);
    }
  };

  // Auto-fetch live market quotes and 1D returns ONLY if never synced or last sync was > 1 hour ago
  useEffect(() => {
    if (directStocks.length > 0 && !isSyncingStore) {
      const lastSyncedTime = lastSynced ? new Date(lastSynced).getTime() : 0;
      const isOlderThanOneHour = !lastSyncedTime || (Date.now() - lastSyncedTime > 60 * 60 * 1000);
      const hasMissingLive = directStocks.some((s) => s.oneDayReturnPercentage === undefined);
      if (isOlderThanOneHour && hasMissingLive) {
        syncLivePrices();
      }
    }
  }, [directStocks.length, lastSynced]);

  const totalPortfolioValue = useMemo(() => {
    return holdings.reduce((sum, h) => sum + h.currentValue, 0);
  }, [holdings]);

  const totalStockValue = useMemo(() => {
    return directStocks.reduce((sum, h) => sum + h.currentValue, 0);
  }, [directStocks]);

  const totalStockInvested = useMemo(() => {
    return directStocks.reduce((sum, h) => sum + h.investedValue, 0);
  }, [directStocks]);

  const totalStockGain = totalStockValue - totalStockInvested;
  const totalStockReturnPct =
    totalStockInvested > 0 ? (totalStockGain / totalStockInvested) * 100 : 0;

  const enrichedDirectStocks = useMemo(() => {
    return directStocks.map((stock) => {
      const entry =
        (stock.isin && growwCache[stock.isin]) || growwCache[stock.name];
      const ret1d =
        stock.oneDayReturnPercentage ??
        entry?.return_stats?.[0]?.return1d ??
        entry?.simple_return?.return1d ??
        entry?.stats?.return1d;
      const oneDayPct = typeof ret1d === "number" ? ret1d : null;
      const oneDayVal =
        stock.oneDayReturnAbsolute ??
        (oneDayPct !== null ? (stock.currentValue * oneDayPct) / 100 : null);

      let ret1y =
        (stock as any)._liveReturn1y ??
        entry?.return_stats?.[0]?.return1y ??
        entry?.simple_return?.return1y ??
        entry?.stats?.return1y ??
        entry?.returns?.year1 ??
        entry?.year1Return;

      if (typeof ret1y === "number" && Math.abs(ret1y) > 300) {
        ret1y = Number((ret1y / 100).toFixed(2));
      }
      const oneYearPct = typeof ret1y === "number" ? ret1y : null;
      const oneYearVal =
        oneYearPct !== null ? (stock.currentValue * oneYearPct) / 100 : null;

      const ret3y =
        entry?.return_stats?.[0]?.return3y ??
        entry?.simple_return?.return3y ??
        entry?.stats?.return3y ??
        entry?.returns?.year3 ??
        entry?.year3Return;

      const live =
        (stock.id && livePrices[stock.id]) ||
        (stock.isin && livePrices[stock.isin]) ||
        livePrices[stock.name];

      const yahooSymbol = resolveYahooTicker(stock.name, stock.isin);
      const target = findMatchingStockTarget(stock, yahooSymbol, stockTargets);

      const currentPrice =
        stock.marketPrice && stock.marketPrice > 0
          ? stock.marketPrice
          : stock.quantity && stock.quantity > 0
          ? stock.currentValue / stock.quantity
          : stock.currentValue;

      const signal = evaluateStockSignal(
        currentPrice,
        live || {
          price: currentPrice,
          date: new Date().toISOString(),
          fiftyTwoWeekHigh: (stock as any)._fiftyTwoWeekHigh,
          fiftyTwoWeekLow: (stock as any)._fiftyTwoWeekLow,
          fiftyTwoWeekAvg: (stock as any)._fiftyTwoWeekAvg,
        },
        target
      );

      const signalScore =
        signal.primarySignal === "TARGET_REACHED"
          ? 100
          : signal.primarySignal === "STOP_LOSS_HIT"
          ? 90
          : signal.primarySignal === "NEAR_52W_LOW"
          ? 80
          : signal.primarySignal === "NEAR_TARGET"
          ? 70
          : signal.primarySignal === "ABOVE_52W_AVG"
          ? 60
          : signal.primarySignal === "BELOW_52W_AVG"
          ? 40
          : 20;

      return {
        ...stock,
        _ret1d: oneDayPct,
        _oneDayVal: oneDayVal,
        _ret1y: oneYearPct,
        _oneYearVal: oneYearVal,
        _ret3y: typeof ret3y === "number" ? ret3y : null,
        _signal: signal,
        _signalScore: signalScore,
        _target: target,
        _currentPrice: currentPrice,
      };
    });
  }, [directStocks, growwCache, livePrices, stockTargets]);

  const signalCounts = useMemo(() => {
    let targetMet = 0;
    let stopLoss = 0;
    let nearLow = 0;
    let aboveAvg = 0;
    let belowAvg = 0;
    let withPlan = 0;

    for (const s of enrichedDirectStocks) {
      if (s._signal.hasCustomPlan) withPlan++;
      if (s._signal.primarySignal === "TARGET_REACHED") targetMet++;
      else if (s._signal.primarySignal === "STOP_LOSS_HIT") stopLoss++;
      else if (s._signal.primarySignal === "NEAR_52W_LOW") nearLow++;
      else if (s._signal.primarySignal === "ABOVE_52W_AVG") aboveAvg++;
      else if (s._signal.primarySignal === "BELOW_52W_AVG") belowAvg++;
    }

    return {
      total: enrichedDirectStocks.length,
      targetMet,
      stopLoss,
      nearLow,
      aboveAvg,
      belowAvg,
      withPlan,
    };
  }, [enrichedDirectStocks]);

  const displayedStocks = useMemo(() => {
    if (signalFilter === "ALL") return enrichedDirectStocks;
    if (signalFilter === "WITH_PLAN") return enrichedDirectStocks.filter((s) => s._signal.hasCustomPlan);
    return enrichedDirectStocks.filter((s) => s._signal.primarySignal === signalFilter);
  }, [enrichedDirectStocks, signalFilter]);

  const totalStock1DChange = useMemo(() => {
    return enrichedDirectStocks.reduce((sum, s) => sum + (s._oneDayVal ?? 0), 0);
  }, [enrichedDirectStocks]);
  const totalStock1DChangePct =
    totalStockValue > 0 ? (totalStock1DChange / totalStockValue) * 100 : 0;

  const groupedStocks = useMemo(() => {
    const groups: Record<string, any[]> = {
      "Stocks (Direct Equity)": [],
      "Equity ETFs": [],
      "Gold ETFs": [],
      "Silver ETFs": [],
      "Sovereign Gold Bonds (SGB)": [],
    };

    for (const stock of displayedStocks) {
      const nameLower = stock.name.toLowerCase();
      const isSgb =
        stock.assetType === "sgb" ||
        (stock.productType || "") === "SGB" ||
        nameLower.includes("goldbond") ||
        nameLower.includes("sgb");
      const isGold =
        stock.assetType === "gold" ||
        stock.strategicAssetClass === "Gold" ||
        nameLower.includes("gold");
      const isSilver =
        stock.assetType === "silver" ||
        stock.strategicAssetClass === "Silver" ||
        nameLower.includes("silver") ||
        nameLower.includes("silv");
      const displayNameLower = resolveDisplayName(stock, growwCache).toLowerCase();
      const isEtf =
        stock.assetType === "etf" ||
        (stock.productType || "").includes("ETF") ||
        nameLower.includes("etf") ||
        nameLower.includes("bees") ||
        nameLower.includes("masptop50") ||
        nameLower.includes("mafang") ||
        nameLower.includes("mon100") ||
        displayNameLower.includes("etf") ||
        displayNameLower.includes("bees");



      if (isSgb) {
        groups["Sovereign Gold Bonds (SGB)"].push(stock);
      } else if (isEtf && isGold) {
        groups["Gold ETFs"].push(stock);
      } else if (isEtf && isSilver) {
        groups["Silver ETFs"].push(stock);
      } else if (isEtf) {
        groups["Equity ETFs"].push(stock);
      } else if (isGold) {
        groups["Gold ETFs"].push(stock);
      } else if (isSilver) {
        groups["Silver ETFs"].push(stock);
      } else {
        groups["Stocks (Direct Equity)"].push(stock);
      }
    }

    // Sort items within each group by current value descending
    Object.keys(groups).forEach((key) => {
      groups[key].sort((a, b) => b.currentValue - a.currentValue);
    });

    return groups;
  }, [displayedStocks, growwCache]);

  const columns = useMemo(() => {
    const has1yData = enrichedDirectStocks.some(
      (s) => s._ret1y !== null && s._ret1y !== undefined,
    );
    const has3yData = enrichedDirectStocks.some(
      (s) => s._ret3y !== null && s._ret3y !== undefined,
    );

    const cols: ColumnDef<any>[] = [
      {
        header: "Instrument Name",
        cell: (row) => {
          const growwUrl = getGrowwUrl(row, growwCache);
          const hasMultipleOwners = row.owners && row.owners.length > 1;

          return (
            <div className="flex flex-col">
              <div className="flex items-center space-x-1.5 group">
                <span className="font-semibold text-foreground group-hover:text-indigo-600 transition-colors">
                  {resolveDisplayName(row, growwCache)}
                </span>
                <a
                  href={growwUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  title="View on Groww (opens in new tab)"
                  className="text-muted-foreground hover:text-indigo-600 transition-colors p-0.5 rounded-sm hover:bg-muted shrink-0"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 mt-1">
                <span className="text-xs text-muted-foreground">
                  {row.productType}
                </span>
                {row.owners && row.owners.length > 0 && (
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-normal px-1.5 py-0.2 ${hasMultipleOwners
                        ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30"
                        : "bg-muted/40 text-muted-foreground border-border"
                      }`}
                  >
                    {hasMultipleOwners ? (
                      <span className="flex items-center gap-1">
                        <Users className="h-2.5 w-2.5 text-amber-500 shrink-0" />
                        {row.owners.length} Members (
                        {row.owners
                          .map(
                            (o: any) =>
                              `${o.ownerName.split(" ")[0]} ${o.percentage.toFixed(0)}%`,
                          )
                          .join(", ")}
                        )
                      </span>
                    ) : (
                      <span className="flex items-center gap-1">
                        <User className="h-2.5 w-2.5 shrink-0 opacity-70" />
                        {row.owners[0].ownerName}
                      </span>
                    )}
                  </Badge>
                )}
              </div>
            </div>
          );
        },
      },
      {
        header: "Strategy & Signal",
        accessorKey: "_signalScore",
        enableSorting: true,
        cell: (row) => {
          const signal = row._signal;
          const target = row._target;

          let Icon = Info;
          if (signal?.iconName === "target") Icon = Target;
          else if (signal?.iconName === "stop-circle") Icon = ShieldAlert;
          else if (signal?.iconName === "alert-triangle") Icon = AlertTriangle;
          else if (signal?.iconName === "trending-up") Icon = TrendingUp;
          else if (signal?.iconName === "trending-down") Icon = TrendingDown;

          return (
            <div className="flex flex-col gap-1 py-0.5 min-w-[170px]">
              <div className="flex items-center gap-1.5">
                <Badge
                  variant="outline"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedStockForStrategy(row);
                    setIsStrategyModalOpen(true);
                  }}
                  title={signal?.message || "Click to set or adjust targets"}
                  className={`cursor-pointer transition-all hover:scale-105 select-none font-medium text-[11px] px-2 py-0.5 flex items-center gap-1 shrink-0 ${signal?.badgeClass || ""}`}
                >
                  <Icon className="h-3 w-3 shrink-0" />
                  <span>{signal?.badgeLabel || "Neutral"}</span>
                </Badge>

                <Button
                  variant="ghost"
                  size="icon"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedStockForStrategy(row);
                    setIsStrategyModalOpen(true);
                  }}
                  title={target ? "Edit strategy and targets" : "Set strategy condition & price targets"}
                  className={`h-6 w-6 p-0 shrink-0 ${target ? "text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/40" : "text-muted-foreground/60 hover:text-foreground hover:bg-muted"}`}
                >
                  <Target className="h-3.5 w-3.5" />
                </Button>
              </div>

              {/* Target and Stop-loss info if set */}
              {target?.targetPrice || target?.stopLossPrice ? (
                <div className="flex flex-wrap items-center gap-x-2 text-[10px] font-mono text-muted-foreground">
                  {target.targetPrice ? (
                    <span className="text-emerald-600 dark:text-emerald-400 font-semibold" title={`Target Sell Price: ₹${target.targetPrice}`}>
                      🎯 ₹{target.targetPrice.toLocaleString("en-IN")}
                      {signal?.distanceToTargetPct !== undefined && (
                        <span className="text-muted-foreground font-normal ml-0.5">
                          ({signal.distanceToTargetPct > 0 ? "+" : ""}{signal.distanceToTargetPct.toFixed(1)}%)
                        </span>
                      )}
                    </span>
                  ) : null}
                  {target.stopLossPrice ? (
                    <span className="text-rose-600 dark:text-rose-400 font-semibold" title={`Stop-loss: ₹${target.stopLossPrice}`}>
                      🛡️ ₹{target.stopLossPrice.toLocaleString("en-IN")}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {/* Investment Thesis / Notes or prompt to set */}
              {target?.notes ? (
                <span
                  className="text-[10px] text-muted-foreground truncate max-w-[200px] italic cursor-pointer hover:text-foreground"
                  title={`Investment Thesis: "${target.notes}"`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedStockForStrategy(row);
                    setIsStrategyModalOpen(true);
                  }}
                >
                  "{target.notes}"
                </span>
              ) : !target ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedStockForStrategy(row);
                    setIsStrategyModalOpen(true);
                  }}
                  className="text-left text-[10px] text-muted-foreground/70 hover:text-indigo-600 hover:underline flex items-center gap-1 w-fit transition-colors cursor-pointer"
                >
                  <span>+ Set goal / thesis</span>
                </button>
              ) : null}
            </div>
          );
        },
      },
      {
        header: "Member / Owner",
        accessorKey: "ownerId",
        enableSorting: true,
        cell: (row) => {
          if (!row.owners || row.owners.length === 0)
            return <span className="text-muted-foreground">-</span>;
          if (row.owners.length === 1) {
            return (
              <div className="flex items-center space-x-1">
                <User className="h-3 w-3 text-muted-foreground shrink-0" />
                <span className="text-xs font-medium text-foreground whitespace-nowrap">
                  {row.owners[0].ownerName}
                </span>
              </div>
            );
          }
          return (
            <div className="flex flex-col text-xs max-w-[150px]">
              <span className="font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1">
                <Users className="h-3 w-3" /> {row.owners.length} Members
              </span>
              <span
                className="text-[11px] text-muted-foreground truncate"
                title={row.owners
                  .map(
                    (o: any) => `${o.ownerName}: ${o.percentage.toFixed(1)}%`,
                  )
                  .join(", ")}
              >
                {row.owners
                  .map(
                    (o: any) =>
                      `${o.ownerName.split(" ")[0]} (${o.percentage.toFixed(0)}%)`,
                  )
                  .join(", ")}
              </span>
            </div>
          );
        },
      },
      {
        header: "Quantity",
        accessorKey: "quantity",
        enableSorting: true,
        cell: (row) => (
          <span className="font-medium">{row.quantity || "-"}</span>
        ),
      },
      {
        header: "Invested Value",
        accessorKey: "investedValue",
        enableSorting: true,
        cell: (row) => (
          <span className="text-muted-foreground">
            {formatCurrency(row.investedValue)}
          </span>
        ),
      },
      {
        header: "Current Value",
        accessorKey: "currentValue",
        enableSorting: true,
        cell: (row) => (
          <span className="font-semibold">
            {formatCurrency(row.currentValue)}
          </span>
        ),
      },
      {
        header: "Returns",
        accessorKey: "absoluteReturn",
        enableSorting: true,
        cell: (row) => {
          const isPositive = row.absoluteReturn >= 0;
          return (
            <div className="flex flex-col">
              <span
                className={`font-semibold ${isPositive ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
              >
                {formatCurrency(row.absoluteReturn)}
              </span>
              <span
                className={`text-xs ${isPositive ? "text-emerald-600/90 dark:text-emerald-300" : "text-rose-600/90 dark:text-rose-300"}`}
              >
                {row.returnPercentage.toFixed(2)}%
              </span>
            </div>
          );
        },
      },
    ];

    cols.push({
      header: "1D Return",
      accessorKey: "_ret1d",
      enableSorting: true,
      cell: (row) => {
        const pct = row._ret1d;
        const val = row._oneDayVal;
        if (pct === null || pct === undefined)
          return <span className="text-muted-foreground">-</span>;
        const isPos = pct >= 0;
        return (
          <div className="flex flex-col">
            <span
              className={`font-semibold font-mono text-xs ${isPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
            >
              {val !== null && val !== undefined ? `${isPos ? "+" : ""}${formatCurrency(val)}` : "-"}
            </span>
            <span
              className={`text-[10px] font-mono ${isPos ? "text-emerald-600/90 dark:text-emerald-300" : "text-rose-600/90 dark:text-rose-300"}`}
            >
              {isPos ? "+" : ""}{pct.toFixed(2)}%
            </span>
          </div>
        );
      },
    });

    cols.push({
      header: "1Y Return",
      accessorKey: "_ret1y",
      enableSorting: true,
      cell: (row) => {
        const pct = row._ret1y;
        const val = row._oneYearVal;
        if (pct === null || pct === undefined)
          return <span className="text-muted-foreground">-</span>;
        const isPos = pct >= 0;
        return (
          <div className="flex flex-col">
            <span
              className={`font-semibold font-mono text-xs ${isPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
            >
              {val !== null && val !== undefined ? `${isPos ? "+" : ""}${formatCurrency(val)}` : "-"}
            </span>
            <span
              className={`text-[10px] font-mono ${isPos ? "text-emerald-600/90 dark:text-emerald-300" : "text-rose-600/90 dark:text-rose-300"}`}
            >
              {isPos ? "+" : ""}{pct.toFixed(2)}%
            </span>
          </div>
        );
      },
    });

    if (has3yData) {
      cols.push({
        header: "3Y Ret",
        accessorKey: "_ret3y",
        enableSorting: true,
        cell: (row) => {
          const ret = row._ret3y;
          if (ret === null || ret === undefined)
            return <span className="text-muted-foreground">-</span>;
          const isPos = ret >= 0;
          return (
            <span
              className={`font-medium whitespace-nowrap ${isPos ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
            >
              {ret.toFixed(2)}%
            </span>
          );
        },
      });
    }

    cols.push({
      header: "Allocation",
      accessorKey: "allocation",
      enableSorting: false,
      cell: (row) => {
        const alloc =
          totalPortfolioValue > 0
            ? (row.currentValue / totalPortfolioValue) * 100
            : 0;
        return (
          <span className="text-muted-foreground">{alloc.toFixed(2)}%</span>
        );
      },
    });

    return cols;
  }, [enrichedDirectStocks, totalPortfolioValue, growwCache]);

  if (directStocks.length === 0) {
    return (
      <Card className="border-none shadow-none bg-transparent">
        <CardContent className="flex flex-col items-center justify-center py-12 text-center">
          <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center mb-4">
            <span className="text-xl">📈</span>
          </div>
          <h3 className="text-lg font-semibold">No Direct Stocks Found</h3>
          <p className="text-muted-foreground mt-2 max-w-sm">
            You don't have any direct stock holdings in the selected portfolio.
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div>
              <CardTitle>Direct Stocks & Demat Holdings</CardTitle>
              <CardDescription className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1 text-xs">
                <span>{directStocks.length} holdings</span>
                <span>•</span>
                <span>
                  Invested:{" "}
                  <strong className="font-semibold text-foreground font-mono">
                    {formatCurrency(totalStockInvested)}
                  </strong>
                </span>
                <span>•</span>
                <span>
                  Current:{" "}
                  <strong className="font-semibold text-foreground font-mono">
                    {formatCurrency(totalStockValue)}
                  </strong>
                </span>
                <span
                  className={`font-semibold font-mono text-xs ${totalStockGain >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
                >
                  ({totalStockGain >= 0 ? "+" : ""}
                  {formatCurrency(totalStockGain)} /{" "}
                  {totalStockGain >= 0 ? "+" : ""}
                  {totalStockReturnPct.toFixed(2)}%)
                </span>
                {totalStock1DChange !== 0 && (
                  <>
                    <span>•</span>
                    <span>1D Return: </span>
                    <span
                      className={`font-semibold font-mono text-xs ${totalStock1DChange >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
                    >
                      {totalStock1DChange >= 0 ? "+" : ""}
                      {formatCurrency(totalStock1DChange)} (
                      {totalStock1DChange >= 0 ? "+" : ""}
                      {totalStock1DChangePct.toFixed(2)}%)
                    </span>
                  </>
                )}
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsLogsOpen(true)}
                className="h-9 text-xs gap-1.5"
                title="View sync diagnostics and logs"
              >
                <ScrollText className="h-3.5 w-3.5 text-amber-500" />
                Sync Logs
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleSync}
                disabled={isAnySyncing}
              >
                <RefreshCw
                  className={`h-4 w-4 mr-2 ${isAnySyncing ? "animate-spin" : ""}`}
                />
                {isAnySyncing ? "Syncing Quotes..." : "Sync Live Quotes"}
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* Signals & Strategy Targets Filter Toolbar */}
      <div className="flex flex-wrap items-center gap-2 p-3 rounded-lg border bg-card/60 backdrop-blur-sm text-xs shadow-xs">
        <div className="flex items-center gap-1.5 font-medium text-muted-foreground mr-1">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>Signals & Alerts:</span>
        </div>

        <button
          type="button"
          onClick={() => setSignalFilter("ALL")}
          className={`px-2.5 py-1 rounded-full transition-all text-xs font-medium border cursor-pointer ${
            signalFilter === "ALL"
              ? "bg-foreground text-background border-foreground font-semibold shadow-xs"
              : "bg-background text-muted-foreground hover:text-foreground border-border hover:bg-muted/50"
          }`}
        >
          All ({signalCounts.total})
        </button>

        {signalCounts.targetMet > 0 && (
          <button
            type="button"
            onClick={() => setSignalFilter("TARGET_REACHED")}
            className={`px-2.5 py-1 rounded-full transition-all text-xs font-medium border flex items-center gap-1 cursor-pointer ${
              signalFilter === "TARGET_REACHED"
                ? "bg-blue-600 text-white border-blue-600 shadow-xs font-semibold"
                : "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30 hover:bg-blue-500/20"
            }`}
          >
            <Info className="h-3 w-3" />
            Target Met ({signalCounts.targetMet})
          </button>
        )}

        {signalCounts.stopLoss > 0 && (
          <button
            type="button"
            onClick={() => setSignalFilter("STOP_LOSS_HIT")}
            className={`px-2.5 py-1 rounded-full transition-all text-xs font-medium border flex items-center gap-1 cursor-pointer ${
              signalFilter === "STOP_LOSS_HIT"
                ? "bg-rose-600 text-white border-rose-600 shadow-xs font-semibold"
                : "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30 hover:bg-rose-500/20"
            }`}
          >
            <ShieldAlert className="h-3 w-3" />
            Stop Loss Hit ({signalCounts.stopLoss})
          </button>
        )}

        {signalCounts.nearLow > 0 && (
          <button
            type="button"
            onClick={() => setSignalFilter("NEAR_52W_LOW")}
            className={`px-2.5 py-1 rounded-full transition-all text-xs font-medium border flex items-center gap-1 cursor-pointer ${
              signalFilter === "NEAR_52W_LOW"
                ? "bg-red-600 text-white border-red-600 shadow-xs font-semibold"
                : "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30 hover:bg-red-500/20"
            }`}
          >
            <AlertTriangle className="h-3 w-3" />
            Near 52W Low ({signalCounts.nearLow})
          </button>
        )}

        <button
          type="button"
          onClick={() => setSignalFilter("ABOVE_52W_AVG")}
          className={`px-2.5 py-1 rounded-full transition-all text-xs font-medium border flex items-center gap-1 cursor-pointer ${
            signalFilter === "ABOVE_52W_AVG"
              ? "bg-emerald-600 text-white border-emerald-600 shadow-xs font-semibold"
              : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20"
          }`}
        >
          <TrendingUp className="h-3 w-3" />
          Above 52W Avg ({signalCounts.aboveAvg})
        </button>

        <button
          type="button"
          onClick={() => setSignalFilter("BELOW_52W_AVG")}
          className={`px-2.5 py-1 rounded-full transition-all text-xs font-medium border flex items-center gap-1 cursor-pointer ${
            signalFilter === "BELOW_52W_AVG"
              ? "bg-amber-600 text-white border-amber-600 shadow-xs font-semibold"
              : "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30 hover:bg-amber-500/20"
          }`}
        >
          <TrendingDown className="h-3 w-3" />
          Below 52W Avg ({signalCounts.belowAvg})
        </button>

        <div className="h-4 w-px bg-border my-auto mx-0.5" />

        <button
          type="button"
          onClick={() => setSignalFilter("WITH_PLAN")}
          className={`px-2.5 py-1 rounded-full transition-all text-xs font-medium border flex items-center gap-1 cursor-pointer ${
            signalFilter === "WITH_PLAN"
              ? "bg-indigo-600 text-white border-indigo-600 shadow-xs font-semibold"
              : "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/30 hover:bg-indigo-500/20"
          }`}
        >
          <Target className="h-3 w-3" />
          With Strategy Plan ({signalCounts.withPlan})
        </button>

        {signalFilter !== "ALL" && (
          <button
            type="button"
            onClick={() => setSignalFilter("ALL")}
            className="text-xs text-muted-foreground hover:text-foreground underline ml-auto cursor-pointer"
          >
            Reset filter
          </button>
        )}
      </div>

      {Object.entries(groupedStocks)
        .filter(([_, items]) => items.length > 0)
        .map(([groupName, items]) => {
          const groupInvested = items.reduce(
            (sum, h) => sum + h.investedValue,
            0,
          );
          const groupTotal = items.reduce((sum, h) => sum + h.currentValue, 0);
          const groupGain = groupTotal - groupInvested;
          const groupReturnPct =
            groupInvested > 0 ? (groupGain / groupInvested) * 100 : 0;
          const groupAlloc =
            totalPortfolioValue > 0
              ? (groupTotal / totalPortfolioValue) * 100
              : 0;
          const group1DChange = items.reduce((sum, h) => sum + (h._oneDayVal ?? 0), 0);
          const group1DChangePct = groupTotal > 0 ? (group1DChange / groupTotal) * 100 : 0;

          return (
            <Card key={groupName} className="overflow-hidden shadow-sm">
              <div className="bg-muted/30 px-6 py-3.5 border-b flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-lg text-foreground">
                    {groupName}
                  </h3>
                  <span className="text-xs text-muted-foreground">
                    {items.length} holdings • {groupAlloc.toFixed(1)}% of
                    Portfolio
                  </span>
                </div>
                <div className="flex items-center gap-4 text-xs md:text-sm shrink-0">
                  <div>
                    <span className="text-muted-foreground block text-[10px] font-bold uppercase tracking-wider">
                      Invested
                    </span>
                    <span className="font-semibold text-foreground font-mono">
                      {formatCurrency(groupInvested)}
                    </span>
                  </div>
                  <div className="h-6 w-px bg-border my-auto"></div>
                  <div>
                    <span className="text-muted-foreground block text-[10px] font-bold uppercase tracking-wider">
                      Current Value
                    </span>
                    <span className="font-semibold text-foreground font-mono">
                      {formatCurrency(groupTotal)}
                    </span>
                  </div>
                  <div className="h-6 w-px bg-border my-auto"></div>
                  <div>
                    <span className="text-muted-foreground block text-[10px] font-bold uppercase tracking-wider">
                      Returns
                    </span>
                    <span
                      className={`font-bold font-mono ${groupGain >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
                    >
                      {groupGain >= 0 ? "+" : ""}
                      {groupReturnPct.toFixed(2)}%
                    </span>
                  </div>
                  {group1DChange !== 0 && (
                    <>
                      <div className="h-6 w-px bg-border my-auto"></div>
                      <div>
                        <span className="text-muted-foreground block text-[10px] font-bold uppercase tracking-wider">
                          1D Move
                        </span>
                        <span
                          className={`font-bold font-mono ${group1DChange >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}`}
                        >
                          {group1DChange >= 0 ? "+" : ""}
                          {formatCurrency(group1DChange)} ({group1DChange >= 0 ? "+" : ""}{group1DChangePct.toFixed(2)}%)
                        </span>
                      </div>
                    </>
                  )}
                </div>
              </div>
              <CardContent className="p-0">
                <DataTable columns={columns} data={items} />
              </CardContent>
            </Card>
          );
        })}

      <SyncLogsModal
        open={isLogsOpen}
        onOpenChange={setIsLogsOpen}
      />

      <StockStrategyModal
        open={isStrategyModalOpen}
        onOpenChange={setIsStrategyModalOpen}
        stock={selectedStockForStrategy}
        existingTarget={selectedStockForStrategy?._target}
        onSave={saveStockTarget}
        onDelete={deleteStockTarget}
      />
    </div>
  );
}
