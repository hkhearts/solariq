import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import * as XLSX from 'xlsx';
import type { BoqExtractedEquipment } from '../../../shared/solarEngine.js';

const require = createRequire(import.meta.url);

export interface ExtractedElectricityBill {
  consumerName?: string;
  consumerNumber?: string;
  electricityProvider?: string;
  discomKeySuggestion?: string;
  consumerCategory?: string;
  billingPeriod?: string;
  unitsConsumedKwh?: number;
  totalBillAmountInr?: number;
  tariffPerKwh?: number;
  sanctionedLoadKw?: number;
  extractionMethod: 'pdf-text' | 'tesseract-ocr' | 'plain-text' | 'fallback';
  confidenceNote: string;
  rawTextPreview: string;
  verified: false; // Never treated as verified until user confirms
}

export interface ExtractedCommercialBoq {
  items: BoqExtractedEquipment[];
  detectedMonthlyKwh?: number;
  detectedPeakDemandKva?: number;
  detectedBatteryKwh?: number;
  detectedBatteryKw?: number;
  extractionMethod: 'xlsx-spreadsheet' | 'pdf-text' | 'tesseract-ocr' | 'plain-text' | 'fallback';
  confidenceNote: string;
  rawTextPreview: string;
  verified: false;
}

const DISCOM_PATTERNS: { key: string; label: string; regex: RegExp }[] = [
  { key: 'karnataka-bescom', label: 'BESCOM / Karnataka', regex: /\b(bescom|hescom|mescom|gescom|cesc\s*mysore|bangalore\s*electricity)\b/i },
  { key: 'maharashtra-msedcl', label: 'MSEDCL / Mahavitaran', regex: /\b(msedcl|mahavitaran|mahadiscom|adani\s*electricity|tata\s*power\s*mumbai|best\s*undertaking)\b/i },
  { key: 'gujarat-guvnl', label: 'GUVNL / Gujarat', regex: /\b(ugvcl|dgvcl|pgvcl|mgvcl|guvnl|torrent\s*power)\b/i },
  { key: 'tamilnadu-tangedco', label: 'TANGEDCO / TNPDCL', regex: /\b(tangedco|tneb|tnpdcl)\b/i },
  { key: 'delhi-bses', label: 'BSES / TPDDL Delhi', regex: /\b(bses|brpl|bypl|tpddl|tata\s*power\s*ddl|ndmc)\b/i },
  { key: 'telangana-tsspdcl', label: 'TGSPDCL / TSSPDCL', regex: /\b(tsspdcl|tgspdcl|tsnpdcl|tgnpdcl)\b/i },
  { key: 'rajasthan-jvvnl', label: 'JVVNL / Rajasthan', regex: /\b(jvvnl|avvnl|jdvvnl|jaipur\s*vidyut)\b/i },
  { key: 'uttarpradesh-uppcl', label: 'UPPCL / NPCL', regex: /\b(uppcl|pvvnl|dvvnl|mvvnl|puvvnl|npcl|kesco)\b/i },
  { key: 'kerala-kseb', label: 'KSEB Kerala', regex: /\b(kseb|kerala\s*state\s*electricity)\b/i },
  { key: 'andhrapradesh-apcpdcl', label: 'APSPDCL / APCPDCL', regex: /\b(apcpdcl|apepdcl|apspdcl)\b/i },
  { key: 'westbengal-wbsedcl', label: 'WBSEDCL / CESC', regex: /\b(wbsedcl|cesc\s*kolkata|cesc)\b/i },
  { key: 'haryana-dhbvn', label: 'DHBVN / UHBVN', regex: /\b(dhbvn|uhbvn)\b/i },
  { key: 'punjab-pspcl', label: 'PSPCL Punjab', regex: /\b(pspcl)\b/i },
  { key: 'madhyapradesh-mpmkvvcl', label: 'MPPKVVCL / MP', regex: /\b(mppkvvcl|mpmkvvcl|mppokvvcl)\b/i },
  { key: 'odisha-tpcodl', label: 'TPCODL / Odisha', regex: /\b(tpcodl|tpsodl|tpnodl|tpwodl)\b/i },
];

