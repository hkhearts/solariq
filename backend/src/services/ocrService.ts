import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import * as XLSX from 'xlsx';
import type { BoqExtractedEquipment } from '../../../shared/solarEngine.js';

const require = createRequire(import.meta.url);

export type OcrStatus = 'success' | 'low_confidence' | 'manual_required' | 'failed';
export type FieldConfidenceStatus = 'extracted' | 'derived' | 'missing';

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
  ocrStatus: OcrStatus;
  confidenceScore: number;
  preprocessed: boolean;
  needsManualVerification: boolean;
  missingFields: string[];
  fieldConfidences: Record<string, FieldConfidenceStatus>;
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
  ocrStatus: OcrStatus;
  confidenceScore: number;
  preprocessed: boolean;
  needsManualVerification: boolean;
  confidenceNote: string;
  rawTextPreview: string;
  verified: false;
}

export interface ExtractedEngineeringEquipment {
  equipmentName?: string;
  equipmentType?:
    | 'solar_panel'
    | 'inverter'
    | 'battery'
    | 'transformer'
    | 'electrical_equipment'
    | 'solar_installation';
  manufacturer?: string;
  modelNumber?: string;
  serialNumber?: string;
  installationDate?: string;
  commissioningDate?: string;
  warrantyExpiryDate?: string;
  warrantyYears?: number;
  ratedCapacityKw?: number;
  energyCapacityKwh?: number;
  inspectionDate?: string;
  maintenanceNotes?: string;
  technicalSpecs: Record<string, string>;
  extractionMethod: 'pdf-text' | 'tesseract-ocr' | 'plain-text' | 'fallback';
  ocrStatus: OcrStatus;
  confidenceScore: number;
  preprocessed: boolean;
  needsManualVerification: boolean;
  missingFields: string[];
  fieldConfidences: Record<string, FieldConfidenceStatus>;
  confidenceNote: string;
  rawTextPreview: string;
  verified: false;
}

