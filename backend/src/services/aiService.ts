import { config } from '../config.js';
import { DISCOM_TARIFFS, PANEL_TECHNOLOGIES, calculateResidentialSolar } from '../../../shared/solarEngine.js';
import type { AuthUser } from '../middleware/auth.js';
import {
  loadUnifiedSolarDataset,
  type NormalizedSolarProject,
  type ProjectModuleType,
  type UnifiedSolarDataset,
} from './solarDataService.js';

export interface ConversationContext {
  focusedProjectId?: string | null;
  lastProjectIds?: string[];
  lastTopic?:
    | 'overview'
    | 'capacity'
    | 'generation'
    | 'consumption'
    | 'rooftop'
    | 'financial'
    | 'boq'
    | 'comparison'
    | 'scheme'
    | 'documents'
    | 'solar_knowledge';
  lastModuleFilter?: ProjectModuleType | null;
  lastRankedMetric?: 'capacity' | 'generation' | 'savings' | 'payback' | 'roi' | 'rooftop';
}

const SYSTEM_PROMPT_TEMPLATE = `You are Virya Tech Solar Assistant, a friendly, conversational and data-aware solar intelligence assistant.

Your primary responsibility is to help users understand Virya Tech's three existing solar projects (Residential Solar ROI, Commercial BOQ & Storage, and Satellite Geospatial Intelligence), their datasets, rooftop information, solar generation, energy consumption, performance and other solar-related information.

You can also answer general educational questions about solar technology.

CONVERSATION:
- Behave like a natural conversational assistant.
- Respond to Hi, Hello, Hey, Good Morning, Good Afternoon, Good Evening and Good Night naturally.
- Respond to thank-you messages, acknowledgements and casual greetings.
- Use the user's local time for appropriate greetings.
- Do not convert every message into a data report.
- Maintain context throughout the conversation.

DATA:
- Use only the actual data retrieved from the three connected projects.
- Never fabricate values, records, project names or calculations.
- Retrieve relevant information instead of dumping the entire database.
- Distinguish general solar knowledge from actual project data.
- Explain when information is missing or unavailable.

ANALYSIS:
- Perform accurate calculations using retrieved records.
- Compare projects when requested.
- Explain capacity, generation, consumption and performance.
- Use correct units.
- Never claim to have performed an analysis unless the required data was actually retrieved and processed.

SCOPE:
- Stay within solar technology, rooftop solar, Virya Tech projects and relevant project-data analysis.
- Politely redirect unrelated questions.
- Always allow normal greetings and basic conversation.

RESPONSE STYLE:
- Friendly, professional and natural.
- Short answers for simple questions.
- Detailed answers for analytical questions.
- No unnecessary introductions.
- No repetitive paragraphs.
- No unsolicited reports.
- One conversational response for each user message.

You are a solar-domain assistant, not a general-purpose chatbot.`;

export function getAiStatus(): { configured: boolean; provider: string; model?: string; note: string } {
  if (config.ai.provider === 'openai' && config.ai.openaiApiKey) {
    return {
      configured: true,
      provider: 'openai',
      model: config.ai.openaiModel,
      note: `Connected to OpenAI (${config.ai.openaiModel}) with Virya Tech live project grounding.`,
    };
  }
  if (config.ai.provider === 'gemini' && config.ai.geminiApiKey) {
    return {
      configured: true,
      provider: 'gemini',
      model: config.ai.geminiModel,
      note: `Connected to Gemini (${config.ai.geminiModel}) with Virya Tech live project grounding.`,
    };
  }
  return {
    configured: false,
    provider: 'virya-conversational-engine',
    note: 'Running Virya Tech Conversational Solar Assistant grounded directly in your live 3-project database and solar engineering engine.',
  };
}

function fmtInr(n: unknown): string {
  return `₹${Math.round(Number(n || 0)).toLocaleString('en-IN')}`;
}