async function extractTextFromFile(
  filePath: string,
  mimeType: string,
  originalName: string,
): Promise<{ text: string; method: 'pdf-text' | 'tesseract-ocr' | 'plain-text' | 'fallback'; note: string }> {
  const ext = path.extname(originalName).toLowerCase();

  if (mimeType.startsWith('text/') || ext === '.txt' || ext === '.csv') {
    const text = fs.readFileSync(filePath, 'utf8');
    return {
      text,
      method: 'plain-text',
      note: 'Extracted directly from uploaded text/CSV file. Please verify all fields.',
    };
  }

  if (mimeType === 'application/pdf' || ext === '.pdf') {
    try {
      const pdfParse = require('pdf-parse/lib/pdf-parse.js') as (buf: Buffer) => Promise<{ text: string }>;
      const buf = fs.readFileSync(filePath);
      const parsed = await pdfParse(buf);
      if (parsed.text && parsed.text.trim().length > 10) {
        return {
          text: parsed.text,
          method: 'pdf-text',
          note: 'Text extracted from PDF document. Scanned-only PDFs may yield sparse text; confirm all values.',
        };
      }
      return {
        text: parsed.text || '',
        method: 'fallback',
        note: 'PDF contained little or no embedded text (possibly a scanned image PDF). Enter or correct values manually.',
      };
    } catch (err) {
      return {
        text: '',
        method: 'fallback',
        note: `PDF parsing encountered an error (${(err as Error).message}). Enter values manually.`,
      };
    }
  }

  if (mimeType.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.bmp'].includes(ext)) {
    try {
      const Tesseract = await import('tesseract.js');
      const result = await Tesseract.recognize(filePath, 'eng', {
        logger: () => {
          // suppress verbose progress logs
        },
      });
      const text = result.data?.text || '';
      return {
        text,
        method: 'tesseract-ocr',
        note: text.trim().length > 15
          ? `OCR completed (Tesseract confidence ~${Math.round(result.data?.confidence || 0)}%). Review and confirm all extracted numbers.`
          : 'OCR produced minimal readable text from the image. Please verify and enter fields manually.',
      };
    } catch (err) {
      return {
        text: '',
        method: 'fallback',
        note: `Image OCR unavailable (${(err as Error).message}). Please enter bill values manually.`,
      };
    }
  }

  return {
    text: '',
    method: 'fallback',
    note: 'Unsupported file content for automatic extraction. Please enter values manually.',
  };
}

function parseFirstNumber(text: string, regexes: RegExp[]): number | undefined {
  for (const rx of regexes) {
    const match = text.match(rx);
    if (match && match[1]) {
      const cleaned = match[1].replace(/,/g, '').trim();
      const num = Number(cleaned);
      if (!Number.isNaN(num) && num > 0) return num;
    }
  }
  return undefined;
}

