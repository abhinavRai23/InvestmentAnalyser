import { NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import { getServerPortfolioData } from '@/lib/serverData';
import { 
  parseExcelStatement, 
  parseCustomAssetsExcel, 
  combinePortfolios, 
  generateBankFDTemplateWorkbook,
  extractStatementMetadata,
  isSameStatementGroup
} from '@/lib/parser';
import { isTaxReportFile, parseTaxReport, combineTaxReports } from '@/lib/taxParser';
import { getMFHoldingsData } from '@/lib/dataProvider';
import { PortfolioData, CustomAsset, Person, Holding, PersonTaxReport } from '@/lib/types';

function isLocalModeEnabled(): boolean {
  const isDev = process.env.NODE_ENV === 'development';
  const isExplicitlyDisabled = process.env.ENABLE_LOCAL_PORTFOLIO === 'false';
  const isExplicitlyEnabled = process.env.ENABLE_LOCAL_PORTFOLIO === 'true';
  return isExplicitlyEnabled || (isDev && !isExplicitlyDisabled);
}

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const files = formData.getAll('files') as File[];

    if (!files || files.length === 0) {
      return NextResponse.json({ error: 'No files provided' }, { status: 400 });
    }

    const isLocalMode = isLocalModeEnabled();
    const reportsDir = path.join(process.cwd(), 'data', 'reports');

    if (isLocalMode && !fs.existsSync(reportsDir)) {
      fs.mkdirSync(reportsDir, { recursive: true });
    }

    let savedCount = 0;
    const inMemoryStatements: { ownerId: string; holdings: Holding[] }[] = [];
    const inMemoryCustomAssets: CustomAsset[] = [];
    const inMemoryTaxReports: Array<NonNullable<ReturnType<typeof parseTaxReport>> & { filename: string }> = [];
    const inMemoryPeopleMap = new Map<string, Person>();

    for (const file of files) {
      const fileNameLower = file.name.toLowerCase();

      // 1. Handle JSON Backup or Custom Assets file
      if (fileNameLower.endsWith('.json')) {
        const text = await file.text();
        try {
          const parsedJson = JSON.parse(text);
          // Check if it's a full portfolio backup
          if (parsedJson && (parsedJson.holdings || parsedJson.customAssets || parsedJson.portfolio)) {
            const backupData: PortfolioData = parsedJson.portfolio || parsedJson;
            if (Array.isArray(backupData.holdings)) {
              inMemoryStatements.push({
                ownerId: backupData.people?.[0]?.name || 'Imported User',
                holdings: backupData.holdings
              });
            }
            if (Array.isArray(backupData.customAssets)) {
              inMemoryCustomAssets.push(...backupData.customAssets);
            }
            if (Array.isArray(backupData.people)) {
              backupData.people.forEach(p => inMemoryPeopleMap.set(p.id, p));
            }
            if (Array.isArray(backupData.taxReports)) {
              // Preserve backup tax reports
            }
            savedCount++;
            continue;
          }

          // Check if it's an array of custom assets
          if (Array.isArray(parsedJson)) {
            inMemoryCustomAssets.push(...parsedJson);
            savedCount++;
            continue;
          }
        } catch (e) {
          console.warn(`Could not parse JSON file ${file.name}:`, e);
        }
        continue;
      }

      // 2. Handle Excel files (.xlsx)
      if (fileNameLower.endsWith('.xlsx') && !file.name.startsWith('~')) {
        const bytes = await file.arrayBuffer();
        const buffer = Buffer.from(bytes);

        // Check if file is a Capital Gains / Tax statement
        if (isTaxReportFile(file.name, buffer)) {
          const taxParsed = parseTaxReport(buffer, file.name);
          if (taxParsed) {
            if (isLocalMode) {
              const taxDir = path.join(process.cwd(), 'data', 'tax');
              if (!fs.existsSync(taxDir)) {
                fs.mkdirSync(taxDir, { recursive: true });
              }
              const filePath = path.join(taxDir, file.name);
              fs.writeFileSync(filePath, buffer);
            }
            inMemoryTaxReports.push({ ...taxParsed, filename: file.name });
            if (taxParsed.name) {
              inMemoryPeopleMap.set(taxParsed.name, { id: taxParsed.name, name: taxParsed.name });
            }
            savedCount++;
            continue;
          }
        }

        // Check if file is a Bank / FD Custom Assets spreadsheet
        const customParsed = parseCustomAssetsExcel(buffer);
        if (customParsed && customParsed.assets.length > 0) {
          if (isLocalMode) {
            const filePath = path.join(reportsDir, file.name);
            fs.writeFileSync(filePath, buffer);
          }
          inMemoryCustomAssets.push(...customParsed.assets);
          if (customParsed.ownerId) {
            inMemoryPeopleMap.set(customParsed.ownerId, { id: customParsed.ownerId, name: customParsed.ownerId });
          }
          savedCount++;
          continue;
        }

        // Check if file is a Groww statement (Mutual Funds or Stocks)
        const parsed = parseExcelStatement(buffer, file.name);
        if (parsed) {
          // If in local dev mode, save to disk and remove any older statement of same type & user
          if (isLocalMode) {
            try {
              const existingFiles = fs.readdirSync(reportsDir).filter(f => f.endsWith('.xlsx') && !f.startsWith('~'));
              for (const exFile of existingFiles) {
                if (exFile === file.name) continue;
                const exPath = path.join(reportsDir, exFile);
                try {
                  const exBuf = fs.readFileSync(exPath);
                  const exMeta = extractStatementMetadata(exBuf, exFile);
                  if (isSameStatementGroup(parsed, exMeta)) {
                    // If new file is newer or same date, delete older existing file from disk
                    if (parsed.statementTimestamp >= exMeta.statementTimestamp) {
                      fs.unlinkSync(exPath);
                      console.log(`[Upload] Removed older statement file "${exFile}" in favor of newer "${file.name}"`);
                    }
                  }
                } catch {
                  // ignore individual read/unlink error
                }
              }
            } catch (err) {
              console.warn("Error checking existing reports during upload:", err);
            }

            const filePath = path.join(reportsDir, file.name);
            fs.writeFileSync(filePath, buffer);
          }

          inMemoryStatements.push(parsed);
          savedCount++;
        } else {
          console.warn(`Could not parse ${file.name} as Groww statement`);
        }
      }
    }

    // In local dev mode with disk files, re-parse all local reports if available
    let responsePortfolio: PortfolioData | null = null;
    if (isLocalMode) {
      responsePortfolio = getServerPortfolioData();
    }

    // If not in local mode or local had no data, build combined portfolio from uploaded files
    if (!responsePortfolio && (inMemoryStatements.length > 0 || inMemoryCustomAssets.length > 0)) {
      const combined = combinePortfolios(inMemoryStatements);

      // Merge people from custom assets
      inMemoryCustomAssets.forEach(ca => {
        if (!combined.people.some(p => p.id === ca.ownerId || p.name === ca.ownerId)) {
          combined.people.push({ id: ca.ownerId, name: ca.ownerId });
        }
      });

      inMemoryPeopleMap.forEach((person, id) => {
        if (!combined.people.some(p => p.id === id || p.name === person.name)) {
          combined.people.push(person);
        }
      });

      combined.customAssets = inMemoryCustomAssets;
      combined.mfHoldings = getMFHoldingsData();
      responsePortfolio = combined;
    } else if (responsePortfolio && inMemoryCustomAssets.length > 0) {
      // Merge custom assets uploaded in this batch
      responsePortfolio.customAssets = [
        ...(responsePortfolio.customAssets || []),
        ...inMemoryCustomAssets
      ];
    }

    if (responsePortfolio && inMemoryTaxReports.length > 0) {
      const newlyParsedTax = combineTaxReports(inMemoryTaxReports);
      const existingTax = responsePortfolio.taxReports || [];
      const mergedTaxMap = new Map<string, PersonTaxReport>();
      existingTax.forEach(t => mergedTaxMap.set(t.ownerId.toLowerCase(), t));
      newlyParsedTax.forEach(t => mergedTaxMap.set(t.ownerId.toLowerCase(), t));
      responsePortfolio.taxReports = Array.from(mergedTaxMap.values());
    }

    return NextResponse.json({
      success: true,
      savedCount,
      data: responsePortfolio
    });
  } catch (error: any) {
    console.error('Failed to upload report files:', error);
    return NextResponse.json({ error: error.message || 'Failed to upload reports' }, { status: 500 });
  }
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);

    // Endpoint for downloading Bank & FD Excel Template
    if (searchParams.get('template') === 'bank-fd') {
      const buffer = generateBankFDTemplateWorkbook();
      return new Response(buffer as unknown as BodyInit, {
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="Bank_and_FD_Template.xlsx"',
        },
      });
    }

    // Security check: Only list server disk files if local mode is enabled
    if (!isLocalModeEnabled()) {
      return NextResponse.json({ files: [] });
    }

    const reportsDir = path.join(process.cwd(), 'data', 'reports');
    if (!fs.existsSync(reportsDir)) {
      return NextResponse.json({ files: [] });
    }

    const fileNames = fs.readdirSync(reportsDir).filter(f => f.endsWith('.xlsx') && !f.startsWith('~'));
    const fileDetails = fileNames.map(name => {
      const filePath = path.join(reportsDir, name);
      const stats = fs.statSync(filePath);
      return {
        name,
        size: stats.size,
        modified: stats.mtime.toISOString()
      };
    });

    return NextResponse.json({ files: fileDetails });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