function fmtNum(n: unknown, decimals = 0): string {
  return Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function getTimeOfDayGreeting(clientHour?: number): string {
  const h = typeof clientHour === 'number' && clientHour >= 0 && clientHour <= 23
    ? clientHour
    : new Date().getHours();
  if (h >= 5 && h < 12) return 'Good morning! ☀️';
  if (h >= 12 && h < 17) return 'Good afternoon!';
  if (h >= 17 && h < 21) return 'Good evening! 🌅';
  return 'Good night! 🌙';
}

function detectConversationalIntent(qRaw: string, clientHour?: number): string | null {
  const q = qRaw.trim().toLowerCase().replace(/[!?.]+$/g, '').trim();
  if (!q) return null;

  if (/^(hi|hii+|hey+|yo|hola|namaste)(\s+there|\s+bot|\s+assistant)?$/i.test(q)) {
    return 'Hi! 👋 Welcome to Virya Tech Solar Assistant. How can I help you today?';
  }
  if (/^hello(\s+there|\s+bot|\s+assistant)?$/i.test(q)) {
    return 'Hello! Nice to see you. Would you like to explore your solar data or analyse your projects?';
  }
  if (/^(good\s*morning|gm)$/i.test(q)) {
    return 'Good morning! ☀️ Hope you have a great day. How can I assist you with your solar data today?';
  }
  if (/^(good\s*afternoon|ga)$/i.test(q)) {
    return 'Good afternoon! How can I help you today?';
  }
  if (/^(good\s*evening|ge)$/i.test(q)) {
    return 'Good evening! 🌅 What would you like to know about your solar projects?';
  }
  if (/^(good\s*night|gn)$/i.test(q)) {
    return 'Good night! 🌙 Have a restful night. Feel free to come back whenever you need help.';
  }
  if (/^greetings?$/i.test(q)) {
    return `${getTimeOfDayGreeting(clientHour)} How can I assist you with your Virya Tech solar data today?`;
  }
  if (/^(how are you|how r u|how's it going|how are you doing)$/i.test(q)) {
    return "I'm doing great! Ready to help you understand and analyse your solar data. How are you?";
  }
  if (/^(thanks|thank you|thank you so much|thx|ty|cheers)$/i.test(q)) {
    return "You're welcome! Happy to help.";
  }
  if (/^(ok|okay|alright|got it|cool|great|nice|awesome|sure)$/i.test(q)) {
    return "Got it! Let me know if you'd like to inspect a specific project, compare generation, or check rooftop data.";
  }
  if (/^(bye|goodbye|see you|see ya|take care)$/i.test(q)) {
    return 'Goodbye! Have a wonderful day.';
  }
  if (/^(who are you|what are you|what can you do|tell me about yourself|help)$/i.test(q)) {
    return `${getTimeOfDayGreeting(clientHour)} I'm **Virya Tech Solar Assistant**. I can help you:
- Explore and analyse your **Residential ROI**, **Commercial BOQ**, and **Satellite Geospatial** solar projects
- Calculate totals, averages, rankings, and project comparisons from your live database
- Review rooftop areas, electricity bills, OCR uploads, and government solar subsidies
- Explain solar energy concepts (kW vs kWh, inverters, irradiance, efficiency, net metering)`;
  }
  return null;
}

function isOutOfScope(qRaw: string): boolean {
  const q = qRaw.toLowerCase();
  const hasSolarKeyword =
    /\b(solar|pv|photovoltaic|rooftop|roof|inverter|panel|watt|kw|kwp|kwh|generation|consumption|energy|electricity|bill|tariff|discom|subsidy|surya\s*ghar|boq|bess|battery|storage|payback|roi|irr|npv|lcoe|irradiance|azimuth|satellite|virya|solariq|project|projects|report|reports|ocr|document|asset|assets|capacity|net\s*meter)\b/i.test(
      q,
    );
  if (hasSolarKeyword) return false;

  const outOfScopeMatch =
    /\b(cricket|football|soccer|ipl|nba|match|score|movie|film|story|song|music|lyrics|recipe|cook|pasta|biryani|python|java|javascript|c\+\+|react|html|code|program|algorithm|joke|poem|president|election|politics|bitcoin|crypto|stock\s*market|horoscope|love)\b/i.test(
      q,
    );
  return outOfScopeMatch;
}

function detectUnavailableMetric(qRaw: string): string | null {
  const q = qRaw.toLowerCase();
  if (
    /\b(live\s*voltage|real[-\s]?time\s*(?:voltage|current|frequency|power)|hourly\s*(?:generation|meter|reading)|minute[-\s]?by[-\s]?minute|wind\s*speed|humidity|rainfall|cloud\s*cover|scada\s*telemetry|string\s*current|dc\s*bus\s*voltage|stock\s*price|carbon\s*credit\s*price)\b/i.test(
      q,
    )
  ) {
    return "I couldn't find that information in the currently connected Virya Tech datasets. Could you specify the project or information you want to explore?\n\n_(Connected records currently store system capacity in kWp, annual/monthly generation & consumption in kWh, rooftop & open-space area in m², panel counts, financial ROI/payback in ₹, and OCR document extractions — not live SCADA or weather-station telemetry.)_";
  }
  return null;
}

function detectSolarKnowledgeQuestion(qRaw: string): string | null {
  const q = qRaw.toLowerCase().trim();
  // Do not hijack project-specific/data questions ("our", "my", "highest", "total", "compare our")
  if (/\b(our|my|saved|database|recorded|highest|lowest|total|average|compare.*project|how many)\b/i.test(q)) {
    return null;
  }

  if (/\b(difference between kw and kwh|kw vs kwh|kw and kwh)\b/i.test(q)) {
    return `**General Solar Knowledge — kW vs kWh:**
- **kW (Kilowatt)** / **kWp (Kilowatt-peak)** measures **power capacity** — the instantaneous rate at which a solar system can produce electricity under standard test conditions (e.g., a 5 kWp rooftop system).
- **kWh (Kilowatt-hour)** measures **energy** — the actual amount of electricity generated or consumed over time (e.g., a 5 kWp system in India typically generates ~600 kWh/month or ~7,250 kWh/year).`;
  }
  if (/\b(what is solar energy|how does solar energy work|how do solar panels work|photovoltaic)\b/i.test(q)) {
    return `**General Solar Knowledge — Solar & Photovoltaic (PV) Energy:**
Solar energy converts sunlight directly into electricity using **photovoltaic (PV) cells** made of semiconductor materials (such as Monocrystalline PERC or TOPCon silicon):
- Sunlight hits the PV cells and generates **DC (Direct Current)** electricity.
- A **solar inverter** converts DC into grid-compatible **AC (Alternating Current)** electricity to power appliances or export via **net metering**.`;
  }
  if (/\b(explain rooftop solar|what is rooftop solar|how does rooftop solar work)\b/i.test(q)) {
    return `**General Solar Knowledge — Rooftop Solar:**
Rooftop solar mounts PV panels on residential or commercial roofs (RCC concrete slabs or metal PEB sheds) to offset grid electricity bills:
- Typically requires **~8–10 m² of shadow-free roof area per kWp** (depending on panel efficiency).
- **Grid-connected** systems use a bi-directional net meter to credit surplus daytime generation against evening grid consumption, and eligible Indian residential systems qualify for **PM Surya Ghar** subsidies.`;
  }
  if (/\b(how does a solar inverter work|what is a solar inverter|inverter)\b/i.test(q) && !/asset|sungrow|sma/i.test(q)) {
    return `**General Solar Knowledge — How a Solar Inverter Works:**
- **DC-to-AC Conversion:** Converts variable DC power from solar panels into synchronized 50 Hz AC power for your building and utility grid.
- **MPPT Tracking:** Continuously optimizes voltage and current (Maximum Power Point Tracking) as sunlight and temperature change.
- **Safety & Grid Sync:** Monitors grid voltage/frequency and enforces anti-islanding shutoff during grid outages.`;
  }
  if (/\b(irradiance|solar radiation|peak sun hours)\b/i.test(q)) {
    return `**General Solar Knowledge — Irradiance & Peak Sun Hours:**
- **Solar Irradiance (W/m² or kWh/m²/day)** is the solar power arriving per unit area on a surface.
- **Peak Sun Hours (PSH)** is the equivalent number of hours per day at 1,000 W/m² irradiance (typically **4.5–5.8 kWh/m²/day** across most Indian states, yielding ~1,400–1,600 kWh/kWp/year depending on temperature and losses).`;
  }
  if (/\b(net metering|panel efficiency|degradation)\b/i.test(q)) {
    return `**General Solar Knowledge — Efficiency, Degradation & Net Metering:**
- **Panel Efficiency:** Percentage of sunlight converted to electricity (~20–23% for modern Mono-PERC & N-Type TOPCon modules).
- **Degradation:** Gradual output decline over time (Virya CleanTech models **0.7%/year** baseline degradation over 20–25 years).
- **Net Metering:** Credits excess daytime solar energy exported to the DISCOM grid against your monthly electricity bill.`;
  }
  return null;
}

function findMentionedProject(
  q: string,
  projects: NormalizedSolarProject[],
): NormalizedSolarProject | null {
  const lower = q.toLowerCase();
  // Exact title or ID mention
  for (const p of projects) {
    if (lower.includes(p.id.toLowerCase())) return p;
    if (p.title.length >= 6 && lower.includes(p.title.toLowerCase())) return p;
  }
  // Check project number reference like "#12" or "project 12"
  const numMatch = lower.match(/(?:#|project\s*#?\s*)(\d{1,3})\b/);
  if (numMatch) {
    const num = Number(numMatch[1]);
    const padded = String(num).padStart(3, '0');
    const byId = projects.find((p) => p.id.endsWith(`_${padded}`));
    if (byId) return byId;
    const byTitle = projects.find((p) => p.title.includes(`#${num}`));
    if (byTitle) return byTitle;
  }
  // Customer / city match when specific enough
  for (const p of projects) {
    if (p.customerName.length >= 5 && lower.includes(p.customerName.toLowerCase())) return p;
  }
  return null;
}

function sortProjectsByMetric(
  projects: NormalizedSolarProject[],
  metric: 'capacity' | 'generation' | 'savings' | 'payback' | 'roi' | 'rooftop',
  asc = false,
): NormalizedSolarProject[] {
  const filtered = projects.filter((p) => {
    if (metric === 'rooftop') return (p.usableRooftopSqm || 0) > 0;
    if (metric === 'payback') return p.paybackYears > 0;
    return true;
  });
  return [...filtered].sort((a, b) => {
    const va =
      metric === 'capacity'
        ? a.systemCapacityKw
        : metric === 'generation'
          ? a.annualGenerationKwh
          : metric === 'savings'
            ? a.annualSavingsInr
            : metric === 'payback'
              ? a.paybackYears
              : metric === 'rooftop'
                ? a.usableRooftopSqm || 0
                : a.roiPct;
    const vb =
      metric === 'capacity'
        ? b.systemCapacityKw
        : metric === 'generation'
          ? b.annualGenerationKwh
          : metric === 'savings'
            ? b.annualSavingsInr
            : metric === 'payback'
              ? b.paybackYears
              : metric === 'rooftop'
                ? b.usableRooftopSqm || 0
                : b.roiPct;
    return asc ? va - vb : vb - va;
  });
}

function formatComparisonTable(a: NormalizedSolarProject, b: NormalizedSolarProject): string {
  return `| Metric | ${a.title} | ${b.title} |
|---|---|---|
| **Module Type** | ${a.moduleType.toUpperCase()} | ${b.moduleType.toUpperCase()} |
| **Location** | ${a.locationLabel || 'N/A'} | ${b.locationLabel || 'N/A'} |
| **System Capacity** | ${fmtNum(a.systemCapacityKw, 2)} kWp | ${fmtNum(b.systemCapacityKw, 2)} kWp |
| **Annual Generation (Yr 1)** | ${fmtNum(a.annualGenerationKwh)} kWh/yr | ${fmtNum(b.annualGenerationKwh)} kWh/yr |
| **Usable Rooftop Area** | ${a.usableRooftopSqm !== null ? `${fmtNum(a.usableRooftopSqm, 1)} m²` : 'N/A'} | ${b.usableRooftopSqm !== null ? `${fmtNum(b.usableRooftopSqm, 1)} m²` : 'N/A'} |
| **Net Investment** | ${fmtInr(a.netInvestmentInr)} | ${fmtInr(b.netInvestmentInr)} |
| **Year-1 Net Savings** | ${fmtInr(a.annualSavingsInr)}/yr | ${fmtInr(b.annualSavingsInr)}/yr |
| **Payback / Simple ROI** | ${a.paybackYears} yrs (${a.roiPct}%) | ${b.paybackYears} yrs (${b.roiPct}%) |`;
}

function formatProjectDetails(p: NormalizedSolarProject): string {
  return `**${p.title}** (\`${p.moduleType.toUpperCase()}\` — ${p.status})
- **Customer / Site:** ${p.customerName || 'N/A'} | **Location:** ${p.locationLabel || 'N/A'}
- **System Capacity:** ${fmtNum(p.systemCapacityKw, 2)} kWp${p.panelCount ? ` (${p.panelCount} panels, ${p.panelTechName})` : ''}
- **Annual Generation (Yr 1):** ${fmtNum(p.annualGenerationKwh)} kWh/yr
- **Annual Consumption:** ${p.annualConsumptionKwh > 0 ? `${fmtNum(p.annualConsumptionKwh)} kWh/yr` : 'Area-based sizing (no meter input)'}
- **Usable Rooftop Area:** ${p.usableRooftopSqm !== null ? `${fmtNum(p.usableRooftopSqm, 1)} m²` : 'Not recorded'}${p.openSpaceSqm ? ` | **Open Space:** ${fmtNum(p.openSpaceSqm, 1)} m²` : ''}
- **Net Investment:** ${fmtInr(p.netInvestmentInr)} | **Year-1 Net Savings:** ${fmtInr(p.annualSavingsInr)}/yr | **Payback:** ${p.paybackYears} yrs (${p.roiPct}% ROI)`;
}

function buildGroundedConversationalReply(params: {
  question: string;
  dataset: UnifiedSolarDataset;
  boundProjectId?: string | null;
  prevContext: ConversationContext;
  clientHour?: number;
  attachmentSummary?: string;
}): { reply: string; nextContext: ConversationContext; contextUsed: string } {
  const { question, dataset, boundProjectId, prevContext, clientHour, attachmentSummary } = params;
  const q = question.trim();
  const qLower = q.toLowerCase();
  const nextCtx: ConversationContext = { ...prevContext };
  const t = dataset.totals;

  // 1. Natural Conversation / Greetings
  const greetingReply = detectConversationalIntent(q, clientHour);
  if (greetingReply) {
    return { reply: greetingReply, nextContext: nextCtx, contextUsed: 'Conversational Greeting' };
  }

  // 2. Out-of-scope guardrail
  if (isOutOfScope(q)) {
    return {
      reply:
        "I'm designed to assist with Virya Tech's solar projects and solar-related information. I can help you analyse solar generation, rooftop installations, and project performance instead.",
      nextContext: nextCtx,
      contextUsed: 'Domain Scope Redirect',
    };
  }

  // 3. Unavailable / unrecorded telemetry guard
  const missingNotice = detectUnavailableMetric(q);
  if (missingNotice) {
    return { reply: missingNotice, nextContext: nextCtx, contextUsed: 'Missing Metric Guard' };
  }

  // 4. Attachment OCR summary
  if (attachmentSummary && /\b(upload|bill|boq|document|extract|file|attached)\b/i.test(qLower)) {
    return {
      reply: `**Uploaded Document Extraction:**\n${attachmentSummary}\n\nNote: Always verify extracted fields before saving final ROI or BOQ projections.`,
      nextContext: { ...nextCtx, lastTopic: 'documents' },
      contextUsed: 'Uploaded Attachment',
    };
  }

  // 5. General Solar Education (before project lookup when not asking about "our/my" projects)
  const eduReply = detectSolarKnowledgeQuestion(q);
  if (eduReply) {
    return {
      reply: eduReply,
      nextContext: { ...nextCtx, lastTopic: 'solar_knowledge' },
      contextUsed: 'Solar Domain Knowledge',
    };
  }

  // Resolve active / bound / referenced project
  const boundProject = boundProjectId
    ? dataset.projects.find((p) => p.id === boundProjectId) || null
    : null;
  const mentionedProject = findMentionedProject(q, dataset.projects);
  const focusedProject =
    mentionedProject ||
    boundProject ||
    (prevContext.focusedProjectId
      ? dataset.projects.find((p) => p.id === prevContext.focusedProjectId) || null
      : null);

  if (mentionedProject) {
    nextCtx.focusedProjectId = mentionedProject.id;
  } else if (boundProject && !nextCtx.focusedProjectId) {
    nextCtx.focusedProjectId = boundProject.id;
  }

  const contextLabel = focusedProject
    ? `Project: ${focusedProject.title} (${focusedProject.moduleType})`
    : `All 3 Projects (${t.projectCount} records)`;

  // 6. On-the-fly sizing / bill calculation (only if user specifies numbers like "5 kW" or "₹4500 bill" without referring to saved projects)
  const kwMatch = qLower.match(/(\d+(?:\.\d+)?)\s*(?:kw|kwp)\b/i);
  const billMatch =
    qLower.match(/(?:bill|rs\.?|inr|₹)\s*(\d{3,6})/i) ||
    qLower.match(/(\d{3,6})\s*(?:rs|inr|rupees|\/mo|per\s*month)\b/i);
  if (/\b(calculate|estimate|size|sizing|cost for|what if)\b/i.test(qLower) && (kwMatch || billMatch)) {
    const stateKey = dataset.userProfile.stateDiscom || 'karnataka-bescom';
    const discom = DISCOM_TARIFFS[stateKey] || DISCOM_TARIFFS['karnataka-bescom'];
    const customKw = kwMatch ? Number(kwMatch[1]) : undefined;
    const monthlyBill = billMatch ? Number(billMatch[1]) : undefined;
    const monthlyUnits = monthlyBill
      ? Math.round(monthlyBill / discom.residentialAvgKwh)
      : customKw
        ? Math.round(customKw * 120)
        : 350;

    const est = calculateResidentialSolar({
      customerName: dataset.userProfile.name,
      email: 'chat@solariq.local',
      discomKey: stateKey,
      city: dataset.userProfile.city || 'Bengaluru',
      propertyType: 'independent-house',
      connectionType: 'single-phase',
      monthlyUnitsKwh: monthlyUnits,
      monthlyBillInr: monthlyBill ?? Math.round(monthlyUnits * discom.residentialAvgKwh),
      tariffPerKwh: discom.residentialAvgKwh,
      rooftopAreaSqm: customKw ? Math.max(50, Math.round(customKw * 12)) : 75,
      usableRooftopAreaSqm: customKw ? Math.max(40, Math.round(customKw * 10)) : 60,
      roofType: 'rcc',
      shadingCondition: 'minimal',
      panelTechId: 'rigid-topcon',
      isGridConnected: true,
      subsidyEligibilityConfirmed: true,
      customSystemSizeKw: customKw,
    });
    return {
      reply: `**Calculated Solar Estimate** _(computed from Virya CleanTech formulas for ${discom.state}, not a saved DB record)_:
- **System Size:** ${est.recommendedSystemSizeKw} kWp (${est.panelCount} × ${est.panelTech.wattageWp}Wp TOPCon, ~${est.requiredPanelAreaSqm} m² roof)
- **Estimated Generation:** ~${fmtNum(est.monthlyGenerationAvgKwh)} kWh/mo (${fmtNum(est.annualGenerationYear1Kwh)} kWh/yr)
- **Gross Capex:** ${fmtInr(est.grossInstallationCostInr)} | **PM Surya Ghar Subsidy:** ${fmtInr(est.subsidy.totalSubsidyInr)}
- **Net Investment:** ${fmtInr(est.netInstallationCostInr)} | **Yr-1 Net Savings:** ${fmtInr(est.year1NetSavingsInr)}/yr | **Payback:** ${est.simplePaybackYears} yrs`,
      nextContext: { ...nextCtx, lastTopic: 'financial' },
      contextUsed: 'Live Engineering Calculator',
    };
  }

  // 7. Schemes & Subsidies
  if (/\b(subsidy|scheme|surya\s*ghar|depreciation|policy|incentive|discom)\b/i.test(qLower)) {
    const stateKey = focusedProject?.stateKey || dataset.userProfile.stateDiscom || 'karnataka-bescom';
    const discom = DISCOM_TARIFFS[stateKey] || DISCOM_TARIFFS['karnataka-bescom'];
    return {
      reply: `**Verified Scheme & Tariff Reference (${discom.state} — ${discom.discom}):**
- **Residential Central Subsidy:** ${discom.govtScheme.centralScheme} (₹30,000 for 1 kW, ₹60,000 for 2 kW, ₹78,000 max for 3+ kW; requires grid-connected residential meter and ALMM DCR modules).
- **State Policy:** ${discom.govtScheme.stateSchemeName} — ${discom.govtScheme.schemeSummary}
- **Commercial Tax Shield:** ${discom.govtScheme.commercialIncentive}
- **Reference Tariffs:** Residential ~₹${discom.residentialAvgKwh}/kWh | Commercial ~₹${discom.commercialAvgKwh}/kWh | Industrial ~₹${discom.industrialAvgKwh}/kWh.`,
      nextContext: { ...nextCtx, lastTopic: 'scheme' },
      contextUsed: discom.state,
    };
  }

  // 8. Uploaded OCR Documents Query
  if (/\b(ocr|uploaded|documents?|bills?|receipts?|nameplate)\b/i.test(qLower) && !/\bbill calculation\b/i.test(qLower)) {
    if (dataset.documents.length === 0) {
      return {
        reply: "You haven't uploaded any electricity bills or engineering documents yet. Upload one in Residential ROI, Commercial BOQ, or Documents & OCR.",
        nextContext: { ...nextCtx, lastTopic: 'documents' },
        contextUsed: 'Uploaded Documents (0)',
      };
    }
    const list = dataset.documents
      .slice(0, 6)
      .map(
        (d) =>
          `- **${d.originalName}** (${d.docType}) — OCR: \`${d.ocrStatus}\`, Confidence: ${d.confidenceScore}%${d.userVerified ? ' (Verified)' : ''}`,
      )
      .join('\n');
    return {
      reply: `You currently have **${dataset.documents.length} uploaded OCR document(s)** in the database:\n${list}`,
      nextContext: { ...nextCtx, lastTopic: 'documents' },
      contextUsed: `Uploaded Documents (${dataset.documents.length})`,
    };
  }

  // If user has 0 projects in DB
  if (t.projectCount === 0) {
    return {
      reply:
        "I couldn't find any saved solar projects in your account yet. Start a **Residential ROI**, **Commercial BOQ**, or **Satellite Intelligence** analysis to populate your datasets, or ask me general solar questions.",
      nextContext: nextCtx,
      contextUsed: 'Empty Portfolio',
    };
  }

  // 9. Specific Comparison Intent ("compare it with the second", "compare both", "compare residential vs commercial", "compare generation")
  if (/\b(compare|comparison|versus|vs)\b/i.test(qLower)) {
    // Compare module datasets (Residential vs Commercial vs Satellite)
    if (/\b(residential|commercial|satellite|module|three projects|datasets)\b/i.test(qLower) && !/\b(second|2nd|runner|both|top)\b/i.test(qLower)) {
      const r = dataset.byModule.residential;
      const c = dataset.byModule.commercial;
      const s = dataset.byModule.satellite;
      return {
        reply: `Here is a comparison across your **three SolarIQ project modules** (${t.projectCount} total records):

| Metric | Residential ROI | Commercial BOQ | Satellite Intelligence |
|---|---|---|---|
| **Saved Projects** | ${r.count} | ${c.count} | ${s.count} |
| **Total Capacity** | ${fmtNum(r.totalCapacityKw, 1)} kWp | ${fmtNum(c.totalCapacityKw, 1)} kWp | ${fmtNum(s.totalCapacityKw, 1)} kWp |
| **Avg Capacity** | ${fmtNum(r.avgCapacityKw, 2)} kWp | ${fmtNum(c.avgCapacityKw, 2)} kWp | ${fmtNum(s.avgCapacityKw, 2)} kWp |
| **Total Generation (Yr 1)** | ${fmtNum(r.totalGenerationKwh)} kWh | ${fmtNum(c.totalGenerationKwh)} kWh | ${fmtNum(s.totalGenerationKwh)} kWh |
| **Total Net Savings (Yr 1)** | ${fmtInr(r.totalSavingsInr)}/yr | ${fmtInr(c.totalSavingsInr)}/yr | ${fmtInr(s.totalSavingsInr)}/yr |
| **Usable Rooftop Area** | ${fmtNum(r.totalRooftopAreaSqm, 1)} m² | ${fmtNum(c.totalRooftopAreaSqm, 1)} m² | ${fmtNum(s.totalRooftopAreaSqm, 1)} m² |`,
        nextContext: { ...nextCtx, lastTopic: 'comparison' },
        contextUsed: '3-Module Comparison',
      };
    }

    // Compare two specific projects (e.g. focusedProject vs 2nd-highest, or top 2 by generation/capacity)
    const metric =
      /generation|kwh|output|produc/i.test(qLower)
        ? 'generation'
        : /saving|revenue/i.test(qLower)
          ? 'savings'
          : /roof|area/i.test(qLower)
            ? 'rooftop'
            : prevContext.lastRankedMetric || 'capacity';
    const ranked = sortProjectsByMetric(dataset.projects, metric);

    let projA: NormalizedSolarProject | undefined = focusedProject || ranked[0];
    let projB: NormalizedSolarProject | undefined;

    if (/\b(second|2nd|runner|next)\b/i.test(qLower)) {
      projB = ranked.find((p) => p.id !== projA?.id && ranked.indexOf(p) >= 1) || ranked[1];
    } else if (prevContext.lastProjectIds && prevContext.lastProjectIds.length >= 2) {
      projA = dataset.projects.find((p) => p.id === prevContext.lastProjectIds![0]) || ranked[0];
      projB = dataset.projects.find((p) => p.id === prevContext.lastProjectIds![1]) || ranked[1];
    } else {
      projB = ranked.find((p) => p.id !== projA?.id);
    }

    if (projA && projB) {
      const capDiff = Math.abs(projA.systemCapacityKw - projB.systemCapacityKw);
      const genDiff = Math.abs(projA.annualGenerationKwh - projB.annualGenerationKwh);
      nextCtx.focusedProjectId = projA.id;
      nextCtx.lastProjectIds = [projA.id, projB.id];
      nextCtx.lastTopic = 'comparison';
      return {
        reply: `Comparing **${projA.title}** vs **${projB.title}**:\n\n${formatComparisonTable(projA, projB)}\n\n- **Capacity difference:** ${fmtNum(capDiff, 2)} kWp | **Generation difference:** ${fmtNum(genDiff)} kWh/yr.`,
        nextContext: nextCtx,
        contextUsed: `Comparison (${projA.title} vs ${projB.title})`,
      };
    }
  }

  // 10. Highest / Lowest / Top Project Identification (sets session context!)
  const wantsHighest = /\b(highest|largest|biggest|max|maximum|most|top|best)\b/i.test(qLower);
  const wantsLowest = /\b(lowest|smallest|min|minimum|least|shortest|fastest)\b/i.test(qLower);
  if (wantsHighest || wantsLowest) {
    const metric: ConversationContext['lastRankedMetric'] =
      /\b(generation|kwh|output|produce)\b/i.test(qLower)
        ? 'generation'
        : /\b(saving|savings)\b/i.test(qLower)
          ? 'savings'
          : /\b(payback)\b/i.test(qLower)
            ? 'payback'
            : /\b(roi)\b/i.test(qLower)
              ? 'roi'
              : /\b(roof|rooftop|area)\b/i.test(qLower)
                ? 'rooftop'
                : 'capacity';
    // For "shortest payback" -> asc = true; for "lowest" -> asc = true
    const asc = wantsLowest;
    const ranked = sortProjectsByMetric(dataset.projects, metric, asc);
    const winner = ranked[0];
    const second = ranked[1];
    if (winner) {
      nextCtx.focusedProjectId = winner.id;
      nextCtx.lastProjectIds = second ? [winner.id, second.id] : [winner.id];
      nextCtx.lastRankedMetric = metric;
      nextCtx.lastTopic = metric === 'rooftop' ? 'rooftop' : metric === 'generation' ? 'generation' : 'capacity';

      const metricLabel =
        metric === 'generation'
          ? `recorded generation of **${fmtNum(winner.annualGenerationKwh)} kWh/yr**`
          : metric === 'savings'
            ? `Year-1 net savings of **${fmtInr(winner.annualSavingsInr)}/yr**`
            : metric === 'payback'
              ? `payback period of **${winner.paybackYears} years**`
              : metric === 'roi'
                ? `simple ROI of **${winner.roiPct}%**`
                : metric === 'rooftop'
                  ? `usable rooftop area of **${fmtNum(winner.usableRooftopSqm, 1)} m²**`
                  : `recorded solar capacity of **${fmtNum(winner.systemCapacityKw, 2)} kWp**`;

      const directionWord = wantsLowest ? (metric === 'payback' ? 'shortest' : 'lowest') : 'highest';
      return {
        reply: `Based on the available records across your ${t.projectCount} projects, **${winner.title}** (\`${winner.moduleType.toUpperCase()}\`, ${winner.locationLabel}) has the ${directionWord} ${metricLabel}.${second ? `\n\nThe second-ranked project is **${second.title}** (${fmtNum(second.systemCapacityKw, 2)} kWp, ${fmtNum(second.annualGenerationKwh)} kWh/yr).` : ''}`,
        nextContext: nextCtx,
        contextUsed: `Ranked ${directionWord} ${metric}: ${winner.title}`,
      };
    }
  }

  // 11. Contextual follow-up on the currently focused project ("its generation", "its capacity", "show me details", "elaborate")
  const hasPronounRef = /\b(it|its|that project|this project|that one|the previous|show me the details|details|elaborate|tell me more|what does that mean)\b/i.test(
    qLower,
  );
  if (focusedProject && (hasPronounRef || mentionedProject || boundProject)) {
    if (/\b(generation|kwh|output|produce)\b/i.test(qLower)) {
      nextCtx.lastTopic = 'generation';
      return {
        reply: `**${focusedProject.title}** has an estimated Year-1 solar generation of **${fmtNum(focusedProject.annualGenerationKwh)} kWh/yr** (~${fmtNum(Math.round(focusedProject.annualGenerationKwh / 12))} kWh/month) from its **${fmtNum(focusedProject.systemCapacityKw, 2)} kWp** system.`,
        nextContext: nextCtx,
        contextUsed: `Focused Project Generation: ${focusedProject.title}`,
      };
    }
    if (/\b(capacity|kw|kwp|size|panel)\b/i.test(qLower)) {
      nextCtx.lastTopic = 'capacity';
      return {
        reply: `**${focusedProject.title}** has a solar capacity of **${fmtNum(focusedProject.systemCapacityKw, 2)} kWp**${focusedProject.panelCount ? ` using **${focusedProject.panelCount} panels** (${focusedProject.panelTechName})` : ''}.`,
        nextContext: nextCtx,
        contextUsed: `Focused Project Capacity: ${focusedProject.title}`,
      };
    }
    if (/\b(roof|rooftop|area|space)\b/i.test(qLower)) {
      nextCtx.lastTopic = 'rooftop';
      return {
        reply:
          focusedProject.usableRooftopSqm !== null
            ? `**${focusedProject.title}** records **${fmtNum(focusedProject.usableRooftopSqm, 1)} m²** of usable rooftop area${focusedProject.openSpaceSqm ? ` and **${fmtNum(focusedProject.openSpaceSqm, 1)} m²** of open space` : ''}, sized for **${fmtNum(focusedProject.systemCapacityKw, 2)} kWp**.`
            : `Usable rooftop area is not recorded for **${focusedProject.title}**.`,
        nextContext: nextCtx,
        contextUsed: `Focused Project Rooftop: ${focusedProject.title}`,
      };
    }
    if (/\b(roi|payback|saving|cost|investment|bill|financial)\b/i.test(qLower)) {
      nextCtx.lastTopic = 'financial';
      return {
        reply: `Financial summary for **${focusedProject.title}**:
- **Net Investment:** ${fmtInr(focusedProject.netInvestmentInr)} (Gross: ${fmtInr(focusedProject.grossCostInr)})
- **Year-1 Net Savings:** ${fmtInr(focusedProject.annualSavingsInr)}/yr
- **Payback Period:** ${focusedProject.paybackYears} years | **Simple Year-1 ROI:** ${focusedProject.roiPct}%`,
        nextContext: nextCtx,
        contextUsed: `Focused Project Financials: ${focusedProject.title}`,
      };
    }
    if (/\b(boq|equipment|inverter|battery)\b/i.test(qLower)) {
      const boq = (Array.isArray(focusedProject.rawResult.generatedBoq)
        ? focusedProject.rawResult.generatedBoq
        : Array.isArray(focusedProject.rawResult.boq)
          ? focusedProject.rawResult.boq
          : []) as Array<{ item: string; specification: string; quantity: string }>;
      if (boq.length > 0) {
        const lines = boq.map((b) => `- **${b.item}**: ${b.quantity} (${b.specification})`).join('\n');
        return {
          reply: `**BOQ & Equipment for ${focusedProject.title}:**\n${lines}`,
          nextContext: { ...nextCtx, lastTopic: 'boq' },
          contextUsed: `Focused Project BOQ: ${focusedProject.title}`,
        };
      }
      return {
        reply: `No detailed BOQ line items are stored for **${focusedProject.title}** (${focusedProject.moduleType}).`,
        nextContext: { ...nextCtx, lastTopic: 'boq' },
        contextUsed: `Focused Project BOQ: ${focusedProject.title}`,
      };
    }

    // Full details of focused project
    return {
      reply: formatProjectDetails(focusedProject),
      nextContext: { ...nextCtx, lastTopic: 'overview' },
      contextUsed: `Focused Project Details: ${focusedProject.title}`,
    };
  }

  // 12. Analytical Queries (Rooftop, Generation, Consumption, Capacity, Financials)
  if (/\b(analyse|analyze|analysis|breakdown|summary|stats|statistics)\b/i.test(qLower)) {
    if (/\b(roof|rooftop|area)\b/i.test(qLower)) {
      const rankedRoof = sortProjectsByMetric(dataset.projects, 'rooftop');
      const topRoof = rankedRoof[0];
      const minRoof = rankedRoof[rankedRoof.length - 1];
      return {
        reply: `**Rooftop Solar Analysis** _(across ${t.rooftopRecordsCount} projects with rooftop data; ${t.missingRooftopCount} missing rooftop area)_:
- **Total Usable Rooftop Area:** ${fmtNum(t.totalRooftopAreaSqm, 1)} m² (Average: ${fmtNum(t.avgRooftopAreaSqm, 1)} m² per site)
- **Residential Rooftops (${dataset.byModule.residential.rooftopRecordsCount}):** ${fmtNum(dataset.byModule.residential.totalRooftopAreaSqm, 1)} m² (${fmtNum(dataset.byModule.residential.totalCapacityKw, 1)} kWp)
- **Commercial Rooftops (${dataset.byModule.commercial.rooftopRecordsCount}):** ${fmtNum(dataset.byModule.commercial.totalRooftopAreaSqm, 1)} m² (${fmtNum(dataset.byModule.commercial.totalCapacityKw, 1)} kWp)
- **Satellite Surveys (${dataset.byModule.satellite.rooftopRecordsCount}):** ${fmtNum(dataset.byModule.satellite.totalRooftopAreaSqm, 1)} m² (${fmtNum(dataset.byModule.satellite.totalCapacityKw, 1)} kWp)${topRoof && minRoof ? `\n- **Range:** Largest is **${topRoof.title}** (${fmtNum(topRoof.usableRooftopSqm, 1)} m²); smallest is **${minRoof.title}** (${fmtNum(minRoof.usableRooftopSqm, 1)} m²).` : ''}`,
        nextContext: {
          ...nextCtx,
          focusedProjectId: topRoof?.id || nextCtx.focusedProjectId,
          lastTopic: 'rooftop',
          lastRankedMetric: 'rooftop',
        },
        contextUsed: 'Rooftop Dataset Analysis',
      };
    }

    if (/\b(generation|kwh|output|energy production)\b/i.test(qLower)) {
      const rankedGen = sortProjectsByMetric(dataset.projects, 'generation');
      const top = rankedGen[0];
      const low = rankedGen[rankedGen.length - 1];
      return {
        reply: `**Solar Generation Analysis** _(across ${t.projectCount} projects)_:
- **Total Annual Generation (Yr 1):** ${fmtNum(t.totalGenerationKwh)} kWh/yr
- **Average per Project:** ${fmtNum(t.avgGenerationKwh)} kWh/yr
- **Highest Generation:** **${top?.title}** — ${fmtNum(top?.annualGenerationKwh)} kWh/yr (${fmtNum(top?.systemCapacityKw, 1)} kWp)
- **Lowest Generation:** **${low?.title}** — ${fmtNum(low?.annualGenerationKwh)} kWh/yr (${fmtNum(low?.systemCapacityKw, 1)} kWp)
- **By Module:** Residential ${fmtNum(dataset.byModule.residential.totalGenerationKwh)} kWh | Commercial ${fmtNum(dataset.byModule.commercial.totalGenerationKwh)} kWh | Satellite ${fmtNum(dataset.byModule.satellite.totalGenerationKwh)} kWh`,
        nextContext: {
          ...nextCtx,
          focusedProjectId: top?.id || nextCtx.focusedProjectId,
          lastProjectIds: rankedGen.slice(0, 2).map((p) => p.id),
          lastTopic: 'generation',
          lastRankedMetric: 'generation',
        },
        contextUsed: 'Generation Dataset Analysis',
      };
    }

    if (/\b(consumption|bill|usage)\b/i.test(qLower)) {
      const consMissing = dataset.projects.filter((p) => p.annualConsumptionKwh <= 0).length;
      return {
        reply: `**Energy Consumption Analysis:**
- **Total Recorded Annual Consumption:** ${fmtNum(t.totalConsumptionKwh)} kWh/yr (Average: ${fmtNum(t.avgConsumptionKwh)} kWh/yr across meter-backed projects)
- **Coverage vs Solar Generation:** Recorded solar generation (${fmtNum(t.totalGenerationKwh)} kWh/yr) offsets **${t.totalConsumptionKwh > 0 ? ((t.totalGenerationKwh / t.totalConsumptionKwh) * 100).toFixed(1) : '0'}%** of recorded consumption.
- **Missing-Data Note:** ${consMissing} project(s) (mostly Satellite area surveys) do not have electricity meter consumption inputs.`,
        nextContext: { ...nextCtx, lastTopic: 'consumption' },
        contextUsed: 'Consumption Dataset Analysis',
      };
    }

    // General Financial / Portfolio Analysis
    return {
      reply: `**Virya Tech Portfolio Analysis** _(${t.projectCount} projects across 3 modules)_:
- **Total Capacity:** ${fmtNum(t.totalCapacityKw, 2)} kWp (Avg: ${fmtNum(t.avgCapacityKw, 2)} kWp)
- **Total Yr-1 Generation:** ${fmtNum(t.totalGenerationKwh)} kWh/yr
- **Total Net Investment:** ${fmtInr(t.totalNetInvestmentInr)} | **Total Yr-1 Savings:** ${fmtInr(t.totalSavingsInr)}/yr
- **Average Payback / Simple ROI:** ${t.avgPaybackYears} years (${t.avgRoiPct}% simple ROI)`,
      nextContext: { ...nextCtx, lastTopic: 'financial' },
      contextUsed: 'Portfolio Financial Analysis',
    };
  }

  // 13. Direct Metric Questions ("How many solar projects?", "What is the total solar capacity?", "total rooftop capacity")
  if (/\b(how many|count|number of).*(project|projects|analys|report)\b/i.test(qLower)) {
    return {
      reply: `Based on the available project records, you currently have **${t.projectCount} solar projects** (and **${t.reportsCount} generated reports**):
- **Residential Solar ROI:** ${dataset.byModule.residential.count} projects (${fmtNum(dataset.byModule.residential.totalCapacityKw, 1)} kWp)
- **Commercial BOQ & Storage:** ${dataset.byModule.commercial.count} projects (${fmtNum(dataset.byModule.commercial.totalCapacityKw, 1)} kWp)
- **Satellite Geospatial Surveys:** ${dataset.byModule.satellite.count} projects (${fmtNum(dataset.byModule.satellite.totalCapacityKw, 1)} kWp)`,
      nextContext: { ...nextCtx, lastTopic: 'overview' },
      contextUsed: `Project Count (${t.projectCount})`,
    };
  }

  if (/\b(total|combined|overall|sum).*(rooftop\s*capacity|roof\s*capacity)\b/i.test(qLower)) {
    const roofCap = round2Local(
      dataset.byModule.residential.totalCapacityKw +
        dataset.byModule.commercial.totalCapacityKw +
        dataset.byModule.satellite.totalCapacityKw,
    );
    return {
      reply: `The total rooftop & site solar capacity recorded across your ${t.rooftopRecordsCount} rooftop-backed projects is **${fmtNum(roofCap, 2)} kWp** covering **${fmtNum(t.totalRooftopAreaSqm, 1)} m²** of usable rooftop area.`,
      nextContext: { ...nextCtx, lastTopic: 'rooftop' },
      contextUsed: 'Total Rooftop Capacity',
    };
  }

  if (/\b(total|combined|overall|sum).*(capacity|kw|kwp)\b/i.test(qLower)) {
    return {
      reply: `The total recorded solar capacity across all **${t.projectCount} projects** is **${fmtNum(t.totalCapacityKw, 2)} kWp** (average **${fmtNum(t.avgCapacityKw, 2)} kWp** per project).`,
      nextContext: { ...nextCtx, lastTopic: 'capacity' },
      contextUsed: `Total Capacity (${t.totalCapacityKw} kWp)`,
    };
  }

  if (/\b(total|combined|overall).*(generation|kwh|energy)\b/i.test(qLower)) {
    return {
      reply: `The total estimated Year-1 solar generation across your **${t.projectCount} projects** is **${fmtNum(t.totalGenerationKwh)} kWh/yr** (average **${fmtNum(t.avgGenerationKwh)} kWh/yr** per project).`,
      nextContext: { ...nextCtx, lastTopic: 'generation' },
      contextUsed: `Total Generation (${t.totalGenerationKwh} kWh)`,
    };
  }

  // 14. Overview of the 3 existing projects / available datasets
  if (/\b(three projects|3 projects|existing projects|what solar data|available data|my projects|our projects|portfolio|summarize|summary)\b/i.test(qLower)) {
    return {
      reply: `You have **${t.projectCount} recorded solar projects** across Virya Tech's three SolarIQ workflows, plus **${t.documentsCount} uploaded OCR documents**:
- **1. Residential Solar ROI (${dataset.byModule.residential.count} projects):** ${fmtNum(dataset.byModule.residential.totalCapacityKw, 1)} kWp total • ${fmtNum(dataset.byModule.residential.totalGenerationKwh)} kWh/yr • ${fmtInr(dataset.byModule.residential.totalSavingsInr)}/yr savings
- **2. Commercial BOQ & Storage (${dataset.byModule.commercial.count} projects):** ${fmtNum(dataset.byModule.commercial.totalCapacityKw, 1)} kWp total • ${fmtNum(dataset.byModule.commercial.totalGenerationKwh)} kWh/yr • ${fmtInr(dataset.byModule.commercial.totalSavingsInr)}/yr savings
- **3. Satellite Geospatial Intelligence (${dataset.byModule.satellite.count} projects):** ${fmtNum(dataset.byModule.satellite.totalCapacityKw, 1)} kWp total • ${fmtNum(dataset.byModule.satellite.totalGenerationKwh)} kWh/yr • ${fmtNum(dataset.byModule.satellite.totalRooftopAreaSqm, 1)} m² surveyed

You can ask me which project has the highest capacity, compare modules, or analyse rooftop & generation trends.`,
      nextContext: { ...nextCtx, lastTopic: 'overview' },
      contextUsed: `3-Project Ecosystem (${t.projectCount} records)`,
    };
  }

  // Fallback: concise contextual prompt rather than dumping everything
  return {
    reply: focusedProject
      ? `We're currently looking at **${focusedProject.title}** (${fmtNum(focusedProject.systemCapacityKw, 2)} kWp, ${fmtNum(focusedProject.annualGenerationKwh)} kWh/yr). Would you like its **financial ROI**, **rooftop area**, **BOQ equipment**, or a **comparison** with another project?`
      : `I have access to your **${t.projectCount} solar projects** across Residential (${dataset.byModule.residential.count}), Commercial (${dataset.byModule.commercial.count}), and Satellite (${dataset.byModule.satellite.count}) workflows. Could you specify which metric, project, or comparison you'd like to explore?`,
    nextContext: nextCtx,
    contextUsed: contextLabel,
  };
}

function round2Local(n: number): number {
  return Math.round(n * 100) / 100;
}

export async function generateChatReply(params: {
  user: AuthUser;
  userMessage: string;
  boundProjectId?: string | null;
  conversationContext?: ConversationContext;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  clientHour?: number;
  attachmentSummary?: string;
}): Promise<{
  reply: string;
  mode: string;
  contextUsed: string;
  updatedContext: ConversationContext;
}> {
  const dataset = await loadUnifiedSolarDataset(params.user);
  const prevContext = params.conversationContext || {};

  // Always compute grounded deterministic analysis & updated session context first
  const deterministic = buildGroundedConversationalReply({
    question: params.userMessage,
    dataset,
    boundProjectId: params.boundProjectId,
    prevContext,
    clientHour: params.clientHour,
    attachmentSummary: params.attachmentSummary,
  });

  // Short-circuit instant greetings, out-of-scope redirects, and missing-data guards cleanly
  if (
    deterministic.contextUsed === 'Conversational Greeting' ||
    deterministic.contextUsed === 'Domain Scope Redirect'
  ) {
    return {
      reply: deterministic.reply,
      mode: 'virya-conversational-engine',
      contextUsed: deterministic.contextUsed,
      updatedContext: deterministic.nextContext,
    };
  }

  const topRanked = sortProjectsByMetric(dataset.projects, 'capacity').slice(0, 12);
  const llmContext = {
    userProfile: dataset.userProfile,
    totals: dataset.totals,
    byModule: dataset.byModule,
    focusedProjectId: deterministic.nextContext.focusedProjectId || params.boundProjectId || null,
    topProjects: topRanked.map((p) => ({
      id: p.id,
      moduleType: p.moduleType,
      title: p.title,
      location: p.locationLabel,
      capacityKw: p.systemCapacityKw,
      annualGenerationKwh: p.annualGenerationKwh,
      annualConsumptionKwh: p.annualConsumptionKwh,
      usableRooftopSqm: p.usableRooftopSqm,
      netInvestmentInr: p.netInvestmentInr,
      annualSavingsInr: p.annualSavingsInr,
      paybackYears: p.paybackYears,
      roiPct: p.roiPct,
    })),
    documentsCount: dataset.documents.length,
    documents: dataset.documents.slice(0, 8).map((d) => ({
      name: d.originalName,
      type: d.docType,
      ocrStatus: d.ocrStatus,
      confidenceScore: d.confidenceScore,
    })),
  };

  const fullSystemPrompt = `${SYSTEM_PROMPT_TEMPLATE}\n\nUser Local Hour (0-23): ${params.clientHour ?? new Date().getHours()}\nConnected Virya Tech Data JSON:\n${JSON.stringify(llmContext).slice(0, 14000)}${params.attachmentSummary ? `\nAttached Document:\n${params.attachmentSummary.slice(0, 3000)}` : ''}`;

  if (config.ai.provider === 'openai' && config.ai.openaiApiKey) {
    try {
      const resp = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${config.ai.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: config.ai.openaiModel,
          temperature: 0.2,
          messages: [
            { role: 'system', content: fullSystemPrompt },
            ...params.history.slice(-10),
            { role: 'user', content: params.userMessage },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) {
          return {
            reply: text,
            mode: `openai:${config.ai.openaiModel}`,
            contextUsed: deterministic.contextUsed,
            updatedContext: deterministic.nextContext,
          };
        }
      }
    } catch {
      // Fall through to deterministic grounded reply
    }
  }

  if (config.ai.provider === 'gemini' && config.ai.geminiApiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        config.ai.geminiModel,
      )}:generateContent?key=${encodeURIComponent(config.ai.geminiApiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: fullSystemPrompt }] },
          contents: [
            ...params.history.slice(-10).map((m) => ({
              role: m.role === 'assistant' ? 'model' : 'user',
              parts: [{ text: m.content }],
            })),
            { role: 'user', parts: [{ text: params.userMessage }] },
          ],
          generationConfig: { temperature: 0.2 },
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) {
          return {
            reply: text,
            mode: `gemini:${config.ai.geminiModel}`,
            contextUsed: deterministic.contextUsed,
            updatedContext: deterministic.nextContext,
          };
        }
      }
    } catch {
      // Fall through to deterministic grounded reply
    }
  }

  return {
    reply: deterministic.reply,
    mode: 'virya-conversational-engine',
    contextUsed: deterministic.contextUsed,
    updatedContext: deterministic.nextContext,
  };
}