export async function parseElectricityBill(
  filePath: string,
  mimeType: string,
  originalName: string,
): Promise<ExtractedElectricityBill> {
  const { text, method, note } = await extractTextFromFile(filePath, mimeType, originalName);

  let electricityProvider: string | undefined;
  let discomKeySuggestion: string | undefined;
  for (const pat of DISCOM_PATTERNS) {
    if (pat.regex.test(text)) {
      electricityProvider = pat.label;
      discomKeySuggestion = pat.key;
      break;
    }
  }

  const totalBillAmountInr = parseFirstNumber(text, [
    /(?:total\s*amount\s*payable|net\s*amount\s*payable|bill\s*amount|total\s*bill|amount\s*due|payable\s*amount)\s*[:\-₹rs.\s]*([0-9,]+(?:\.\d{1,2})?)/i,
    /(?:₹|rs\.?|inr)\s*([0-9,]{3,9}(?:\.\d{1,2})?)/i,
  ]);

  const unitsConsumedKwh = parseFirstNumber(text, [
    /(?:units?\s*consumed|total\s*consumption|billed\s*units|energy\s*consumed|consumption)\s*[:\-\s]*([0-9,]+(?:\.\d{1,2})?)\s*(?:kwh|units?)?/i,
    /([0-9,]{2,7}(?:\.\d{1,2})?)\s*(?:kwh|units)\b/i,
  ]);

  const sanctionedLoadKw = parseFirstNumber(text, [
    /(?:sanctioned\s*load|connected\s*load|contract\s*demand)\s*[:\-\s]*([0-9]+(?:\.\d{1,2})?)\s*(?:kw|kva)?/i,
  ]);

  let tariffPerKwh = parseFirstNumber(text, [
    /(?:tariff|energy\s*charge\s*rate|rate\s*per\s*unit|avg\.?\s*rate)\s*[:\-₹rs.\s]*([0-9]+(?:\.\d{1,2})?)\s*(?:\/?\s*kwh|\/?\s*unit)?/i,
  ]);

  if (!tariffPerKwh && totalBillAmountInr && unitsConsumedKwh && unitsConsumedKwh > 0) {
    const derived = Number((totalBillAmountInr / unitsConsumedKwh).toFixed(2));
    if (derived >= 2 && derived <= 25) tariffPerKwh = derived;
  }

  const consumerMatch = text.match(/(?:consumer\s*(?:no|number|id)|account\s*(?:no|id)|rr\s*no)\s*[:\-#\s]*([a-z0-9\-\/]{5,24})/i);
  const nameMatch = text.match(/(?:consumer\s*name|customer\s*name|name)\s*[:\-]\s*([a-z\s.]{3,45})/i);
  const periodMatch = text.match(/(?:billing\s*period|bill\s*period|period)\s*[:\-]\s*([a-z0-9\s\-\/]{5,35})/i);
  const categoryMatch = text.match(/(?:tariff\s*category|category|supply\s*type)\s*[:\-]\s*([a-z0-9\s\-\/]{2,25})/i);

  return {
    consumerName: nameMatch?.[1]?.trim(),
    consumerNumber: consumerMatch?.[1]?.trim(),
    electricityProvider,
    discomKeySuggestion,
    consumerCategory: categoryMatch?.[1]?.trim(),
    billingPeriod: periodMatch?.[1]?.trim(),
    unitsConsumedKwh,
    totalBillAmountInr,
    tariffPerKwh,
    sanctionedLoadKw,
    extractionMethod: method,
    confidenceNote: note,
    rawTextPreview: text.slice(0, 1500),
    verified: false,
  };
}

function classifyBoqCategory(name: string): BoqExtractedEquipment['category'] {
  const lower = name.toLowerCase();
  if (/battery|bess|storage|lfp|sodium|lithium|ups\s*bank/.test(lower)) return 'battery_storage';
  if (/solar|pv|module|panel|cigs|topcon|mono\s*perc/.test(lower)) return 'solar_pv';
  if (/inverter|mppt|pcs|string/.test(lower)) return 'inverter';
  if (/motor|chiller|hvac|compressor|pump|furnace|ac|lighting|elevator|load|feeder|machine|heater/.test(lower))
    return 'electrical_load';
  return 'bos_other';
}

export async function parseCommercialBoq(
  filePath: string,
  mimeType: string,
  originalName: string,
): Promise<ExtractedCommercialBoq> {
  const ext = path.extname(originalName).toLowerCase();

  // Excel / CSV parsing
  if (
    ['.xlsx', '.xls', '.csv'].includes(ext) ||
    mimeType.includes('spreadsheet') ||
    mimeType.includes('excel') ||
    mimeType === 'text/csv'
  ) {
    try {
      const workbook = XLSX.readFile(filePath);
      const sheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

      const items: BoqExtractedEquipment[] = [];
      let idx = 0;
      for (const row of rows.slice(0, 100)) {
        const keys = Object.keys(row);
        const findVal = (patterns: RegExp[]) => {
          const k = keys.find((key) => patterns.some((p) => p.test(key)));
          return k ? row[k] : undefined;
        };

        const rawName = String(
          findVal([/item|equipment|description|component|particular|load|name/i]) || '',
        ).trim();
        if (!rawName) continue;

        const qtyRaw = Number(String(findVal([/qty|quantity|count|units|nos/i]) || '1').replace(/[^0-9.]/g, ''));
        const kwRaw = Number(String(findVal([/kw|power|rating|capacity_kw|load/i]) || '0').replace(/[^0-9.]/g, ''));
        const kwhRaw = Number(String(findVal([/kwh|energy|storage/i]) || '0').replace(/[^0-9.]/g, ''));
        const costRaw = Number(String(findVal([/cost|price|amount|total|inr|rate/i]) || '0').replace(/[^0-9.]/g, ''));

        items.push({
          id: `boq_${++idx}`,
          itemName: rawName.slice(0, 120),
          category: classifyBoqCategory(rawName),
          powerRatingKw: Number.isFinite(kwRaw) ? kwRaw : 0,
          energyCapacityKwh: Number.isFinite(kwhRaw) && kwhRaw > 0 ? kwhRaw : undefined,
          quantity: Number.isFinite(qtyRaw) && qtyRaw > 0 ? qtyRaw : 1,
          estimatedCostInr: Number.isFinite(costRaw) && costRaw > 0 ? costRaw : undefined,
        });
      }

      const rawPreview = rows
        .slice(0, 15)
        .map((r) => JSON.stringify(r))
        .join('\n');

      return {
        items,
        detectedBatteryKwh: items
          .filter((i) => i.category === 'battery_storage')
          .reduce((s, i) => s + (i.energyCapacityKwh || 0) * i.quantity, 0) || undefined,
        detectedBatteryKw: items
          .filter((i) => i.category === 'battery_storage')
          .reduce((s, i) => s + i.powerRatingKw * i.quantity, 0) || undefined,
        extractionMethod: 'xlsx-spreadsheet',
        confidenceNote:
          items.length > 0
            ? `Extracted ${items.length} structured row(s) from spreadsheet "${sheetName}". Review and confirm all equipment ratings and costs.`
            : 'Spreadsheet parsed but no matching equipment columns were auto-detected. Add or edit BOQ items manually.',
        rawTextPreview: rawPreview.slice(0, 1500),
        verified: false,
      };
    } catch (err) {
      return {
        items: [],
        extractionMethod: 'fallback',
        confidenceNote: `Spreadsheet parsing failed (${(err as Error).message}). Please enter BOQ lines manually.`,
        rawTextPreview: '',
        verified: false,
      };
    }
  }

  // PDF / Image / Text BOQ parsing
  const { text, method, note } = await extractTextFromFile(filePath, mimeType, originalName);
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 4);

  const items: BoqExtractedEquipment[] = [];
  let idx = 0;
  for (const line of lines) {
    const kwMatch = line.match(/(\d+(?:\.\d+)?)\s*(?:kw|kva|kwp)\b/i);
    const kwhMatch = line.match(/(\d+(?:\.\d+)?)\s*kwh\b/i);
    const qtyMatch = line.match(/(?:qty|x|nos?\.?)\s*[:\-]?\s*(\d+)/i);
    const costMatch = line.match(/(?:₹|rs\.?|inr)\s*([0-9,]{3,10})/i);

    if (kwMatch || kwhMatch || /solar|inverter|battery|bess|chiller|motor|transformer|panel/i.test(line)) {
      const cleanName = line.replace(/\s+/g, ' ').slice(0, 100);
      items.push({
        id: `boq_${++idx}`,
        itemName: cleanName,
        category: classifyBoqCategory(cleanName),
        powerRatingKw: kwMatch ? Number(kwMatch[1]) : 0,
        energyCapacityKwh: kwhMatch ? Number(kwhMatch[1]) : undefined,
        quantity: qtyMatch ? Number(qtyMatch[1]) : 1,
        estimatedCostInr: costMatch ? Number(costMatch[1].replace(/,/g, '')) : undefined,
      });
    }
    if (items.length >= 40) break;
  }

  const detectedMonthlyKwh = parseFirstNumber(text, [
    /(?:monthly\s*consumption|energy\s*consumption|units\s*consumed)\s*[:\-]?\s*([0-9,]+)\s*kwh/i,
  ]);
  const detectedPeakDemandKva = parseFirstNumber(text, [
    /(?:peak\s*demand|maximum\s*demand|sanctioned\s*demand)\s*[:\-]?\s*([0-9,]+(?:\.\d+)?)\s*(?:kva|kw)/i,
  ]);

  return {
    items,
    detectedMonthlyKwh,
    detectedPeakDemandKva,
    detectedBatteryKwh: items
      .filter((i) => i.category === 'battery_storage')
      .reduce((s, i) => s + (i.energyCapacityKwh || 0) * i.quantity, 0) || undefined,
    detectedBatteryKw: items
      .filter((i) => i.category === 'battery_storage')
      .reduce((s, i) => s + i.powerRatingKw * i.quantity, 0) || undefined,
    extractionMethod: method,
    confidenceNote:
      items.length > 0
        ? `${note} Detected ${items.length} potential BOQ line item(s). Validate and complete missing fields.`
        : `${note} No structured BOQ line items were auto-matched; please add equipment rows manually.`,
    rawTextPreview: text.slice(0, 1500),
    verified: false,
  };
}