const DISCOM_PATTERNS: { key: string; label: string; regex: RegExp }[] = [
  { key: 'karnataka-bescom', label: 'BESCOM / Karnataka', regex: /\b(bescom|eescom|8escom|hescom|mescom|gescom|cesc\s*mysore|bangalore\s*electricity)\b/i },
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

const KNOWN_MANUFACTURERS = [
  'Waaree',
  'Vikram Solar',
  'Adani Solar',
  'Tata Power Solar',
  'Premier Energies',
  'RenewSys',
  'Loom Solar',
  'Goldi Solar',
  'Emmvee',
  'Saatvik',
  'LONGi',
  'JinkoSolar',
  'Trina Solar',
  'Canadian Solar',
  'JA Solar',
  'Sungrow',
  'Growatt',
  'SMA',
  'Fronius',
  'Huawei',
  'Havells',
  'GoodWe',
  'Delta',
  'Solis',
  'ABB',
  'Schneider Electric',
  'Luminous',
  'Exide',
  'Amara Raja',
  'Okaya',
  'BYD',
  'CATL',
  'Kirloskar',
  'CG Power',
  'Siemens',
];

export function validateImageMagicBytes(buf: Buffer, ext: string): boolean {
  if (buf.length < 8) return false;
  if (ext === '.png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (ext === '.webp') {
    return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
  }
  if (ext === '.bmp') {
    return buf[0] === 0x42 && buf[1] === 0x4d;
  }
  if (ext === '.tif' || ext === '.tiff') {
    return (
      (buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
      (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)
    );
  }
  return true;
}

/**
 * Normalizes contrast, grayscale, and resolution before passing an image to Tesseract.
 * Falls back to raw buffer if the input encoding is unsupported by Jimp (e.g. lossless WebP).
 */
async function preprocessImageForOcr(
  filePath: string,
): Promise<{ buffer: Buffer; preprocessed: boolean }> {
  const rawBuffer = fs.readFileSync(filePath);
  try {
    const { Jimp } = require('jimp') as { Jimp: { read: (data: Buffer) => Promise<any> } };
    const image = await Jimp.read(rawBuffer);
    const width = Number(image?.width || image?.bitmap?.width || 0);
    if (width > 0 && width < 1800) {
      const factor = Math.min(2.4, Math.max(1.5, 1800 / width));
      image.scale(factor);
    } else if (width > 3400) {
      image.scale(2600 / width);
    }
    image.greyscale().contrast(0.35).normalize();
    const out = (await image.getBuffer('image/png')) as Buffer;
    return { buffer: out, preprocessed: true };
  } catch {
    return { buffer: rawBuffer, preprocessed: false };
  }
}

function resolveTesseractPaths(): {
  workerPath: string | undefined;
  langDir: string | undefined;
  workerCodePath: string | undefined;
} {
  const engData = require('@tesseract.js-data/eng') as { langPath: string };
  const candidateLangDirs = [
    engData.langPath,
    path.join(process.cwd(), 'node_modules', '@tesseract.js-data', 'eng', '4.0.0'),
    path.join(process.cwd(), 'backend', 'node_modules', '@tesseract.js-data', 'eng', '4.0.0'),
  ];
  const langDir = candidateLangDirs.find((d) => fs.existsSync(path.join(d, 'eng.traineddata.gz')));

  // Build an isolated /tmp worker + core directory ONLY if bundled core `.js` and `.wasm` are split
  const corePkgDir = path.dirname(require.resolve('tesseract.js-core/package.json'));
  const hasCoLocatedWasm = fs.existsSync(path.join(corePkgDir, 'tesseract-core-simd-lstm.wasm'));
  const origWorkerScript = require.resolve('tesseract.js/src/worker-script/node/index.js');

  if (hasCoLocatedWasm) {
    return { workerPath: origWorkerScript, langDir, workerCodePath: undefined };
  }

  // Fallback for serverless bundles where `.wasm` landed in root `node_modules/tesseract.js-core`
  const runtimeRoot = path.join(os.tmpdir(), 'solariq-tess-worker');
  const rtNm = path.join(runtimeRoot, 'node_modules');
  const rtCore = path.join(rtNm, 'tesseract.js-core');
  const rtTess = path.join(rtNm, 'tesseract.js');
  const candidateCoreDirs = [
    corePkgDir,
    path.join(process.cwd(), 'node_modules', 'tesseract.js-core'),
    path.join(process.cwd(), 'backend', 'node_modules', 'tesseract.js-core'),
  ];
  const origTessRoot = path.resolve(path.dirname(require.resolve('tesseract.js/package.json')));

  if (!fs.existsSync(path.join(rtCore, 'tesseract-core-simd-lstm.wasm'))) {
    fs.mkdirSync(rtCore, { recursive: true });
    for (const dir of new Set(candidateCoreDirs)) {
      if (!fs.existsSync(dir)) continue;
      for (const entry of fs.readdirSync(dir)) {
        if (entry.endsWith('.js') || entry.endsWith('.wasm') || entry.endsWith('.json')) {
          const dst = path.join(rtCore, entry);
          if (!fs.existsSync(dst)) fs.copyFileSync(path.join(dir, entry), dst);
        }
      }
    }
  }
  if (!fs.existsSync(path.join(rtTess, 'src', 'worker-script', 'node', 'index.js'))) {
    if (fs.existsSync(path.join(origTessRoot, 'src'))) {
      fs.cpSync(path.join(origTessRoot, 'src'), path.join(rtTess, 'src'), { recursive: true, force: true });
    }
  }

  const copiedWorker = path.join(rtTess, 'src', 'worker-script', 'node', 'index.js');
  return {
    workerPath: fs.existsSync(copiedWorker) ? copiedWorker : origWorkerScript,
    langDir,
    workerCodePath: rtNm,
  };
}

async function runTesseractWithTimeout(
  imageBuffer: Buffer,
  timeoutMs = 25000,
): Promise<{ text: string; confidence: number }> {
  const { workerPath, langDir } = resolveTesseractPaths();
  const runningUnderTsx = process.execArgv.some((arg) => arg.includes('tsx'));

  if (runningUnderTsx) {
    const tmpImg = path.join(
      os.tmpdir(),
      `solariq_ocr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.png`,
    );
    fs.writeFileSync(tmpImg, imageBuffer);
    try {
      const script = `
        const Tesseract = require('tesseract.js');
        const os = require('os');
        (async () => {
          const langDir = process.argv[2] || '';
          const w = await Tesseract.createWorker('eng', 1, langDir ? {
            langPath: langDir,
            cachePath: langDir,
            cacheMethod: 'readOnly',
            gzip: true,
          } : { cachePath: os.tmpdir() });
          try {
            const ret = await w.recognize(process.argv[1]);
            process.stdout.write(JSON.stringify({
              text: ret.data?.text || '',
              confidence: Math.round(Number(ret.data?.confidence || 0))
            }));
          } finally {
            await w.terminate();
          }
        })().catch(e => { process.stderr.write(String(e?.message || e)); process.exit(1); });
      `;
      const stdout = await new Promise<string>((resolve, reject) => {
        execFile(
          process.execPath,
          ['-e', script, tmpImg, langDir || ''],
          {
            cwd: path.resolve(path.dirname(require.resolve('tesseract.js/package.json')), '..'),
            timeout: timeoutMs,
            maxBuffer: 2 * 1024 * 1024,
          },
          (err, out, stderr) => {
            if (err) {
              reject(new Error(stderr?.trim() || err.message));
              return;
            }
            resolve(out);
          },
        );
      });
      return JSON.parse(stdout) as { text: string; confidence: number };
    } finally {
      try { fs.unlinkSync(tmpImg); } catch { /* ignore */ }
    }
  }

  const Tesseract = require('tesseract.js') as typeof import('tesseract.js');
  let worker: import('tesseract.js').Worker | null = null;
  let timer: NodeJS.Timeout | undefined;

  const execPromise = (async () => {
    worker = await Tesseract.createWorker('eng', 1, {
      ...(langDir
        ? {
            langPath: langDir,
            cachePath: langDir,
            cacheMethod: 'readOnly',
            gzip: true,
          }
        : { cachePath: os.tmpdir() }),
      ...(workerPath && fs.existsSync(workerPath) ? { workerPath } : {}),
      errorHandler: () => {
        // captured cleanly via promise rejection
      },
      logger: () => {
        // quiet in logs
      },
    });
    const result = await worker.recognize(imageBuffer);
    return {
      text: result.data?.text || '',
      confidence: Math.round(Number(result.data?.confidence || 0)),
    };
  })();

  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`OCR processing exceeded ${Math.round(timeoutMs / 1000)}s limit`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([execPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
    if (worker) {
      try {
        await (worker as import('tesseract.js').Worker).terminate();
      } catch {
        // ignore termination cleanup error
      }
    }
  }
}

async function extractTextFromFile(
  filePath: string,
  mimeType: string,
  originalName: string,
): Promise<{
  text: string;
  method: 'pdf-text' | 'tesseract-ocr' | 'plain-text' | 'fallback';
  confidenceScore: number;
  preprocessed: boolean;
  note: string;
}> {
  const ext = path.extname(originalName).toLowerCase();

  if (mimeType.startsWith('text/') || ext === '.txt' || ext === '.csv') {
    const text = fs.readFileSync(filePath, 'utf8');
    return {
      text,
      method: 'plain-text',
      confidenceScore: text.trim().length > 15 ? 95 : 40,
      preprocessed: false,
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
          confidenceScore: 88,
          preprocessed: false,
          note: 'Text extracted from PDF document. Scanned-only PDFs may yield sparse text; confirm all values.',
        };
      }
      return {
        text: parsed.text || '',
        method: 'fallback',
        confidenceScore: 0,
        preprocessed: false,
        note: 'PDF contained little or no embedded text (possibly a scanned image PDF). Enter or correct values manually.',
      };
    } catch (err) {
      return {
        text: '',
        method: 'fallback',
        confidenceScore: 0,
        preprocessed: false,
        note: `PDF parsing encountered an error (${(err as Error).message}). Enter values manually.`,
      };
    }
  }

  if (
    mimeType.startsWith('image/') ||
    ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff'].includes(ext)
  ) {
    try {
      const { buffer, preprocessed } = await preprocessImageForOcr(filePath);
      const { text, confidence } = await runTesseractWithTimeout(buffer, 25000);
      const trimmed = text.trim();
      return {
        text,
        method: trimmed.length > 0 ? 'tesseract-ocr' : 'fallback',
        confidenceScore: trimmed.length > 0 ? confidence : 0,
        preprocessed,
        note:
          trimmed.length > 15
            ? `OCR completed (${preprocessed ? 'preprocessed + ' : ''}Tesseract confidence ~${confidence}%). Review and confirm all extracted values.`
            : 'OCR produced minimal readable text from the image. Please verify and complete fields manually.',
      };
    } catch (err) {
      return {
        text: '',
        method: 'fallback',
        confidenceScore: 0,
        preprocessed: false,
        note: `Image OCR fallback (${(err as Error).message}). Original image preserved; please enter fields manually.`,
      };
    }
  }

  return {
    text: '',
    method: 'fallback',
    confidenceScore: 0,
    preprocessed: false,
    note: 'Unsupported file content for automatic extraction. Please enter values manually.',
  };
}

function normalizeBillText(rawText: string): string {
  return rawText
    .replace(/\bEESCOM\b/gi, 'BESCOM')
    .replace(/\b8ESCOM\b/gi, 'BESCOM')
    .replace(/\bSanctioned\s*Lead\b/gi, 'Sanctioned Load')
    .replace(/\bUnis\s*Consumed\b/gi, 'Units Consumed')
    .replace(/\bTot(?:al)?\s*Amount\s*Payable\b/gi, 'Total Amount Payable')
    .replace(/\bTanff\b/gi, 'Tariff')
    .replace(/\b([0-9]+)\s*KY\b/gi, '$1 kW');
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

export function normalizeDateString(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/(\d)(st|nd|rd|th)\b/gi, '$1');
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;

  const dmy = cleaned.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    const dNum = Number(dd);
    const mNum = Number(mm);
    if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
      return `${yyyy}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
    }
  }

  const parsed = new Date(cleaned);
  if (!Number.isNaN(parsed.getTime()) && parsed.getFullYear() >= 1995 && parsed.getFullYear() <= 2060) {
    return parsed.toISOString().slice(0, 10);
  }
  return undefined;
}

export async function parseElectricityBill(
  filePath: string,
  mimeType: string,
  originalName: string,
): Promise<ExtractedElectricityBill> {
  const { text: rawText, method, confidenceScore, preprocessed, note } = await extractTextFromFile(
    filePath,
    mimeType,
    originalName,
  );
  const text = normalizeBillText(rawText);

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
    /(?:₹|rs\.?|inr|fs\.?)\s*([0-9,]{3,9}(?:\.\d{1,2})?)/i,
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

  let tariffStatus: FieldConfidenceStatus = tariffPerKwh ? 'extracted' : 'missing';
  if (!tariffPerKwh && totalBillAmountInr && unitsConsumedKwh && unitsConsumedKwh > 0) {
    const derived = Number((totalBillAmountInr / unitsConsumedKwh).toFixed(2));
    if (derived >= 2 && derived <= 25) {
      tariffPerKwh = derived;
      tariffStatus = 'derived';
    }
  }

  const consumerMatch = text.match(/(?:consumer\s*(?:no|number|id)|account\s*(?:no|id)|rr\s*no)\s*[:.\-# \t]*([a-z0-9\-\/]{5,24})/i);
  const nameMatch = text.match(/(?:consumer\s*name|customer\s*name|name)\s*[:\-][ \t]*([^\n]{3,45})/i);
  const periodMatch = text.match(/(?:billing\s*per[a-z]{1,4}|bill\s*period|period)\s*[:\-][ \t]*([^\n]{3,35})/i);
  const categoryMatch = text.match(/(?:tar[a-z]{1,3}f\s*category|category|supply\s*type)\s*[:.\-][ \t]*([^\n]{2,35})/i);

  const consumerName = nameMatch?.[1]?.trim();
  const consumerNumber = consumerMatch?.[1]?.trim();
  const billingPeriod = periodMatch?.[1]?.trim();
  const consumerCategory = categoryMatch?.[1]?.trim();

  const fieldConfidences: Record<string, FieldConfidenceStatus> = {
    electricityProvider: electricityProvider ? 'extracted' : 'missing',
    consumerName: consumerName ? 'extracted' : 'missing',
    consumerNumber: consumerNumber ? 'extracted' : 'missing',
    totalBillAmountInr: totalBillAmountInr ? 'extracted' : 'missing',
    unitsConsumedKwh: unitsConsumedKwh ? 'extracted' : 'missing',
    sanctionedLoadKw: sanctionedLoadKw ? 'extracted' : 'missing',
    tariffPerKwh: tariffStatus,
  };

  const missingFields = Object.entries(fieldConfidences)
    .filter(([, status]) => status === 'missing')
    .map(([key]) => key);

  const ocrStatus: OcrStatus =
    method === 'fallback' || (!totalBillAmountInr && !unitsConsumedKwh && rawText.trim().length < 15)
      ? 'manual_required'
      : confidenceScore >= 75 && missingFields.length <= 2
        ? 'success'
        : 'low_confidence';

  return {
    consumerName,
    consumerNumber,
    electricityProvider,
    discomKeySuggestion,
    consumerCategory,
    billingPeriod,
    unitsConsumedKwh,
    totalBillAmountInr,
    tariffPerKwh,
    sanctionedLoadKw,
    extractionMethod: method,
    ocrStatus,
    confidenceScore,
    preprocessed,
    needsManualVerification: true, // Always require explicit confirmation or flag low confidence
    missingFields,
    fieldConfidences,
    confidenceNote: note,
    rawTextPreview: rawText.slice(0, 1800),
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
        ocrStatus: items.length > 0 ? 'success' : 'manual_required',
        confidenceScore: items.length > 0 ? 94 : 30,
        preprocessed: false,
        needsManualVerification: items.length === 0,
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
        ocrStatus: 'failed',
        confidenceScore: 0,
        preprocessed: false,
        needsManualVerification: true,
        confidenceNote: `Spreadsheet parsing failed (${(err as Error).message}). Please enter BOQ lines manually.`,
        rawTextPreview: '',
        verified: false,
      };
    }
  }

  const { text, method, confidenceScore, preprocessed, note } = await extractTextFromFile(
    filePath,
    mimeType,
    originalName,
  );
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
    ocrStatus:
      method === 'fallback' ? 'manual_required' : items.length > 0 && confidenceScore >= 70 ? 'success' : 'low_confidence',
    confidenceScore,
    preprocessed,
    needsManualVerification: true,
    confidenceNote:
      items.length > 0
        ? `${note} Detected ${items.length} potential BOQ line item(s). Validate and complete missing fields.`
        : `${note} No structured BOQ line items were auto-matched; please add equipment rows manually.`,
    rawTextPreview: text.slice(0, 1500),
    verified: false,
  };
}

function inferEquipmentType(text: string): ExtractedEngineeringEquipment['equipmentType'] {
  const lower = text.toLowerCase();
  if (/\b(inverter|mppt|string\s*inverter|hybrid\s*inverter|microinverter|pcs)\b/.test(lower)) return 'inverter';
  if (/\b(battery|bess|lfp|sodium[\s-]ion|lithium|ah\b|storage\s*pack)\b/.test(lower)) return 'battery';
  if (/\b(transformer|oltc|step[\s-]up|oil[\s-]cooled|kva\s*transformer)\b/.test(lower)) return 'transformer';
  if (/\b(module|pv\s*panel|solar\s*panel|topcon|perc|cigs|solar\s*mat|wp|pmax|voc|isc)\b/.test(lower)) return 'solar_panel';
  if (/\b(switchgear|breaker|mccb|acb|scada|combiner|acdb|dcdb|meter|spd)\b/.test(lower)) return 'electrical_equipment';
  return undefined;
}

/**
 * Extracts structured solar engineering & equipment nameplate / commissioning / warranty data
 * without fabricating missing values. Any unparsed fields stay undefined and flagged for review.
 */
export async function parseEngineeringDocument(
  filePath: string,
  mimeType: string,
  originalName: string,
): Promise<ExtractedEngineeringEquipment> {
  const { text: rawText, method, confidenceScore, preprocessed, note } = await extractTextFromFile(
    filePath,
    mimeType,
    originalName,
  );
  const text = rawText.replace(/\r/g, '');

  const equipmentNameMatch = text.match(
    /(?:equipment\s*name|asset\s*name|product\s*name|item\s*description|equipment)\s*[:\-]\s*([^\n]{3,90})/i,
  );
  const manufacturerMatch = text.match(
    /(?:manufacturer|make|oem|brand)\s*[:\-]\s*([^\n]{2,60})/i,
  );
  let manufacturer = manufacturerMatch?.[1]?.trim();
  if (!manufacturer) {
    manufacturer = KNOWN_MANUFACTURERS.find((m) => new RegExp(`\\b${m.replace(/\s+/g, '\\s+')}\\b`, 'i').test(text));
  }

  const modelMatch = text.match(
    /(?:model\s*(?:number|no\.?|name|id)?|part\s*no\.?|type\s*designation)\s*[:.\-#]+[ \t]*([a-z0-9][a-z0-9\-\/_.]{2,40})/i,
  );
  const serialMatch = text.match(
    /(?:serial\s*(?:number|no\.?|id)?|s\/n|sl\.?\s*no\.?)\s*[:.\-#]+[ \t]*([a-z0-9][a-z0-9\-_]{3,40})/i,
  );

  const installRaw = text.match(
    /(?:installation\s*date|installed\s*on|date\s*of\s*installation)\s*[:\-][ \t]*([^\n]{6,25})/i,
  )?.[1];
  const commRaw = text.match(
    /(?:commissioning\s*date|commissioned\s*on|cod)\s*[:\-][ \t]*([^\n]{6,25})/i,
  )?.[1];
  const warrantyExpRaw = text.match(
    /(?:warranty\s*(?:expiry|valid\s*upto|valid\s*until|expires?|end\s*date))\s*[:\-][ \t]*([^\n]{6,25})/i,
  )?.[1];
  const inspectionRaw = text.match(
    /(?:inspection\s*date|inspected\s*on|last\s*inspection|audit\s*date)\s*[:\-][ \t]*([^\n]{6,25})/i,
  )?.[1];

  const installationDate = normalizeDateString(installRaw);
  const commissioningDate = normalizeDateString(commRaw);
  let warrantyExpiryDate = normalizeDateString(warrantyExpRaw);

  const warrantyYears = parseFirstNumber(text, [
    /(?:warranty|product\s*warranty|performance\s*warranty)\s*[:\-]?\s*(\d{1,2})\s*(?:years?|yrs?)\b/i,
  ]);
  if (!warrantyExpiryDate && warrantyYears && (commissioningDate || installationDate)) {
    const base = new Date(commissioningDate || installationDate || '');
    if (!Number.isNaN(base.getTime())) {
      base.setFullYear(base.getFullYear() + Math.round(warrantyYears));
      warrantyExpiryDate = base.toISOString().slice(0, 10);
    }
  }

  let ratedCapacityKw = parseFirstNumber(text, [
    /(?:rated\s*capacity|rated\s*power|nominal\s*power|output\s*power|capacity)\s*[:\-]?\s*([0-9]+(?:\.\d+)?)\s*(?:kw|kwp|kva)\b/i,
    /\b([0-9]+(?:\.\d+)?)\s*(?:kw|kwp)\b/i,
  ]);
  const wp = parseFirstNumber(text, [/(?:pmax|rated\s*power|wattage)\s*[:\-]?\s*([0-9]{2,4})\s*wp?\b/i]);
  if (!ratedCapacityKw && wp && wp >= 100 && wp <= 1500) {
    ratedCapacityKw = Number((wp / 1000).toFixed(3));
  }

  const energyCapacityKwh = parseFirstNumber(text, [
    /(?:energy\s*capacity|battery\s*capacity|storage\s*capacity|nominal\s*energy)\s*[:\-]?\s*([0-9]+(?:\.\d+)?)\s*kwh\b/i,
    /\b([0-9]+(?:\.\d+)?)\s*kwh\b/i,
  ]);

  const maintMatch = text.match(/(?:maintenance\s*(?:notes?|details?|remarks?)|service\s*remarks?)\s*[:\-]\s*([^\n]{4,180})/i);

  const technicalSpecs: Record<string, string> = {};
  const vocMatch = text.match(/\bvoc\s*[:=\-]?\s*([0-9]+(?:\.\d+)?\s*v)/i);
  const iscMatch = text.match(/\bisc\s*[:=\-]?\s*([0-9]+(?:\.\d+)?\s*a)/i);
  const vmpMatch = text.match(/\bvmp\s*[:=\-]?\s*([0-9]+(?:\.\d+)?\s*v)/i);
  const effMatch = text.match(/\befficiency\s*[:=\-]?\s*([0-9]+(?:\.\d+)?\s*%)/i);
  const ipMatch = text.match(/\b(ip\s*[456][0-9])\b/i);
  if (vocMatch?.[1]) technicalSpecs.Voc = vocMatch[1].trim();
  if (iscMatch?.[1]) technicalSpecs.Isc = iscMatch[1].trim();
  if (vmpMatch?.[1]) technicalSpecs.Vmp = vmpMatch[1].trim();
  if (effMatch?.[1]) technicalSpecs.Efficiency = effMatch[1].trim();
  if (ipMatch?.[1]) technicalSpecs.Protection = ipMatch[1].toUpperCase().replace(/\s+/, '');

  const equipmentType = inferEquipmentType(text);
  const equipmentName = equipmentNameMatch?.[1]?.trim();
  const modelNumber = modelMatch?.[1]?.trim();
  const serialNumber = serialMatch?.[1]?.trim();
  const inspectionDate = normalizeDateString(inspectionRaw);
  const maintenanceNotes = maintMatch?.[1]?.trim();

  const fieldConfidences: Record<string, FieldConfidenceStatus> = {
    equipmentName: equipmentName ? 'extracted' : 'missing',
    equipmentType: equipmentType ? 'extracted' : 'missing',
    manufacturer: manufacturer ? 'extracted' : 'missing',
    modelNumber: modelNumber ? 'extracted' : 'missing',
    serialNumber: serialNumber ? 'extracted' : 'missing',
    ratedCapacityKw: ratedCapacityKw ? 'extracted' : 'missing',
    installationDate: installationDate ? 'extracted' : 'missing',
    commissioningDate: commissioningDate ? 'extracted' : 'missing',
    warrantyExpiryDate: warrantyExpiryDate ? (warrantyExpRaw ? 'extracted' : 'derived') : 'missing',
  };

  const missingFields = Object.entries(fieldConfidences)
    .filter(([, s]) => s === 'missing')
    .map(([k]) => k);

  const ocrStatus: OcrStatus =
    method === 'fallback' || rawText.trim().length < 15
      ? 'manual_required'
      : confidenceScore >= 75 && missingFields.length <= 4
        ? 'success'
        : 'low_confidence';

  return {
    equipmentName,
    equipmentType,
    manufacturer,
    modelNumber,
    serialNumber,
    installationDate,
    commissioningDate,
    warrantyExpiryDate,
    warrantyYears,
    ratedCapacityKw,
    energyCapacityKwh,
    inspectionDate,
    maintenanceNotes,
    technicalSpecs,
    extractionMethod: method,
    ocrStatus,
    confidenceScore,
    preprocessed,
    needsManualVerification: true,
    missingFields,
    fieldConfidences,
    confidenceNote: note,
    rawTextPreview: rawText.slice(0, 1800),
    verified: false,
  };
}
