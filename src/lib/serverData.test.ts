import { describe, it, expect } from "vitest";
import { getServerPortfolioData, getServerTaxReports } from "./serverData";
import fs from "fs";
import path from "path";

describe("serverData deduplication", () => {
  it("loads tax reports from data/tax", () => {
    process.env.ENABLE_LOCAL_PORTFOLIO = "true";
    const taxReports = getServerTaxReports();
    console.log("Tax reports count:", taxReports.length);
    taxReports.forEach(r => {
      console.log("Person:", r.ownerName, "UCC:", r.ucc, "PAN:", r.pan, "Trades count:", r.trades.length);
      console.log("  Summary:", r.summary);
    });
    expect(taxReports.length).toBeGreaterThan(0);
  });
  it("loads portfolio and keeps only the newer dated file on disk", () => {
    process.env.ENABLE_LOCAL_PORTFOLIO = "true";
    const data = getServerPortfolioData();
    expect(data).toBeDefined();
    expect(data?.holdings.length).toBeGreaterThan(0);

    // Verify older duplicate file was removed from disk
    const reportsDir = path.join(process.cwd(), "data", "reports");
    const olderFile = path.join(reportsDir, "Stocks_Holdings_Statement_9020149214_29-10-2026.xlsx");
    expect(fs.existsSync(olderFile)).toBe(false);

    // Verify there is at least one active current statement for UCC 9020149214
    const files = fs.readdirSync(reportsDir);
    const hasActiveStockFile = files.some(
      (f) => f.startsWith("Stocks_Holdings_Statement_9020149214_") && f.endsWith(".xlsx")
    );
    expect(hasActiveStockFile).toBe(true);

    // Verify sold/extinguished zero-value positions (like defunct Yes Bank INE528G01027) are excluded from active holdings
    const yesBankHolding = data?.holdings.find(h => h.name.toUpperCase().includes("YES BANK"));
    expect(yesBankHolding).toBeUndefined();

    const mfs = data?.holdings.filter(h => h.assetType === 'mutual_fund') || [];
    console.log("MUTUAL FUNDS COUNT:", mfs.length, "Total holdings:", data?.holdings.length);
    console.log("MF holdings data keys:", Object.keys(data?.mfHoldings || {}).length);
  });
});

