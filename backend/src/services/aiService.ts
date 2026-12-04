import { config } from '../config.js';
import { getDb } from '../db/index.js';
import { DISCOM_TARIFFS, PANEL_TECHNOLOGIES, calculateResidentialSolar } from '../../../shared/solarEngine.js';
import type { AuthUser } from '../middleware/auth.js';

interface ProjectRow {
  id: string;
  module_type: string;
  title: string;
  status: string;
  customer_name: string;
  location_label: string;
  state_key: string;
  system_capacity_kw: number;
  annual_consumption_kwh: number;
  annual_generation_kwh: number;
  annual_savings_inr: number;
  net_investment_inr: number;
  payback_years: number;
  roi_pct: number;
  input_json: string;
  result_json: string;
  updated_at: string;
}

export interface ChatContextPayload {
  userProfile: {
    name: string;
    category: string;
    stateDiscom: string;
    city: string;
  };
  boundProject: Record<string, unknown> | null;
  portfolioSummary: {
    totalProjects: number;
    projects: Array<{
      id: string;
      title: string;
      moduleType: string;
      capacityKw: number;
      location: string;
      paybackYears: number;
      annualSavingsInr: number;
    }>;
  };
}

export async function buildChatContext(
  user: AuthUser,
  boundProjectId?: string | null,
): Promise<ChatContextPayload> {
  const db = await getDb();
  const rows = await db.query<ProjectRow>(
    `SELECT * FROM projects WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 20`,
    [user.id],
  );

  let boundProject: Record<string, unknown> | null = null;
  if (boundProjectId) {
    const match = rows.find((r) => r.id === boundProjectId);
    if (match) {
      let inputParsed: Record<string, unknown> = {};
      let resultParsed: Record<string, unknown> = {};
      try {
        inputParsed = JSON.parse(match.input_json || '{}');
        resultParsed = JSON.parse(match.result_json || '{}');
      } catch {
        // ignore parse errors
      }
      // Trim 20-year array if very long while preserving Year 1, 5, 10, 20 milestones
      const projections = Array.isArray(resultParsed.projections) ? resultParsed.projections : [];
      boundProject = {
        id: match.id,
        title: match.title,
        moduleType: match.module_type,
        customerName: match.customer_name,
        location: match.location_label,
        stateKey: match.state_key,
        systemCapacityKw: match.system_capacity_kw,
        annualConsumptionKwh: match.annual_consumption_kwh,
        annualGenerationKwh: match.annual_generation_kwh,
        annualSavingsInr: match.annual_savings_inr,
        netInvestmentInr: match.net_investment_inr,
        paybackYears: match.payback_years,
        roiPct: match.roi_pct,
        inputs: inputParsed,
        summaryResult: {
          ...resultParsed,
          projections: projections.filter((_: unknown, idx: number) => idx === 0 || idx === 4 || idx === 9 || idx === 19),
        },
      };
    }
  }

  return {
    userProfile: {
      name: user.fullName,
      category: user.category,
      stateDiscom: user.stateDiscom,
      city: user.city,
    },
    boundProject,
    portfolioSummary: {
      totalProjects: rows.length,
      projects: rows.map((r) => ({
        id: r.id,
        title: r.title,
        moduleType: r.module_type,
        capacityKw: r.system_capacity_kw,
        location: r.location_label,
        paybackYears: r.payback_years,
        annualSavingsInr: r.annual_savings_inr,
      })),
    },
  };
}

export function getAiStatus(): { configured: boolean; provider: string; model?: string; note: string } {
  if (config.ai.provider === 'openai' && config.ai.openaiApiKey) {
    return {
      configured: true,
      provider: 'openai',
      model: config.ai.openaiModel,
      note: `Connected to OpenAI (${config.ai.openaiModel}) with saved-project grounding.`,
    };
  }
  if (config.ai.provider === 'gemini' && config.ai.geminiApiKey) {
    return {
      configured: true,
      provider: 'gemini',
      model: config.ai.geminiModel,
      note: `Connected to Gemini (${config.ai.geminiModel}) with saved-project grounding.`,
    };
  }
  return {
    configured: false,
    provider: 'deterministic-grounding',
    note: 'External LLM API key is not configured (set AI_PROVIDER and OPENAI_API_KEY or GEMINI_API_KEY in backend .env). Running grounded deterministic engineering mode using your actual saved project database and verified Virya CleanTech formulas.',
  };
}

export async function generateChatReply(params: {
  user: AuthUser;
  userMessage: string;
  boundProjectId?: string | null;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  attachmentSummary?: string;
}): Promise<{ reply: string; mode: string; contextUsed: string }> {
  const ctx = await buildChatContext(params.user, params.boundProjectId);
  const aiStatus = getAiStatus();
  const contextLabel = ctx.boundProject
    ? `Project: ${String(ctx.boundProject.title)} (${String(ctx.boundProject.moduleType)})`
    : `Portfolio (${ctx.portfolioSummary.totalProjects} saved projects)`;

  const systemPrompt = `You are Solariq AI, Virya Tech's Solar Intelligence Analyst.
Rules:
1. NEVER fabricate analysis figures, subsidies, satellite measurements, or policy guarantees.
2. Only cite numbers present in the provided User & Project JSON context or verified Virya CleanTech assumptions (1,450 kWh/kWp/yr India baseline, 5%/yr default tariff escalation, 0.7%/yr degradation, PM Surya Ghar ₹30k/₹60k/₹78k residential DBT, Commercial Section 32 40% Accelerated Depreciation).
3. If data is missing or unverified (e.g., roof structural integrity, live utility tariff confirmation, seasonal shading), state that explicitly.
4. Be concise, quantitative, and clear for residential or commercial stakeholders. Use ₹ (INR) formatting.

Context JSON:
${JSON.stringify(ctx).slice(0, 14000)}
${params.attachmentSummary ? `\nAttached Document Summary:\n${params.attachmentSummary.slice(0, 3000)}` : ''}`;

  // Try OpenAI if configured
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
            { role: 'system', content: systemPrompt },
            ...params.history.slice(-10),
            { role: 'user', content: params.userMessage },
          ],
        }),
        signal: AbortSignal.timeout(25000),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (text) return { reply: text, mode: `openai:${config.ai.openaiModel}`, contextUsed: contextLabel };
      }
    } catch {
      // Fall through to deterministic grounded reply with notice
    }
  }

  // Try Gemini if configured
  if (config.ai.provider === 'gemini' && config.ai.geminiApiKey) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        config.ai.geminiModel,
      )}:generateContent?key=${encodeURIComponent(config.ai.geminiApiKey)}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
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
        if (text) return { reply: text, mode: `gemini:${config.ai.geminiModel}`, contextUsed: contextLabel };
      }
    } catch {
      // Fall through to deterministic grounded reply
    }
  }

  // Deterministic grounded engineering reply (never fabricates)
  const reply = buildDeterministicReply(params.userMessage, ctx, aiStatus.configured, params.attachmentSummary);
  return {
    reply,
    mode: 'deterministic-grounding',
    contextUsed: contextLabel,
  };
}

function fmtInr(n: unknown): string {
  const num = Number(n || 0);
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

function buildDeterministicReply(
  question: string,
  ctx: ChatContextPayload,
  llmConfiguredButFailed: boolean,
  attachmentSummary?: string,
): string {
  const q = question.toLowerCase();
  const project = ctx.boundProject;
  const headerNotice = llmConfiguredButFailed
    ? '_Note: Live LLM provider request failed; responding from grounded Solariq database & engineering engine._\n\n'
    : '_Grounded Engineering Mode (no external LLM API key configured — all numbers below come directly from your saved database records and Virya CleanTech formulas)._\n\n';

  if (attachmentSummary && /upload|bill|boq|document|extract|file/i.test(q)) {
    return `${headerNotice}**Uploaded Document Summary:**\n${attachmentSummary}\n\nNote: Extracted fields should always be reviewed and confirmed before running final ROI or BOQ calculations.`;
  }

  // Scheme / subsidy inquiry
  if (/subsidy|scheme|surya\s*ghar|depreciation|policy|incentive|discom|tariff/i.test(q)) {
    const stateKey = (project?.stateKey as string) || ctx.userProfile.stateDiscom || 'karnataka-bescom';
    const discom = DISCOM_TARIFFS[stateKey] || DISCOM_TARIFFS['karnataka-bescom'];
    return `${headerNotice}**Verified Scheme & Tariff Reference (${discom.state} — ${discom.discom}):**
- **Residential Central Subsidy:** ${discom.govtScheme.centralScheme} (₹30,000 for 1 kW, ₹60,000 for 2 kW, ₹78,000 max for 3+ kW; requires grid-connected residential meter and ALMM DCR modules).
- **State Policy:** ${discom.govtScheme.stateSchemeName} — ${discom.govtScheme.schemeSummary}
- **Commercial Tax Shield:** ${discom.govtScheme.commercialIncentive}
- **Baseline Reference Tariffs:** Residential ~₹${discom.residentialAvgKwh}/kWh | Commercial ~₹${discom.commercialAvgKwh}/kWh | Industrial ~₹${discom.industrialAvgKwh}/kWh.
- **Verification Date:** ${discom.govtScheme.verifiedDate} (${discom.govtScheme.verificationNote})`;
  }

  // If a specific project is bound
  if (project) {
    const res = (project.summaryResult || {}) as Record<string, unknown>;
    const inp = (project.inputs || {}) as Record<string, unknown>;
    const moduleType = String(project.moduleType);

    if (/boq|equipment|panel|inverter|battery|storage/i.test(q)) {
      const boqList = (Array.isArray(res.generatedBoq) ? res.generatedBoq : res.boq) as
        | Array<{ item: string; specification: string; quantity: string }>
        | undefined;
      if (boqList && boqList.length > 0) {
        const lines = boqList.map((b) => `- **${b.item}**: ${b.quantity} (${b.specification})`).join('\n');
        return `${headerNotice}**BOQ & Equipment Summary for "${project.title}":**\n${lines}`;
      }
    }

    if (/roof|space|area|satellite|footprint|polygon/i.test(q)) {
      if (moduleType === 'satellite') {
        return `${headerNotice}**Satellite Space Analysis for "${project.title}":**
- **Rooftop Gross Area:** ${res.rooftopGrossAreaSqm ?? 0} m²
- **Open-Space Gross Area:** ${res.openSpaceGrossAreaSqm ?? 0} m²
- **Estimated Usable Area:** ${res.usableAreaSqm ?? 0} m²
- **Estimated Solar Capacity:** ${res.estimatedCapacityKw ?? project.systemCapacityKw} kWp (${res.panelCount ?? 0} panels)
- **Important Limitation:** Satellite & OpenStreetMap footprints provide 2D horizontal estimates only; roof structural load, shading, and electrical feasibility are not verified by imagery alone.`;
      }
      return `${headerNotice}**Site & Roof Metrics for "${project.title}":**
- **Usable Rooftop Area:** ${inp.usableRooftopAreaSqm ?? res.availableUsableRoofSqm ?? 'N/A'} m²
- **Open Space Usable Area:** ${inp.openSpaceUsableAreaSqm ?? 'N/A'} m²
- **Recommended Capacity:** ${project.systemCapacityKw} kWp`;
    }

    if (/roi|payback|saving|cost|investment|20|projection|cash|irr|npv/i.test(q)) {
      return `${headerNotice}**Financial & ROI Breakdown for "${project.title}" (${moduleType.toUpperCase()}):**
- **Recommended System Size:** ${project.systemCapacityKw} kWp
- **Estimated Annual Generation (Yr 1):** ${Math.round(Number(project.annualGenerationKwh || 0)).toLocaleString('en-IN')} kWh
- **Net Investment (after verified subsidy/tax shield):** ${fmtInr(project.netInvestmentInr)}
- **Year 1 Net Savings:** ${fmtInr(project.annualSavingsInr)}/year
- **Payback Period:** ${project.paybackYears} years (Break-even Year: ${res.breakEvenYear ?? 'See 20-year table'})
- **Simple Year-1 ROI:** ${project.roiPct}%${res.irrPct ? ` | **20-Year IRR:** ${res.irrPct}%` : ''}${res.lifetimeNetSavingsInr ? ` | **20-Year Net Savings:** ${fmtInr(res.lifetimeNetSavingsInr)}` : ''}`;
    }

    return `${headerNotice}**Bound Project Overview — "${project.title}" (${moduleType}):**
- **Customer / Location:** ${project.customerName || 'N/A'} — ${project.location || 'N/A'}
- **Capacity:** ${project.systemCapacityKw} kWp | **Yr-1 Generation:** ${Math.round(Number(project.annualGenerationKwh || 0)).toLocaleString('en-IN')} kWh
- **Net Investment:** ${fmtInr(project.netInvestmentInr)} | **Yr-1 Net Savings:** ${fmtInr(project.annualSavingsInr)}
- **Payback:** ${project.paybackYears} yrs | **Simple ROI:** ${project.roiPct}%

Ask me specifically about **ROI & payback**, **20-year projection**, **BOQ equipment**, **rooftop/space sizing**, or **government subsidies** for this project.`;
  }

  // Quick bill / kW sizing estimator from question text (works seamlessly in multi-turn follow-ups)
  const kwMatch = q.match(/(\d+(?:\.\d+)?)\s*(?:kw|kwp)\b/i);
  const billMatch = q.match(/(?:bill|rs\.?|inr|₹)\s*(\d{3,6})/i) || q.match(/(\d{3,6})\s*(?:rs|inr|rupees|\/mo|per\s*month)\b/i);
  const unitsMatch = q.match(/(\d{2,5})\s*(?:units?|kwh)\b/i);
  if (!project && (kwMatch || billMatch || unitsMatch)) {
    const stateKey = ctx.userProfile.stateDiscom || 'karnataka-bescom';
    const discom = DISCOM_TARIFFS[stateKey] || DISCOM_TARIFFS['karnataka-bescom'];
    const customKw = kwMatch ? Number(kwMatch[1]) : undefined;
    const monthlyBill = billMatch ? Number(billMatch[1]) : undefined;
    const monthlyUnits = unitsMatch ? Number(unitsMatch[1]) : monthlyBill ? Math.round(monthlyBill / discom.residentialAvgKwh) : (customKw ? Math.round(customKw * 120) : 350);
    const est = calculateResidentialSolar({
      customerName: ctx.userProfile.name,
      email: 'chat@solariq.local',
      discomKey: stateKey,
      city: ctx.userProfile.city || 'Bengaluru',
      propertyType: 'independent-house',
      connectionType: 'single-phase',
      monthlyUnitsKwh: monthlyUnits || 350,
      monthlyBillInr: monthlyBill ?? Math.round((monthlyUnits || 350) * discom.residentialAvgKwh),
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
    return `${headerNotice}**Quick Solar & Bill Calculation (${discom.state} — ${discom.discom}):**
- **Estimated System Size:** ${est.recommendedSystemSizeKw} kWp (${est.panelCount} × ${est.panelTech.wattageWp}Wp TOPCon panels, ~${est.requiredPanelAreaSqm} m² roof needed)
- **Monthly / Yr-1 Generation:** ~${est.monthlyGenerationAvgKwh} kWh/mo (${est.annualGenerationYear1Kwh.toLocaleString('en-IN')} kWh/yr)
- **Gross Capex:** ${fmtInr(est.grossInstallationCostInr)} | **PM Surya Ghar Subsidy:** ${fmtInr(est.subsidy.totalSubsidyInr)}
- **Net Investment:** ${fmtInr(est.netInstallationCostInr)}
- **Year-1 Net Savings:** ${fmtInr(est.year1NetSavingsInr)}/yr | **Payback:** ${est.simplePaybackYears} yrs | **20-Yr Net Savings:** ${fmtInr(est.lifetimeNetSavingsInr)}`;
  }

  // Panel technology / BESS / O&M comparison
  if (/panel|topcon|mono|cigs|battery|bess|degrad|warranty|lifespan|o&m|maintenance/i.test(q) && !project) {
    const techs = Object.values(PANEL_TECHNOLOGIES)
      .map((t) => `- **${t.name}**: ${t.wattageWp}Wp • ${t.efficiencyPct}% eff. • ~${t.areaPerKwSqm} m²/kWp • ₹${t.defaultCostPerKwInr.toLocaleString('en-IN')}/kW`)
      .join('\n');
    return `${headerNotice}**Virya CleanTech PV Technology & Lifecycle Reference:**
${techs}
- **Standard Assumptions:** 0.7%/yr PV degradation, 25-year panel performance warranty, 10-year inverter lifecycle, ₹650–₹800/kW/yr O&M baseline.`;
  }

  // Portfolio-level response when no specific project is selected
  if (ctx.portfolioSummary.totalProjects > 0) {
    const list = ctx.portfolioSummary.projects
      .slice(0, 6)
      .map(
        (p) =>
          `- **${p.title}** (${p.moduleType}): ${p.capacityKw} kWp • Net Savings ${fmtInr(p.annualSavingsInr)}/yr • Payback ${p.paybackYears} yrs`,
      )
      .join('\n');
    return `${headerNotice}You have **${ctx.portfolioSummary.totalProjects} saved analysis project(s)** in Solariq:\n${list}\n\nYou can select any project from the **Context Project** dropdown above, or ask me directly like _"Calculate 5 kW solar for a ₹4500 monthly bill"_ or _"Compare TOPCon vs Mono-PERC panels"_.`;
  }

  return `${headerNotice}You do not have any saved solar analyses yet. Run a **Residential Solar ROI**, **Commercial & BOQ Analysis**, or **Satellite Solar Intelligence** workflow first, or ask me about **PM Surya Ghar subsidies**, **Commercial 40% Accelerated Depreciation**, **DISCOM tariffs across 15 Indian states**, or **panel sizing formulas**.`;
}
