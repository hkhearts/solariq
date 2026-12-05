import { config } from '../config.js';
import { DISCOM_TARIFFS } from '../../../shared/solarEngine.js';
import type { AuthUser } from '../middleware/auth.js';
import type { ChatHistoryTurn, ChatIntent, ConversationContext } from '../types/chat.js';
import { detectChatIntent } from './nlpIntentDetector.js';
import {
  calculateSolarEstimate,
  extractNumericInputsFromMessage,
  formatCalculationComparison,
  formatCalculationResponse,
} from './solarCalcService.js';
import {
  discoverDatasetMetadata,
  loadUnifiedSolarDataset,
  type NormalizedSolarProject,
  type ProjectModuleType,
  type UnifiedSolarDataset,
} from './solarDataService.js';

export type { ConversationContext } from '../types/chat.js';

const SYSTEM_PROMPT_TEMPLATE = `You are Virya Tech Solar Assistant, a friendly, conversational, NLP-aware solar intelligence assistant inside Solar IQ.

Your primary responsibility is to help users naturally across general conversation, solar domain education, solar savings/capacity calculations, rooftop feasibility, and Virya Tech's three connected solar projects (Residential Solar ROI, Commercial BOQ & Storage, Satellite Geospatial Intelligence).

CONVERSATION RULES:
- Respond naturally to greetings (Hi, Hello, Good morning/afternoon/evening/night), thank-you messages, short confirmations (Yes, No, Okay, Tell me more, Show me), and farewells.
- Understand Tamil-English mixed expressions, but reply cleanly in English unless asked otherwise.
- Resolve pronouns (it, its, that, both, compare them) from conversation context.
- Never repeat the same clarifying prompt back-to-back or dump unsolicited reports on short messages.
- Only cite numeric metrics directly from the connected Virya Tech data or backend calculation results. Never invent metrics.
- Politely redirect completely unrelated non-solar questions (cricket scores, movies, stock prices, general coding) while answering solar feasibility questions about hospitals, schools, malls, or stadiums.
- Return ONE cohesive conversational reply per user turn.`;

export function getAiStatus(): {
  configured: boolean;
  provider: string;
  model?: string;
  note: string;
} {
  if (config.ai.provider === 'openai' && config.ai.openaiApiKey) {
    return {
      configured: true,
      provider: 'openai',
      model: config.ai.openaiModel,
      note: `Connected to OpenAI (${config.ai.openaiModel}) + Virya Tech hybrid NLP, calculation engine & Redis/Supabase context.`,
    };
  }
  if (config.ai.provider === 'gemini' && config.ai.geminiApiKey) {
    return {
      configured: true,
      provider: 'gemini',
      model: config.ai.geminiModel,
      note: `Connected to Gemini (${config.ai.geminiModel}) + Virya Tech hybrid NLP, calculation engine & Redis/Supabase context.`,
    };
  }
  return {
    configured: false,
    provider: 'virya-nlp-assistant',
    note: 'Hybrid NLP conversational engine with live 3-project retrieval, backend solar calculator & Redis/Supabase session state.',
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
  if (h >= 17 && h < 21) return 'Good evening!';
  return 'Good night! 🌙';
}

function buildConversationalFastReply(
  intent: ChatIntent,
  normalizedText: string,
  prevContext: ConversationContext,
  clientHour?: number,
): { reply: string; nextContext: ConversationContext; needsDb?: boolean } | null {
  const q = normalizedText.toLowerCase().replace(/[!?.]+$/g, '').trim();
  const nextCtx: ConversationContext = { ...prevContext, currentIntent: intent };

  if (intent === 'greeting') {
    if (/^(good\s*morning|gm)$/i.test(q)) {
      return {
        reply: "Good morning! ☀️ Hope you're having a great day. How can I help you with your solar projects?",
        nextContext: { ...nextCtx, pendingClarification: null },
      };
    }
    if (/^(good\s*afternoon|ga)$/i.test(q)) {
      return {
        reply: 'Good afternoon! How can I assist you today?',
        nextContext: { ...nextCtx, pendingClarification: null },
      };
    }
    if (/^(good\s*evening|ge)$/i.test(q)) {
      return {
        reply: 'Good evening! How can I help you today?',
        nextContext: { ...nextCtx, pendingClarification: null },
      };
    }
    if (/^hello(\s+there|\s+bot|\s+assistant)?$/i.test(q)) {
      return {
        reply: 'Hello! Nice to see you. What would you like to explore today?',
        nextContext: { ...nextCtx, pendingClarification: null },
      };
    }
    if (/^greetings?$/i.test(q)) {
      return {
        reply: `${getTimeOfDayGreeting(clientHour)} Welcome to Virya Tech. How can I help you today?`,
        nextContext: { ...nextCtx, pendingClarification: null },
      };
    }
    return {
      reply: 'Hi! 👋 Welcome to Virya Tech. How can I help you today?',
      nextContext: { ...nextCtx, pendingClarification: null },
    };
  }

  if (intent === 'farewell') {
    if (/^(good\s*night|gn)$/i.test(q)) {
      return {
        reply: 'Good night! 🌙 Have a wonderful rest.',
        nextContext: { ...nextCtx, pendingClarification: null },
      };
    }
    return {
      reply: 'Goodbye! Have a great day!',
      nextContext: { ...nextCtx, pendingClarification: null },
    };
  }

  if (intent === 'gratitude') {
    return {
      reply: "You're welcome! Happy to help.",
      nextContext: nextCtx,
    };
  }

  if (intent === 'general_conversation') {
    if (/^(how are you|how's it going|whats up|what's up|how r u|how are you doing)$/i.test(q)) {
      return {
        reply: "I'm doing great! Ready to help you explore solar information and your project data.",
        nextContext: nextCtx,
      };
    }
    return {
      reply: `${getTimeOfDayGreeting(clientHour)} I'm **Virya Tech Solar Assistant**. I can help you explore solar energy concepts, inspect metrics across your Residential, Commercial, and Satellite solar projects, compare installations, and calculate generation or bill savings.`,
      nextContext: { ...nextCtx, pendingOffer: 'explore_solar_or_projects' },
    };
  }

  if (intent === 'out_of_scope') {
    return {
      reply:
        "I'm Virya Tech's Solar Assistant, so I can help with solar-related questions, rooftop feasibility, savings estimates, and your Virya Tech project data. Is there anything about solar energy you'd like to explore?",
      nextContext: nextCtx,
    };
  }

  if (intent === 'unavailable_telemetry') {
    return {
      reply:
        "I couldn't find live real-time telemetry (such as instantaneous voltage, string current, or weather sensors) in the connected Virya Tech datasets.\n\nOur datasets store **project capacities (kWp)**, **estimated generation & consumption (kWh/yr)**, **rooftop & open-space areas (m²)**, **panel counts**, **financial ROI/payback (₹)**, and **OCR document records**. Would you like to explore any of those instead?",
      nextContext: { ...nextCtx, pendingOffer: 'explain_or_retrieve_metrics' },
    };
  }

  if (intent === 'platform_info') {
    return {
      reply: `**Solar IQ** is Virya Tech's solar intelligence platform. It helps users explore solar projects, rooftop information, available metrics, and solar-related insights.

Our connected datasets bring together information across three integrated workflows — **Residential Solar ROI**, **Commercial BOQ & Storage**, and **Satellite Geospatial Intelligence** — plus uploaded OCR electricity bills and equipment records.

You can ask me about your project details, available metrics, rooftop installations, solar generation, or savings calculations.`,
      nextContext: {
        ...nextCtx,
        lastTopic: 'platform_info',
        pendingOffer: 'explore_solar_or_projects',
        pendingClarification: null,
      },
    };
  }

  // Acknowledgement ("Yes", "No", "Okay", "Sure") when it does NOT need DB directly
  if (intent === 'acknowledgement') {
    const isNo = /^(no|nope|nah|not now|no thanks|skip|cancel)$/i.test(q);
    if (isNo) {
      return {
        reply: 'No problem at all! Let me know whenever you want to check solar concepts, project records, or savings estimates.',
        nextContext: { ...nextCtx, pendingOffer: null, pendingClarification: null },
      };
    }

    // Positive reply ("Yes", "Sure", "Okay") resolved dynamically against conversation state!
    if (prevContext.pendingOffer === 'retrieve_capacity_records') {
      return { reply: '', nextContext: nextCtx, needsDb: true };
    }
    if (prevContext.pendingOffer === 'refine_calculation_with_tariff' && prevContext.lastCalcResult) {
      return {
        reply: `Please share your electricity tariff in ₹ per unit (e.g., *"My tariff is ₹8"*), and I'll recalculate savings for your **${prevContext.lastCalcResult.capacityKw} kW** system.`,
        nextContext: { ...nextCtx, pendingClarification: 'tariff_per_kwh' },
      };
    }
    if (prevContext.pendingOffer === 'estimate_facility_capacity') {
      return {
        reply: `Great! Share the approximate roof or canopy area (for example, *"15,000 sq ft"* or *"2,500 sq m"*), and I'll calculate panel counts, capacity in kWp, and expected generation for your ${prevContext.lastFacilityTopic || 'site'}.`,
        nextContext: { ...nextCtx, pendingClarification: 'facility_area' },
      };
    }
    if (prevContext.pendingOffer === 'explain_or_retrieve_metrics' || prevContext.lastTopic === 'metrics_discovery') {
      return {
        reply:
          'Sure! Which metric would you like me to explain or retrieve first? For example: **solar capacity**, **energy generation**, **rooftop data**, or **financial savings**.',
        nextContext: { ...nextCtx, pendingOffer: 'explain_specific_metric', pendingClarification: 'choose_metric' },
      };
    }
    if (/^(ok|okay|alright|got it|cool|nice|great|awesome|understood|makes sense|noted|oh really|interesting|super)$/i.test(q)) {
      const ackVariants: Record<string, string> = {
        cool: "Glad that helps! Feel free to ask about any specific project, tariff calculation, or solar concept.",
        great: "Awesome — let me know what you'd like to look at next!",
        awesome: "Anytime! Ask me about your projects, rooftop data, or solar savings whenever you're ready.",
        nice: "Happy to help! Would you like to explore our project metrics or test a system size?",
        understood: "Great — feel free to jump to calculations, comparisons, or specific project questions anytime.",
        'makes sense': "Glad it's clear! Want to try plugging in a system size or checking our live projects next?",
        interesting: "It really is! Would you like to see real numbers from your Solar IQ projects or try a custom estimate?",
      };
      return {
        reply: ackVariants[q] || "Alright! Let me know what you'd like to explore next — a solar concept, project metrics, or a savings calculation.",
        nextContext: { ...nextCtx, pendingClarification: null },
      };
    }
    // Generic "Yes" with active topic -> guide gracefully instead of repeating a canned report prompt
    if (prevContext.lastTopic === 'solar_knowledge') {
      return {
        reply: 'Would you like to check how that applies to your saved **Virya Tech projects**, or run a **custom solar calculation** with your own capacity or bill?',
        nextContext: { ...nextCtx, pendingOffer: 'explore_solar_or_projects' },
      };
    }
    return {
      reply: "Sure! Tell me what you'd like to look into — for instance, **our three projects**, **available metrics**, or **calculating solar savings**.",
      nextContext: { ...nextCtx, pendingOffer: 'explore_solar_or_projects' },
    };
  }

  return null;
}

function answerSolarKnowledge(normalizedText: string): { reply: string; concept: string; offerCapacityLookup?: boolean } | null {
  const q = normalizedText.toLowerCase();

  if (/\b(difference between kw and kwh|kw vs kwh|kw and kwh)\b/i.test(q)) {
    return {
      concept: 'kw_vs_kwh',
      reply: `**kW vs kWh:**
- **kW (Kilowatt) / kWp (Kilowatt-peak)** measures **power capacity** — the maximum rated output of solar panels under standard test conditions (for example, a 10 kW rooftop plant).
- **kWh (Kilowatt-hour)** measures **energy** — the actual electricity generated or consumed over time (a 10 kW system generating for ~4 peak hours yields ~40 kWh in a day).`,
    };
  }
  if (/\b(solar capacity)\b/i.test(q) && !/\b(our|total|highest|show|recorded)\b/i.test(q)) {
    return {
      concept: 'solar_capacity',
      offerCapacityLookup: true,
      reply: `**Solar capacity** represents the maximum rated power output of a solar installation under standard test conditions, typically measured in **kW (or kWp)** and **MW** for utility or large commercial plants.

I can also retrieve the actual recorded solar capacity across our project datasets — just say **"Show me"** if you'd like to see it.`,
    };
  }
  if (/\b(what is solar energy|how does solar energy work|how do solar panels work|photovoltaic|solar cell)\b/i.test(q)) {
    return {
      concept: 'photovoltaic_energy',
      reply: `**Solar Energy & Photovoltaic (PV) Systems:**
Solar energy converts sunlight directly into electricity through **photovoltaic (PV) cells** made of silicon semiconductors:
- **Solar Panels:** Sunlight excites electrons inside the PV cells to produce **DC (Direct Current)** electricity.
- **Solar Inverter:** Converts DC into grid-synchronized **AC (Alternating Current)** electricity to power loads or export surplus daytime power via **net metering**.`,
    };
  }
  if (/\b(explain rooftop solar|what is rooftop solar|how does rooftop solar work|ground[-\s]?mounted)\b/i.test(q)) {
    return {
      concept: 'rooftop_and_mounting',
      reply: `**Rooftop & Ground-Mounted Solar:**
- **Rooftop Solar** uses residential RCC roofs or commercial metal sheds to generate power right where it is consumed (~**8–10 m² of shadow-free area per kWp**).
- **Ground-Mounted Solar** installs arrays on open land or elevated carports for commercial/industrial scale when roof space is limited.
- **Bi-directional Net Metering** credits surplus daytime generation against evening grid consumption.`,
    };
  }
  if (/\b(inverter)\b/i.test(q) && !/\b(asset|sungrow|sma|our projects)\b/i.test(q)) {
    return {
      concept: 'solar_inverter',
      reply: `**How a Solar Inverter Works:**
- **DC-to-AC Conversion:** Turns variable solar DC output into clean 50 Hz AC power matching the utility grid.
- **MPPT (Maximum Power Point Tracking):** Dynamically adjusts electrical load to harvest maximum energy as sunlight or temperature shifts.
- **Grid Protection:** Provides anti-islanding shutoff during utility outages (or seamless backup switchover on hybrid/battery inverters).`,
    };
  }
  if (/\b(on[-\s]?grid|off[-\s]?grid|hybrid solar|battery storage|bess)\b/i.test(q)) {
    return {
      concept: 'grid_hybrid_storage',
      reply: `**On-Grid vs Off-Grid vs Hybrid Solar + Battery Storage:**
- **On-Grid (Grid-Tied):** Synchronizes with the DISCOM grid, exports surplus daytime energy via net metering, and has the lowest cost & fastest payback (shuts off during grid outages for safety).
- **Off-Grid:** Runs independently using battery storage without a utility connection, ideal for remote locations.
- **Hybrid + BESS:** Combines grid net metering with lithium/LFP battery backup so critical loads stay powered during blackouts or peak ToD tariffs.`,
    };
  }
  if (/\b(irradiance|solar radiation|peak sun hours)\b/i.test(q)) {
    return {
      concept: 'irradiance_psh',
      reply: `**Solar Irradiance & Peak Sun Hours (PSH):**
- **Solar Irradiance (W/m²)** is instantaneous sunlight power hitting a surface.
- **Peak Sun Hours (PSH)** converts a day's total solar radiation into equivalent hours at 1,000 W/m² — typically **4.5 to 5.8 hrs/day** across Indian states (~1,400–1,600 kWh/kWp/year).`,
    };
  }
  if (/\b(net metering|panel efficiency|degradation|solar maintenance|electricity tariff|solar financial)\b/i.test(q)) {
    return {
      concept: 'efficiency_net_metering',
      reply: `**Solar Efficiency, Maintenance, Net Metering & Financials:**
- **Panel Efficiency (~20–23%):** Share of sunlight converted into electrical power by modern Mono-PERC / TOPCon modules.
- **Degradation & Maintenance:** Panels typically lose only ~**0.5–0.7% output/year** over 25 years and mainly need periodic water cleaning and annual inverter checks.
- **Net Metering & Tariffs:** Surplus daytime units exported to the grid offset higher commercial/residential tariff slabs, shortening payback to ~3–5 years.`,
    };
  }
  if (/\b(bifacial|topcon|mono\s*perc|monocrystalline|panel types|which panel)\b/i.test(q)) {
    return {
      concept: 'panel_technologies',
      reply: `**Solar Panel Technologies (Mono-PERC vs TOPCon vs Bifacial):**
- **Mono-PERC (~20–21.5% eff.):** Reliable cost-effective baseline for standard residential and commercial rooftops.
- **N-Type TOPCon (~22–23.2% eff.):** Better high-temperature coefficient, lower annual degradation (~0.4%/yr), and stronger low-light yield.
- **Bifacial Modules:** Harvest sunlight on both front and rear surfaces (especially effective on elevated white-painted RCC roofs, carports, and open ground — adding +5–12% albedo gain).`,
    };
  }
  if (/\b(lcoe|payback period|roi|npv|levelized)\b/i.test(q)) {
    return {
      concept: 'financial_concepts',
      reply: `**Solar Financial Metrics (Payback, ROI & LCOE):**
- **Simple Payback Period:** Net installation cost ÷ Year-1 bill savings (typically **3–5 years** in India after PM Surya Ghar subsidy or Commercial Accelerated Depreciation).
- **LCOE (Levelized Cost of Energy):** Lifetime cost ÷ 25-year cumulative kWh generated (usually **₹2.2–₹3.5/kWh**, much cheaper than ₹7–₹11/kWh grid tariffs).`,
    };
  }
  if (/\b(clean|cleaning|maintenance|wash)\b/i.test(q)) {
    return {
      concept: 'maintenance_cleaning',
      reply: `**Solar Panel Cleaning & Preventive Maintenance:**
- **Cleaning:** Rinse panels every **15–30 days** (more frequently in dusty industrial zones) using soft brushes/demineralized water during early morning or evening so thermal shock doesn't occur.
- **Checks:** Inspect MC4 connectors, AC/DC isolator surge arresters, earthing continuity, and inverter firmware every 6–12 months (which Solar IQ Super Admin tracks per asset).`,
    };
  }
  if (/\b(co2|carbon|environment|trees|emission)\b/i.test(q)) {
    return {
      concept: 'carbon_impact',
      reply: `**Solar Environmental Impact:**
Every **1 kWp** of rooftop solar in India (~1,450 kWh/yr) avoids approximately **1.19 tonnes of CO₂ emissions per year** (based on India's CEA ~0.82 kg CO₂/kWh grid factor) — roughly equivalent to planting ~53 mature trees annually.`,
    };
  }
  return null;
}

function handleFacilityFeasibility(
  normalizedText: string,
  prevContext: ConversationContext,
  stateDiscomKey: string,
): { reply: string; nextContext: ConversationContext; contextUsed: string } {
  const q = normalizedText.toLowerCase();
  const discom = DISCOM_TARIFFS[stateDiscomKey] || DISCOM_TARIFFS['karnataka-bescom'];
  const history = [...(prevContext.facilityHistory || [])];

  const detectFacility = (): string | null => {
    if (/\bcricket\s*stadium\b/i.test(q)) return 'cricket stadium';
    if (/\bfootball\s*stadium\b/i.test(q)) return 'football stadium';
    if (/\bstadium\b/i.test(q)) return 'stadium';
    if (/\bhospital\b/i.test(q)) return 'hospital';
    if (/\bschool|college|university|campus\b/i.test(q)) return 'school / educational campus';
    if (/\bshopping\s*mall|mall\b/i.test(q)) return 'shopping mall';
    if (/\bfactory|warehouse|industrial\b/i.test(q)) return 'factory / industrial warehouse';
    if (/\bairport\b/i.test(q)) return 'airport terminal & parking';
    return null;
  };

  const detected = detectFacility();
  if (detected && !history.includes(detected)) history.push(detected);
  const currentFacility = detected || prevContext.lastFacilityTopic || 'facility';

  const nextCtx: ConversationContext = {
    ...prevContext,
    currentIntent: 'rooftop_feasibility',
    lastTopic: 'feasibility',
    lastFacilityTopic: currentFacility,
    facilityHistory: history,
    pendingOffer: 'estimate_facility_capacity',
    pendingClarification: null,
  };

  // Follow-up comparison between two mentioned facilities (e.g. "Which is more suitable?" after cricket & football stadiums)
  if (/\b(which is more suitable|which is better|compare|more feasible)\b/i.test(q) && history.length >= 2) {
    const [f1, f2] = history.slice(-2);
    return {
      reply: `Comparing solar suitability between a **${f1}** and a **${f2}**:

- **Usable Canopy & Orientation:** Closed or semi-cantilevered spectator stand roofs on modern **football stadiums** often form flatter, uniform ring canopies with slightly simpler string layout, whereas **cricket stadiums** typically offer huge total circumferential stand roof + pavilion area plus adjacent parking lots.
- **Load Profile Fit:** **Football stadiums** frequently run floodlit evening matches (benefiting from battery/hybrid storage or net metering), while **cricket day matches** and daily facility loads align closely with daytime solar generation.
- **Key Verdict:** Suitability mainly depends on **structural truss load margin**, **usable shadow-free canopy area (m²)**, and **anti-glare module coating** for players and broadcast cameras.

If you share the roof/canopy area of either stadium, I can estimate the installable kWp / MWp capacity right away.`,
      nextContext: nextCtx,
      contextUsed: `Facility Comparison (${f1} vs ${f2})`,
    };
  }

  // Follow-up asking "How much capacity can I install?" inside facility feasibility thread
  if (/\b(how much capacity|what capacity|how many kw|how many mw|size can)\b/i.test(q)) {
    const areaCheck = extractNumericInputsFromMessage(normalizedText);
    if (areaCheck.extracted.rooftopAreaSqm) {
      const est = calculateSolarEstimate({ ...areaCheck.extracted, category: 'commercial' }, stateDiscomKey);
      return {
        reply: `${formatCalculationResponse(areaCheck.extracted, est, areaCheck.extracted.rooftopAreaSqft ? 'rooftop' : 'full')}\n\n_Sized for commercial rooftop/canopy guidelines on your **${currentFacility}** (~9–10 m²/kWp)._`,
        nextContext: { ...nextCtx, calcInputs: areaCheck.extracted, lastCalcResult: est },
        contextUsed: `Facility Capacity Estimate (${currentFacility})`,
      };
    }

    return {
      reply: `Installable solar capacity for a **${currentFacility}** depends directly on its **usable, shadow-free roof or canopy area** (typically **~9–10 m² or ~100 sq.ft per kWp**):
- **Small / Community facility (~2,000 m² / ~21,500 sq.ft canopy):** ~**200 kWp**
- **Mid-size stadium / large campus (~10,000 m² / ~107,600 sq.ft canopy):** ~**1 MWp (1,000 kWp)** (~${fmtNum(Math.round(1000 * discom.solarIrradianceHours * 0.78 * 365))} kWh/yr in ${discom.state})
- **Major international stadium (~20,000–30,000 m² canopy + carports):** ~**2–3 MWp**

Share your approximate available roof/canopy area (in sq.ft or m²), and I will compute exact panel quantity, kWp capacity, generation, and savings!`,
      nextContext: nextCtx,
      contextUsed: `Facility Capacity Guidance (${currentFacility})`,
    };
  }

  // Specific facility feasibility explanations
  if (currentFacility.includes('stadium')) {
    return {
      reply: `Yes — **solar panels can definitely be installed on a ${currentFacility}**! Large stadiums routinely mount PV arrays across spectator stand canopies, pavilion roofs, and open parking carports (worldwide benchmarks generate hundreds of kW to multi-MW scale).

Key feasibility factors include:
- **Structural Truss Load & Wind Uplift:** Lightweight/standard rails engineered for high wind zones (~15–20 kg/m² added load).
- **Anti-Glare Modules:** Low-reflectance glass prevents glare for players and broadcast cameras.
- **Load Matching & BESS:** Daytime HVAC/office loads consume solar directly, while net metering or battery storage supports high-draw evening floodlights.

Tell me the approximate canopy/roof area (in sq.ft or m²) if you'd like me to estimate the kWp capacity and savings!`,
      nextContext: nextCtx,
      contextUsed: `Solar Feasibility (${currentFacility})`,
    };
  }

  if (currentFacility === 'hospital') {
    return {
      reply: `Yes — **hospitals are ideal candidates for commercial/hybrid rooftop solar**. Since hospitals operate 24/7 with high daytime HVAC, imaging, lighting, and ICU loads at commercial electricity tariffs (~₹${discom.commercialAvgKwh}/kWh), solar directly reduces daytime utility bills, while **hybrid inverter + BESS** pairing reinforces diesel backup for critical circuits.\n\nShare your usable hospital roof area or monthly electricity bill to estimate sizing and payback.`,
      nextContext: nextCtx,
      contextUsed: 'Solar Feasibility (hospital)',
    };
  }

  if (currentFacility === 'shopping mall') {
    return {
      reply: `For a **shopping mall**, the best setup is usually a **Commercial Grid-Tied Rooftop PV + Solar Carport** (100 kWp to 1+ MWp depending on roof slab & parking deck area), optionally paired with ToD battery storage. Malls have peak air-conditioning & lighting demand during sunny afternoon hours — achieving ~**3.5–4.5 year payback** with Section 32 **40% Accelerated Depreciation** tax benefits.\n\nShare your mall roof area or monthly bill and I can estimate exact capacity & savings.`,
      nextContext: nextCtx,
      contextUsed: 'Solar Feasibility (shopping mall)',
    };
  }

  if (currentFacility.includes('school') || currentFacility.includes('campus')) {
    return {
      reply: `**Solar power works very well for schools and campuses** because classes, labs, fans/ACs, and computer rooms run primarily during **peak sunlight hours (9 AM – 4 PM)** — directly offsetting high institutional electricity tariffs while also serving as a live clean-energy lab.\n\nShare the school's roof area or monthly bill if you'd like a system sizing estimate.`,
      nextContext: nextCtx,
      contextUsed: 'Solar Feasibility (educational campus)',
    };
  }

  return {
    reply: `Yes — solar installation is feasible on a **${currentFacility}** depending on shadow-free roof area, structural load bearing, local DISCOM net metering, and daytime electricity load. Share the usable area or monthly electricity bill if you'd like me to calculate a tailored estimate!`,
    nextContext: nextCtx,
    contextUsed: `Solar Feasibility (${currentFacility})`,
  };
}

function findMentionedProject(q: string, projects: NormalizedSolarProject[]): NormalizedSolarProject | null {
  const lower = q.toLowerCase();
  for (const p of projects) {
    if (lower.includes(p.id.toLowerCase())) return p;
    if (p.title.length >= 6 && lower.includes(p.title.toLowerCase())) return p;
  }
  const numMatch = lower.match(/(?:#|project\s*#?\s*)(\d{1,3})\b/);
  if (numMatch) {
    const num = Number(numMatch[1]);
    const padded = String(num).padStart(3, '0');
    const byId = projects.find((p) => p.id.endsWith(`_${padded}`));
    if (byId) return byId;
    const byTitle = projects.find((p) => p.title.includes(`#${num}`));
    if (byTitle) return byTitle;
  }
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
    const val = (p: NormalizedSolarProject) =>
      metric === 'capacity'
        ? p.systemCapacityKw
        : metric === 'generation'
          ? p.annualGenerationKwh
          : metric === 'savings'
            ? p.annualSavingsInr
            : metric === 'payback'
              ? p.paybackYears
              : metric === 'rooftop'
                ? p.usableRooftopSqm || 0
                : p.roiPct;
    return asc ? val(a) - val(b) : val(b) - val(a);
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

function buildDataBackedReply(params: {
  intent: ChatIntent;
  normalizedText: string;
  dataset: UnifiedSolarDataset;
  boundProjectId?: string | null;
  prevContext: ConversationContext;
  history: ChatHistoryTurn[];
  attachmentSummary?: string;
}): { reply: string; nextContext: ConversationContext; contextUsed: string } {
  const { intent, normalizedText, dataset, boundProjectId, prevContext, history, attachmentSummary } = params;
  const qLower = normalizedText.toLowerCase();
  const nextCtx: ConversationContext = { ...prevContext, currentIntent: intent, pendingClarification: null };
  const t = dataset.totals;
  const stateDiscomKey = dataset.userProfile.stateDiscom || 'karnataka-bescom';

  // Attachment extraction
  if (attachmentSummary && /\b(upload|bill|boq|document|extract|file|attached)\b/i.test(qLower)) {
    return {
      reply: `**Uploaded Document Extraction:**\n${attachmentSummary}\n\nNote: Always verify extracted values before saving final ROI or BOQ projections.`,
      nextContext: { ...nextCtx, lastTopic: 'documents', pendingOffer: null },
      contextUsed: 'Uploaded Attachment',
    };
  }

  // Export inquiry ("Can I export it?")
  if (/\b(export|download|pdf|csv|json|print report)\b/i.test(qLower)) {
    return {
      reply: `Yes! Solar IQ already supports exporting project reports in two formats:
- **JSON Export:** Open **Reports** → select any generated project report → click **Export JSON** to download the full 22-section analysis dataset.
- **PDF / Print Export:** Click **Print / Save as PDF** inside any report for a client-ready document.

You can also view all ${t.reportsCount} generated reports directly under the **Reports** tab.`,
      nextContext: { ...nextCtx, lastTopic: 'export', pendingOffer: null },
      contextUsed: `Report Export Info (${t.reportsCount} reports)`,
    };
  }

  // Handle follow-up "Show me" / "Yes" after Solar Capacity explanation -> retrieve capacity records!
  if (
    (intent === 'acknowledgement' || intent === 'followup') &&
    (prevContext.pendingOffer === 'retrieve_capacity_records' ||
      (prevContext.lastMetric === 'capacity' && /^(show me|show|show them|show it|retrieve|yes|sure)$/i.test(qLower.replace(/[!?.]+$/g, '').trim())))
  ) {
    const topCap = sortProjectsByMetric(dataset.projects, 'capacity').slice(0, 5);
    const list = topCap.map((p, idx) => `- ${idx + 1}. **${p.title}** (${p.moduleType}): **${fmtNum(p.systemCapacityKw, 2)} kWp** — ${p.locationLabel || 'India'}`).join('\n');
    return {
      reply: `Here are the recorded solar capacities across your **${t.projectCount} projects** (total **${fmtNum(t.totalCapacityKw, 2)} kWp**, average **${fmtNum(t.avgCapacityKw, 2)} kWp**):
- **Residential Solar (${dataset.byModule.residential.count}):** ${fmtNum(dataset.byModule.residential.totalCapacityKw, 2)} kWp total (avg ${fmtNum(dataset.byModule.residential.avgCapacityKw, 2)} kWp)
- **Commercial BOQ (${dataset.byModule.commercial.count}):** ${fmtNum(dataset.byModule.commercial.totalCapacityKw, 2)} kWp total (avg ${fmtNum(dataset.byModule.commercial.avgCapacityKw, 2)} kWp)
- **Satellite Surveys (${dataset.byModule.satellite.count}):** ${fmtNum(dataset.byModule.satellite.totalCapacityKw, 2)} kWp total (avg ${fmtNum(dataset.byModule.satellite.avgCapacityKw, 2)} kWp)

**Largest Installations:**\n${list}`,
      nextContext: {
        ...nextCtx,
        lastTopic: 'capacity',
        lastMetric: 'capacity',
        pendingOffer: null,
        focusedProjectId: topCap[0]?.id || nextCtx.focusedProjectId,
      },
      contextUsed: `Capacity Records (${t.projectCount} projects)`,
    };
  }

  // Existing Supabase Google Sheets ("The Reports -> Sessions") Insights
  if (
    dataset.websiteSessionsInsights.available &&
    /\b(session|sessions|visitor|visitors|traffic|sheet|supabase.*data|supabase.*session|website.*insights|primary interest|existing.*insights)\b/i.test(
      qLower,
    )
  ) {
    const wsi = dataset.websiteSessionsInsights;
    const interestsText = wsi.topInterests.map((i) => `${i.label} (${i.count})`).join(', ') || 'General Solar';
    const citiesText = wsi.topCities.map((c) => `${c.label} (${c.count})`).join(', ') || 'Various';
    return {
      reply: `**Connected Supabase Session Insights (\`${wsi.sourceSheetName}\` — ${wsi.totalRows} recorded sessions):**
- **Unique Visitors:** ${wsi.uniqueVisitors}
- **Chatbot Opened / Engaged:** ${wsi.chatbotInteractions} sessions | **Forms Started / Submitted:** ${wsi.formsStarted} / ${wsi.formsSubmitted}
- **Top CleanTech Interests:** ${interestsText}
- **Top Cities:** ${citiesText}`,
      nextContext: { ...nextCtx, lastTopic: 'overview' },
      contextUsed: `Supabase Source Sheet Insights (${wsi.totalRows} rows)`,
    };
  }

  // Dynamic Metrics & Dataset Metadata Discovery ("What metrics do you have?", "What data can I get for rooftop solar?")
  if (intent === 'metrics_discovery' || intent === 'dataset_info') {
    const metadata = discoverDatasetMetadata(dataset);
    if (/\broof|rooftop\b/i.test(qLower)) {
      const roofProjects = t.rooftopRecordsCount;
      return {
        reply: `For **rooftop solar**, our connected datasets currently contain **${roofProjects} rooftop-backed project records** across your three modules:
- **Usable Rooftop Area** (` + 'm²' + ` & sq.ft) — Shadow-free space recorded across **${fmtNum(t.totalRooftopAreaSqm, 1)} m²** total (avg **${fmtNum(t.avgRooftopAreaSqm, 1)} m²**)
- **Recommended System Capacity** (kWp) & **Panel Quantity** (**${fmtNum(t.totalPanelsCount)}** total panels modeled)
- **Year-1 Solar Generation** (kWh/yr) & **Financial Savings / Payback** (₹ & years)
- **Roof Geometry & Suitability Scores** in Satellite surveys

Would you like to see the installation breakdown or analyse rooftop areas across modules?`,
        nextContext: {
          ...nextCtx,
          lastTopic: 'rooftop',
          lastMetric: 'rooftop',
          pendingOffer: 'explain_or_retrieve_metrics',
        },
        contextUsed: `Metadata Discovery (Rooftop — ${roofProjects} records)`,
      };
    }

    const totalRes = dataset.byModule.residential.count;
    const totalCom = dataset.byModule.commercial.count;
    const totalSat = dataset.byModule.satellite.count;
    return {
      reply: `Here are the metrics dynamically discovered in our connected datasets (**${metadata.totalProjects} solar projects**, **${metadata.totalReports} reports**, **${metadata.totalDocuments} OCR documents**):

- **Project Coverage & Categories:** Residential Solar (${totalRes}), Commercial BOQ & Storage (${totalCom}), Satellite Geospatial (${totalSat})
- **Technical & Rooftop Metrics:** Solar Capacity (kWp), Panel Count, Usable Rooftop Area (m²), Open Ground Space (m²)
- **Energy Metrics:** Energy Generation (kWh/yr), Recorded Energy Consumption (kWh/yr)
- **Financial Metrics:** Net Investment (₹), Subsidies & Tax Depreciation, Year-1 Bill Savings (₹/yr), Payback Period (years), Simple ROI (%)
- **Documents & Assets:** OCR electricity bill extractions (${metadata.totalDocuments}) and Enterprise Assets (${t.enterpriseAssetsCount})

Would you like me to explain one of these metrics or retrieve actual project values?`,
      nextContext: {
        ...nextCtx,
        lastTopic: 'metrics_discovery',
        pendingOffer: 'explain_or_retrieve_metrics',
      },
      contextUsed: 'Dynamic Dataset Metadata Discovery',
    };
  }

  // Solar Domain Knowledge (check before DB fallbacks; respects Capacity offer to retrieve DB!)
  if (intent === 'solar_knowledge' || (intent === 'followup' && prevContext.pendingOffer === 'explain_specific_metric')) {
    const knowledge = answerSolarKnowledge(normalizedText);
    if (knowledge) {
      return {
        reply: knowledge.reply,
        nextContext: {
          ...nextCtx,
          lastTopic: 'solar_knowledge',
          lastMetric: knowledge.concept === 'solar_capacity' ? 'capacity' : nextCtx.lastMetric,
          lastExplainedConcept: knowledge.concept,
          pendingOffer: knowledge.offerCapacityLookup ? 'retrieve_capacity_records' : null,
        },
        contextUsed: 'Solar Domain Knowledge',
      };
    }
  }

  // Stadium / Hospital / School / Mall Feasibility
  if (intent === 'rooftop_feasibility') {
    return handleFacilityFeasibility(normalizedText, nextCtx, stateDiscomKey);
  }

  // Dedicated Backend Solar Calculation Engine (10 kW -> tariff ₹8 -> monthly savings -> what if 20 kW -> compare both)
  const { extracted, hasNewInputs } = extractNumericInputsFromMessage(normalizedText, prevContext.calcInputs || {});
  const isCalcScenarioCompare =
    intent === 'comparison' &&
    Boolean(prevContext.previousCalcResult && prevContext.lastCalcResult) &&
    /\b(both|10\s*kw|20\s*kw|scenarios?|options?|compare them)\b/i.test(qLower) &&
    !/\b(project|projects|residential|commercial|satellite)\b/i.test(qLower);

  if (isCalcScenarioCompare && prevContext.previousCalcResult && prevContext.lastCalcResult) {
    return {
      reply: formatCalculationComparison(prevContext.previousCalcResult, prevContext.lastCalcResult),
      nextContext: { ...nextCtx, lastTopic: 'calculation', pendingOffer: null },
      contextUsed: 'Backend Solar Calculation Comparison',
    };
  }

  const isFollowUpCalcContext =
    prevContext.lastTopic === 'calculation' &&
    (/\b(monthly|annual|daily|payback|roi|tariff|cost|how much|what if)\b/i.test(qLower) || hasNewInputs) &&
    !/\b(our projects|our generation|our capacity|projects|compare.*project)\b/i.test(qLower);

  if (intent === 'calculation' || intent === 'estimation' || isFollowUpCalcContext) {
    const mergedInputs = {
      ...(prevContext.calcInputs || {}),
      ...extracted,
    };

    if (!mergedInputs.capacityKw && !mergedInputs.rooftopAreaSqm && !mergedInputs.monthlyBillInr) {
      return {
        reply:
          'I can run an engineering calculation for you! Please share your target **solar capacity** (e.g., `10 kW`), **monthly electricity bill** (e.g., `₹5,000`), or **rooftop area** (e.g., `1,000 sq ft`), along with your **tariff per unit** if known.',
        nextContext: { ...nextCtx, lastTopic: 'calculation', pendingClarification: 'calculation_inputs' },
        contextUsed: 'Calculation Prompt',
      };
    }

    const prevResult = prevContext.lastCalcResult;
    const prevInputs = prevContext.calcInputs;
    const calcResult = calculateSolarEstimate(mergedInputs, stateDiscomKey);
    const focus = mergedInputs.rooftopAreaSqft && !extracted.capacityKw
      ? 'rooftop'
      : /\bmonthly\b/i.test(qLower)
        ? 'monthly'
        : 'full';

    const capacityChanged =
      prevInputs?.capacityKw !== undefined &&
      mergedInputs.capacityKw !== undefined &&
      prevInputs.capacityKw !== mergedInputs.capacityKw;

    return {
      reply: formatCalculationResponse(mergedInputs, calcResult, focus),
      nextContext: {
        ...nextCtx,
        lastTopic: 'calculation',
        calcInputs: mergedInputs,
        lastCalcResult: calcResult,
        previousCalcInputs: capacityChanged ? prevInputs : prevContext.previousCalcInputs,
        previousCalcResult: capacityChanged ? prevResult : prevContext.previousCalcResult,
        pendingOffer: calcResult.usedDefaultTariff ? 'refine_calculation_with_tariff' : null,
      },
      contextUsed: 'Backend Solar Calculation Engine',
    };
  }

  // Active Project Resolution (explicit mention, bound project, or session focus)
  const boundProject = boundProjectId
    ? dataset.projects.find((p) => p.id === boundProjectId) || null
    : null;
  const mentionedProject = findMentionedProject(normalizedText, dataset.projects);
  const focusedProject =
    mentionedProject ||
    boundProject ||
    (prevContext.focusedProjectId
      ? dataset.projects.find((p) => p.id === prevContext.focusedProjectId) || null
      : null);

  if (mentionedProject) nextCtx.focusedProjectId = mentionedProject.id;
  else if (boundProject && !nextCtx.focusedProjectId) nextCtx.focusedProjectId = boundProject.id;

  // Schemes & Subsidies
  if (/\b(subsidy|scheme|surya\s*ghar|depreciation|policy|incentive|discom)\b/i.test(qLower)) {
    const discom = DISCOM_TARIFFS[focusedProject?.stateKey || stateDiscomKey] || DISCOM_TARIFFS['karnataka-bescom'];
    return {
      reply: `**Verified Scheme & Tariff Reference (${discom.state} — ${discom.discom}):**
- **Residential Central Subsidy:** ${discom.govtScheme.centralScheme} (₹30,000 for 1 kW, ₹60,000 for 2 kW, ₹78,000 max for 3+ kW).
- **State Policy:** ${discom.govtScheme.stateSchemeName} — ${discom.govtScheme.schemeSummary}
- **Commercial Tax Shield:** ${discom.govtScheme.commercialIncentive}
- **Average DISCOM Tariffs:** Residential ~₹${discom.residentialAvgKwh}/kWh | Commercial ~₹${discom.commercialAvgKwh}/kWh | Industrial ~₹${discom.industrialAvgKwh}/kWh.`,
      nextContext: { ...nextCtx, lastTopic: 'scheme', pendingOffer: null },
      contextUsed: discom.state,
    };
  }

  // Uploaded OCR documents
  if (/\b(ocr|uploaded|documents?|bills?|receipts?|nameplate)\b/i.test(qLower) && !/\bbill calculation\b/i.test(qLower)) {
    if (dataset.documents.length === 0) {
      return {
        reply: "You haven't uploaded any electricity bills or engineering documents yet. Upload one inside Residential ROI, Commercial BOQ, or Documents & OCR.",
        nextContext: { ...nextCtx, lastTopic: 'documents', pendingOffer: null },
        contextUsed: 'Uploaded Documents (0)',
      };
    }
    const list = dataset.documents
      .slice(0, 6)
      .map((d) => `- **${d.originalName}** (${d.docType}) — OCR: \`${d.ocrStatus}\`, Confidence: ${d.confidenceScore}%${d.userVerified ? ' (Verified)' : ''}`)
      .join('\n');
    return {
      reply: `You currently have **${dataset.documents.length} uploaded OCR document(s)**:\n${list}`,
      nextContext: { ...nextCtx, lastTopic: 'documents', pendingOffer: null },
      contextUsed: `Uploaded Documents (${dataset.documents.length})`,
    };
  }

  // Existing Supabase Google Sheets ("The Reports -> Sessions") Insights
  if (
    dataset.websiteSessionsInsights.available &&
    /\b(session|sessions|visitor|visitors|traffic|sheet|supabase.*data|website.*insights|primary interest)\b/i.test(qLower)
  ) {
    const wsi = dataset.websiteSessionsInsights;
    const interestsText = wsi.topInterests.map((i) => `${i.label} (${i.count})`).join(', ') || 'General Solar';
    const citiesText = wsi.topCities.map((c) => `${c.label} (${c.count})`).join(', ') || 'Various';
    return {
      reply: `**Connected Supabase Session Insights (\`${wsi.sourceSheetName}\` — ${wsi.totalRows} recorded sessions):**
- **Unique Visitors:** ${wsi.uniqueVisitors}
- **Chatbot Opened / Engaged:** ${wsi.chatbotInteractions} sessions | **Forms Started / Submitted:** ${wsi.formsStarted} / ${wsi.formsSubmitted}
- **Top CleanTech Interests:** ${interestsText}
- **Top Cities:** ${citiesText}`,
      nextContext: { ...nextCtx, lastTopic: 'overview' },
      contextUsed: `Supabase Source Sheet Insights (${wsi.totalRows} rows)`,
    };
  }

  if (t.projectCount === 0) {
    return {
      reply:
        "I couldn't find any saved solar projects in your account yet. Create a **Residential ROI**, **Commercial BOQ**, or **Satellite Intelligence** project to inspect live project metrics, or ask me general solar & calculation questions anytime.",
      nextContext: nextCtx,
      contextUsed: 'Empty Portfolio',
    };
  }

  // Specific Module Data Inquiries ("What data do we have for commercial projects?", "What about residential projects?", "Satellite projects")
  const asksCommercial = /\bcommercial\b/i.test(qLower);
  const asksResidential = /\bresidential\b/i.test(qLower);
  const asksSatellite = /\bsatellite\b/i.test(qLower);
  if (
    (asksCommercial || asksResidential || asksSatellite) &&
    !(asksCommercial && asksResidential) &&
    !/\b(compare|versus|vs|highest|lowest)\b/i.test(qLower)
  ) {
    const modKey: ProjectModuleType = asksCommercial ? 'commercial' : asksResidential ? 'residential' : 'satellite';
    const modStats = dataset.byModule[modKey];
    const modProjects = dataset.projects.filter((p) => p.moduleType === modKey);
    const sampleLines = modProjects
      .slice(0, 4)
      .map((p) => `- **${p.title}** (${p.locationLabel || 'India'}) — ${fmtNum(p.systemCapacityKw, 2)} kWp, ${fmtNum(p.annualGenerationKwh)} kWh/yr`)
      .join('\n');
    const modLabel =
      modKey === 'commercial' ? 'Commercial BOQ & Storage' : modKey === 'residential' ? 'Residential Solar ROI' : 'Satellite Geospatial Intelligence';

    return {
      reply: `Here is what is recorded in **${modLabel}** (**${modStats.count} projects**):
- **Total / Avg Capacity:** ${fmtNum(modStats.totalCapacityKw, 2)} kWp total (avg ${fmtNum(modStats.avgCapacityKw, 2)} kWp)
- **Year-1 Generation:** ${fmtNum(modStats.totalGenerationKwh)} kWh/yr total (avg ${fmtNum(modStats.avgGenerationKwh)} kWh/yr)
- **Usable Rooftop Area:** ${fmtNum(modStats.totalRooftopAreaSqm, 1)} m² across ${modStats.rooftopRecordsCount} rooftop-backed records
- **Net Investment & Year-1 Savings:** ${fmtInr(modStats.totalNetInvestmentInr)} invested • ${fmtInr(modStats.totalSavingsInr)}/yr savings

**Sample Records:**\n${sampleLines}`,
      nextContext: {
        ...nextCtx,
        selectedDataset: modKey,
        lastModuleFilter: modKey,
        focusedProjectId: modProjects[0]?.id || nextCtx.focusedProjectId,
        lastTopic: 'overview',
        pendingOffer: null,
      },
      contextUsed: `${modLabel} Dataset (${modStats.count})`,
    };
  }

  // Comparisons ("Compare projects", "Compare it with the second-highest project", "Compare modules")
  if (intent === 'comparison' || /\b(compare|comparison|versus|vs)\b/i.test(qLower)) {
    if (/\b(residential|commercial|satellite|module|three projects|datasets|available projects)\b/i.test(qLower) && !/\b(second|2nd|runner|both|top)\b/i.test(qLower)) {
      const r = dataset.byModule.residential;
      const c = dataset.byModule.commercial;
      const s = dataset.byModule.satellite;
      return {
        reply: `Comparing your **three SolarIQ project modules** (${t.projectCount} total records):

| Metric | Residential ROI | Commercial BOQ | Satellite Intelligence |
|---|---|---|---|
| **Saved Projects** | ${r.count} | ${c.count} | ${s.count} |
| **Total Capacity** | ${fmtNum(r.totalCapacityKw, 1)} kWp | ${fmtNum(c.totalCapacityKw, 1)} kWp | ${fmtNum(s.totalCapacityKw, 1)} kWp |
| **Avg Capacity** | ${fmtNum(r.avgCapacityKw, 2)} kWp | ${fmtNum(c.avgCapacityKw, 2)} kWp | ${fmtNum(s.avgCapacityKw, 2)} kWp |
| **Total Generation (Yr 1)** | ${fmtNum(r.totalGenerationKwh)} kWh | ${fmtNum(c.totalGenerationKwh)} kWh | ${fmtNum(s.totalGenerationKwh)} kWh |
| **Total Net Savings (Yr 1)** | ${fmtInr(r.totalSavingsInr)}/yr | ${fmtInr(c.totalSavingsInr)}/yr | ${fmtInr(s.totalSavingsInr)}/yr |
| **Usable Rooftop Area** | ${fmtNum(r.totalRooftopAreaSqm, 1)} m² | ${fmtNum(c.totalRooftopAreaSqm, 1)} m² | ${fmtNum(s.totalRooftopAreaSqm, 1)} m² |`,
        nextContext: { ...nextCtx, lastTopic: 'comparison', pendingOffer: null },
        contextUsed: '3-Module Comparison',
      };
    }

    const metric = /generation|kwh|output|produc/i.test(qLower)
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

  // Highest / Lowest / Top ranking ("Which project has the highest?")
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
                : prevContext.lastMetric === 'generation' || prevContext.lastMetric === 'rooftop' || prevContext.lastMetric === 'savings' || prevContext.lastMetric === 'payback' || prevContext.lastMetric === 'roi'
                  ? prevContext.lastMetric
                  : 'capacity';

    const ranked = sortProjectsByMetric(dataset.projects, metric, wantsLowest);
    const winner = ranked[0];
    const second = ranked[1];
    if (winner) {
      nextCtx.focusedProjectId = winner.id;
      nextCtx.lastProjectIds = second ? [winner.id, second.id] : [winner.id];
      nextCtx.lastRankedMetric = metric;
      nextCtx.lastMetric = metric;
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

  // Contextual follow-up on focused project ("What about its generation?", "Can I increase it?", "Tell me more", "Show details")
  const hasPronounOrFollowUp =
    /\b(it|its|that project|this project|that one|the previous|show me|details|elaborate|tell me more|explain more|continue|increase|expand|upgrade|what about)\b/i.test(
      qLower,
    );

  if (focusedProject && (hasPronounOrFollowUp || mentionedProject || boundProject)) {
    // Check "Can I increase it?" / "Can I expand it?"
    if (/\b(increase|expand|upgrade|scale up)\b/i.test(qLower)) {
      const roofSqm = focusedProject.usableRooftopSqm;
      const openSqm = focusedProject.openSpaceSqm || 0;
      const totalSpaceSqm = (roofSqm || 0) + openSqm;
      const maxPotentialKw = totalSpaceSqm > 0 ? Math.round((totalSpaceSqm / 9) * 10) / 10 : null;
      return {
        reply: `Regarding expanding **${focusedProject.title}** (currently **${fmtNum(focusedProject.systemCapacityKw, 2)} kWp**):
${maxPotentialKw ? `- Its recorded usable area (**${fmtNum(totalSpaceSqm, 1)} m²**${openSqm > 0 ? ` including ${fmtNum(openSqm, 1)} m² open space` : ''}) provides an approximate physical envelope of **~${fmtNum(maxPotentialKw, 1)} kWp** at standard ~9 m²/kWp spacing.` : '- No usable rooftop area constraint is recorded on this project yet.'}
- Adding higher-efficiency **TOPCon bifacial panels (~22–23%)**, using adjacent carport/open ground structures, or pairing **battery storage** can raise usable yield, subject to your **sanctioned DISCOM transformer load** and **net-metering cap**.`,
        nextContext: { ...nextCtx, lastTopic: 'capacity' },
        contextUsed: `Expansion Analysis (${focusedProject.title})`,
      };
    }

    if (/\b(generation|kwh|output|produce)\b/i.test(qLower)) {
      nextCtx.lastTopic = 'generation';
      nextCtx.lastMetric = 'generation';
      return {
        reply: `**${focusedProject.title}** has an estimated Year-1 solar generation of **${fmtNum(focusedProject.annualGenerationKwh)} kWh/yr** (~${fmtNum(Math.round(focusedProject.annualGenerationKwh / 12))} kWh/month) from its **${fmtNum(focusedProject.systemCapacityKw, 2)} kWp** system.`,
        nextContext: nextCtx,
        contextUsed: `Focused Project Generation: ${focusedProject.title}`,
      };
    }

    if (/\b(capacity|kw|kwp|size|panel)\b/i.test(qLower)) {
      nextCtx.lastTopic = 'capacity';
      nextCtx.lastMetric = 'capacity';
      return {
        reply: `**${focusedProject.title}** has a solar capacity of **${fmtNum(focusedProject.systemCapacityKw, 2)} kWp**${focusedProject.panelCount ? ` using **${focusedProject.panelCount} panels** (${focusedProject.panelTechName})` : ''}.`,
        nextContext: nextCtx,
        contextUsed: `Focused Project Capacity: ${focusedProject.title}`,
      };
    }

    if (/\b(roof|rooftop|area|space)\b/i.test(qLower)) {
      nextCtx.lastTopic = 'rooftop';
      nextCtx.lastMetric = 'rooftop';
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
      nextCtx.lastMetric = 'savings';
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

    return {
      reply: formatProjectDetails(focusedProject),
      nextContext: { ...nextCtx, lastTopic: 'overview' },
      contextUsed: `Focused Project Details: ${focusedProject.title}`,
    };
  }

  // Rooftop data summary / query ("Show rooftop information", "Analyse our rooftop data")
  if (/\b(roof|rooftop|area)\b/i.test(qLower)) {
    const rankedRoof = sortProjectsByMetric(dataset.projects, 'rooftop');
    const topRoof = rankedRoof[0];
    const minRoof = rankedRoof[rankedRoof.length - 1];
    return {
      reply: `**Rooftop Solar Information** _(across ${t.rooftopRecordsCount} rooftop-backed projects; ${t.missingRooftopCount} without recorded rooftop area)_:
- **Total Usable Rooftop Area:** ${fmtNum(t.totalRooftopAreaSqm, 1)} m² (Average: ${fmtNum(t.avgRooftopAreaSqm, 1)} m² per site)
- **Residential Rooftops (${dataset.byModule.residential.rooftopRecordsCount}):** ${fmtNum(dataset.byModule.residential.totalRooftopAreaSqm, 1)} m² (${fmtNum(dataset.byModule.residential.totalCapacityKw, 1)} kWp)
- **Commercial Rooftops (${dataset.byModule.commercial.rooftopRecordsCount}):** ${fmtNum(dataset.byModule.commercial.totalRooftopAreaSqm, 1)} m² (${fmtNum(dataset.byModule.commercial.totalCapacityKw, 1)} kWp)
- **Satellite Surveys (${dataset.byModule.satellite.rooftopRecordsCount}):** ${fmtNum(dataset.byModule.satellite.totalRooftopAreaSqm, 1)} m² (${fmtNum(dataset.byModule.satellite.totalCapacityKw, 1)} kWp)${topRoof && minRoof ? `\n- **Largest / Smallest:** **${topRoof.title}** (${fmtNum(topRoof.usableRooftopSqm, 1)} m²) down to **${minRoof.title}** (${fmtNum(minRoof.usableRooftopSqm, 1)} m²).` : ''}`,
      nextContext: {
        ...nextCtx,
        focusedProjectId: topRoof?.id || nextCtx.focusedProjectId,
        lastTopic: 'rooftop',
        lastMetric: 'rooftop',
        lastRankedMetric: 'rooftop',
      },
      contextUsed: 'Rooftop Dataset Analysis',
    };
  }

  // Portfolio-wide generation / consumption / financial questions ("What about generation?", "Show me our capacity")
  if (/\b(generation|kwh|output|energy production)\b/i.test(qLower)) {
    const rankedGen = sortProjectsByMetric(dataset.projects, 'generation');
    const top = rankedGen[0];
    const low = rankedGen[rankedGen.length - 1];
    return {
      reply: `**Solar Generation Overview** _(across ${t.projectCount} projects)_:
- **Total Annual Generation (Yr 1):** ${fmtNum(t.totalGenerationKwh)} kWh/yr (avg **${fmtNum(t.avgGenerationKwh)} kWh/yr**)
- **By Module:** Residential ${fmtNum(dataset.byModule.residential.totalGenerationKwh)} kWh | Commercial ${fmtNum(dataset.byModule.commercial.totalGenerationKwh)} kWh | Satellite ${fmtNum(dataset.byModule.satellite.totalGenerationKwh)} kWh
- **Highest / Lowest:** **${top?.title}** (${fmtNum(top?.annualGenerationKwh)} kWh/yr) vs **${low?.title}** (${fmtNum(low?.annualGenerationKwh)} kWh/yr)`,
      nextContext: {
        ...nextCtx,
        focusedProjectId: top?.id || nextCtx.focusedProjectId,
        lastProjectIds: rankedGen.slice(0, 2).map((p) => p.id),
        lastTopic: 'generation',
        lastMetric: 'generation',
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
- **Solar Offset Coverage:** Recorded solar generation (${fmtNum(t.totalGenerationKwh)} kWh/yr) offsets **${t.totalConsumptionKwh > 0 ? ((t.totalGenerationKwh / t.totalConsumptionKwh) * 100).toFixed(1) : '0'}%** of recorded consumption.
- **Note:** ${consMissing} project(s) are area-based surveys without meter consumption inputs.`,
      nextContext: { ...nextCtx, lastTopic: 'consumption', lastMetric: 'consumption' },
      contextUsed: 'Consumption Dataset Analysis',
    };
  }

  if (/\b(how many|count|number of).*(project|projects|analys|report)\b/i.test(qLower) || /\bcategories\b/i.test(qLower)) {
    return {
      reply: `You currently have **${t.projectCount} solar projects** (and **${t.reportsCount} generated reports**) organized into **3 project categories**:
- **Residential Solar ROI:** ${dataset.byModule.residential.count} projects (${fmtNum(dataset.byModule.residential.totalCapacityKw, 1)} kWp)
- **Commercial BOQ & Storage:** ${dataset.byModule.commercial.count} projects (${fmtNum(dataset.byModule.commercial.totalCapacityKw, 1)} kWp)
- **Satellite Geospatial Surveys:** ${dataset.byModule.satellite.count} projects (${fmtNum(dataset.byModule.satellite.totalCapacityKw, 1)} kWp)`,
      nextContext: { ...nextCtx, lastTopic: 'overview', pendingOffer: 'explore_solar_or_projects' },
      contextUsed: `Project Categories & Count (${t.projectCount})`,
    };
  }

  if (/\b(capacity|kw|kwp)\b/i.test(qLower) && /\b(total|combined|overall|sum|our|show)\b/i.test(qLower)) {
    return {
      reply: `The total recorded solar capacity across all **${t.projectCount} projects** is **${fmtNum(t.totalCapacityKw, 2)} kWp** (average **${fmtNum(t.avgCapacityKw, 2)} kWp** per project):
- Residential: **${fmtNum(dataset.byModule.residential.totalCapacityKw, 2)} kWp** (${dataset.byModule.residential.count} projects)
- Commercial: **${fmtNum(dataset.byModule.commercial.totalCapacityKw, 2)} kWp** (${dataset.byModule.commercial.count} projects)
- Satellite: **${fmtNum(dataset.byModule.satellite.totalCapacityKw, 2)} kWp** (${dataset.byModule.satellite.count} projects)`,
      nextContext: { ...nextCtx, lastTopic: 'capacity', lastMetric: 'capacity' },
      contextUsed: `Total Capacity (${t.totalCapacityKw} kWp)`,
    };
  }

  // Portfolio Analysis / Summary / "Tell me more" after platform_info or overview
  if (
    intent === 'project_info' ||
    intent === 'data_analysis' ||
    /\b(three projects|3 projects|existing projects|what solar data|available data|my projects|our projects|portfolio|summarize|summary|analyse|analyze|tell me more|more|explain that|continue)\b/i.test(
      qLower,
    )
  ) {
    // If previous turn was platform_info or solar_knowledge or metrics_discovery, expand cleanly instead of dumping
    if (/^(tell me more|more|explain that|continue|go on|elaborate)$/i.test(qLower.replace(/[!?.]+$/g, '').trim())) {
      if (prevContext.lastTopic === 'platform_info') {
        return {
          reply: `In **Solar IQ**, the three integrated modules work together across **${t.projectCount} active projects**:
- **Residential Solar ROI (${dataset.byModule.residential.count} projects):** Sizing, PM Surya Ghar DBT subsidies, and 20-year household cashflows (${fmtNum(dataset.byModule.residential.totalCapacityKw, 1)} kWp).
- **Commercial BOQ & Storage (${dataset.byModule.commercial.count} projects):** C&I load curves, Section 32 accelerated depreciation, BESS sizing, and BOM tables (${fmtNum(dataset.byModule.commercial.totalCapacityKw, 1)} kWp).
- **Satellite Geospatial (${dataset.byModule.satellite.count} projects):** Geodesic rooftop outlines and suitability scores (${fmtNum(dataset.byModule.satellite.totalCapacityKw, 1)} kWp).

You can ask me to **show capacity**, **analyse generation**, or **calculate savings** for a new system.`,
          nextContext: { ...nextCtx, lastTopic: 'overview' },
          contextUsed: `Expanded SolarIQ Overview (${t.projectCount} projects)`,
        };
      }
      if (prevContext.lastTopic === 'metrics_discovery') {
        return {
          reply: `Across your **${t.projectCount} projects**, here is a quick snapshot of the main recorded metrics:
- **Combined Capacity:** ${fmtNum(t.totalCapacityKw, 2)} kWp (avg ${fmtNum(t.avgCapacityKw, 2)} kWp)
- **Estimated Annual Generation:** ${fmtNum(t.totalGenerationKwh)} kWh/yr
- **Usable Rooftop Area:** ${fmtNum(t.totalRooftopAreaSqm, 1)} m² (across ${t.rooftopRecordsCount} rooftop-backed records)
- **Year-1 Financial Savings:** ${fmtInr(t.totalSavingsInr)}/yr (avg payback ${t.avgPaybackYears} yrs, ${t.avgRoiPct}% ROI)`,
          nextContext: { ...nextCtx, lastTopic: 'financial' },
          contextUsed: 'Expanded Metrics Snapshot',
        };
      }
    }

    return {
      reply: `Here is a live summary across your **${t.projectCount} solar projects** and **${t.documentsCount} OCR documents**:
- **1. Residential Solar ROI (${dataset.byModule.residential.count} projects):** ${fmtNum(dataset.byModule.residential.totalCapacityKw, 1)} kWp total • ${fmtNum(dataset.byModule.residential.totalGenerationKwh)} kWh/yr • ${fmtInr(dataset.byModule.residential.totalSavingsInr)}/yr savings
- **2. Commercial BOQ & Storage (${dataset.byModule.commercial.count} projects):** ${fmtNum(dataset.byModule.commercial.totalCapacityKw, 1)} kWp total • ${fmtNum(dataset.byModule.commercial.totalGenerationKwh)} kWh/yr • ${fmtInr(dataset.byModule.commercial.totalSavingsInr)}/yr savings
- **3. Satellite Geospatial (${dataset.byModule.satellite.count} projects):** ${fmtNum(dataset.byModule.satellite.totalCapacityKw, 1)} kWp total • ${fmtNum(dataset.byModule.satellite.totalGenerationKwh)} kWh/yr • ${fmtNum(dataset.byModule.satellite.totalRooftopAreaSqm, 1)} m² surveyed

Would you like to check **capacity rankings**, **analyse generation**, **compare modules**, or **calculate a new installation**?`,
      nextContext: { ...nextCtx, lastTopic: 'overview', pendingOffer: 'explore_solar_or_projects' },
      contextUsed: `3-Project Ecosystem (${t.projectCount} records)`,
    };
  }

  // Location / State / City distribution across projects
  if (/\b(location|locations|city|cities|state|states|where are)\b/i.test(qLower) && !/\bcompare\b/i.test(qLower)) {
    const cityCounts = new Map<string, { count: number; kw: number }>();
    for (const p of dataset.projects) {
      const label = p.locationLabel || 'India';
      const cur = cityCounts.get(label) || { count: 0, kw: 0 };
      cityCounts.set(label, { count: cur.count + 1, kw: cur.kw + p.systemCapacityKw });
    }
    const topCities = [...cityCounts.entries()]
      .sort((a, b) => b[1].kw - a[1].kw)
      .slice(0, 8)
      .map(([loc, v]) => `- **${loc}:** ${v.count} project(s) (${fmtNum(v.kw, 1)} kWp)`)
      .join('\n');
    return {
      reply: `Your **${t.projectCount} solar projects** span **${cityCounts.size} locations** across India. Here are the top locations by capacity:\n${topCities}`,
      nextContext: { ...nextCtx, lastTopic: 'overview' },
      contextUsed: `Locations Breakdown (${cityCounts.size} locations)`,
    };
  }

  // Context-aware varied fallback so consecutive questions NEVER receive the identical canned string
  const lastBotMsg = [...history].reverse().find((h) => h.role === 'assistant')?.content || '';
  if (focusedProject) {
    return {
      reply: `We're currently looking at **${focusedProject.title}** (${fmtNum(focusedProject.systemCapacityKw, 2)} kWp, ${fmtNum(focusedProject.annualGenerationKwh)} kWh/yr in ${focusedProject.locationLabel || 'India'}). Would you like its **generation**, **rooftop area**, **financial ROI**, or to **compare** it with another project?`,
      nextContext: nextCtx,
      contextUsed: `Project: ${focusedProject.title}`,
    };
  }

  const wsiNote = dataset.websiteSessionsInsights.available
    ? ` I also have **${dataset.websiteSessionsInsights.totalRows} Virya CleanTech session insights** loaded from Supabase.`
    : '';

  const fallbackOptions = [
    `I have live access to your **${t.projectCount} projects** (${fmtNum(t.totalCapacityKw, 1)} kWp total) and **${t.documentsCount} OCR bills**.${wsiNote} Try asking about a specific city, *"Compare Residential vs Commercial"*, or *"Estimate savings for 10 kW"*.`,
    `Noted! Across your connected Residential (${dataset.byModule.residential.count}), Commercial (${dataset.byModule.commercial.count}), and Satellite (${dataset.byModule.satellite.count}) workflows, you can ask for **highest capacity**, **rooftop area breakdown**, or **custom bill calculations**.`,
    `Got it — on *"${normalizedText.slice(0, 48)}"*: let me know if you want **project metrics**, **solar technology explanations** (like TOPCon, inverters, net metering), or an **ROI calculation** from your tariff & area!`,
  ];
  const chosenFallback =
    fallbackOptions.find((opt) => opt !== lastBotMsg) || fallbackOptions[history.length % fallbackOptions.length];

  return {
    reply: chosenFallback,
    nextContext: nextCtx,
    contextUsed: `Virya Conversational Assistant (${t.projectCount} projects)`,
  };
}

/**
 * Full Section 14 Pipeline:
 * Normalize -> Context Retrieval -> Hybrid Intent Detection -> Contextual Relevance ->
 * State Resolution -> Path Execution (Fast-path / Knowledge / Metadata / Calc / DB) ->
 * Optional LLM Natural Phrasing -> Return 1 clean message + updated context + intent.
 */
export async function generateChatReply(params: {
  user: AuthUser;
  userMessage: string;
  boundProjectId?: string | null;
  conversationContext?: ConversationContext;
  history: ChatHistoryTurn[];
  clientHour?: number;
  attachmentSummary?: string;
}): Promise<{
  reply: string;
  mode: string;
  intent: ChatIntent;
  contextUsed: string;
  updatedContext: ConversationContext;
}> {
  const prevContext = params.conversationContext || {};

  // 1-4. Normalization + Hybrid NLP Intent Detection
  const detected = detectChatIntent(params.userMessage, prevContext);

  // 5-7a. Pure conversational fast-path (greetings, farewells, gratitude, out-of-scope, platform info, contextual acks)
  // Avoids unnecessary DB & LLM calls for casual exchanges!
  const fast = buildConversationalFastReply(detected.intent, detected.normalizedText, prevContext, params.clientHour);
  if (fast && !fast.needsDb) {
    return {
      reply: fast.reply,
      mode: 'virya-nlp-assistant',
      intent: detected.intent,
      contextUsed: `NLP:${detected.intent}`,
      updatedContext: fast.nextContext,
    };
  }

  // 7b. Solar Domain Knowledge fast-path (unless user specifically triggers a DB record offer)
  if (detected.intent === 'solar_knowledge' && prevContext.pendingOffer !== 'retrieve_capacity_records') {
    const knowledge = answerSolarKnowledge(detected.normalizedText);
    if (knowledge) {
      return {
        reply: knowledge.reply,
        mode: 'virya-nlp-assistant',
        intent: detected.intent,
        contextUsed: 'Solar Domain Knowledge',
        updatedContext: {
          ...prevContext,
          currentIntent: detected.intent,
          lastTopic: 'solar_knowledge',
          lastMetric: knowledge.concept === 'solar_capacity' ? 'capacity' : prevContext.lastMetric,
          lastExplainedConcept: knowledge.concept,
          pendingOffer: knowledge.offerCapacityLookup ? 'retrieve_capacity_records' : null,
        },
      };
    }
  }

  // 8. Retrieve unified 3-project dataset for DB/Calculation/Metadata/Feasibility paths
  const dataset = await loadUnifiedSolarDataset(params.user);
  const deterministic = buildDataBackedReply({
    intent: detected.intent,
    normalizedText: detected.normalizedText,
    dataset,
    boundProjectId: params.boundProjectId,
    prevContext,
    history: params.history,
    attachmentSummary: params.attachmentSummary,
  });

  // Never let an LLM alter exact backend math or dataset numbers for calculations & tabular comparisons
  const preserveDeterministic =
    detected.intent === 'calculation' ||
    detected.intent === 'estimation' ||
    detected.intent === 'comparison' ||
    deterministic.contextUsed.startsWith('Backend Solar') ||
    deterministic.contextUsed.startsWith('Dynamic Dataset Metadata');

  if (!preserveDeterministic && config.ai.provider !== 'none') {
    const topRanked = sortProjectsByMetric(dataset.projects, 'capacity').slice(0, 12);
    const llmContext = {
      detectedIntent: detected.intent,
      userProfile: dataset.userProfile,
      totals: dataset.totals,
      byModule: dataset.byModule,
      focusedProjectId: deterministic.nextContext.focusedProjectId || params.boundProjectId || null,
      groundedDraft: deterministic.reply,
      topProjects: topRanked.map((p) => ({
        id: p.id,
        moduleType: p.moduleType,
        title: p.title,
        location: p.locationLabel,
        capacityKw: p.systemCapacityKw,
        annualGenerationKwh: p.annualGenerationKwh,
        usableRooftopSqm: p.usableRooftopSqm,
        annualSavingsInr: p.annualSavingsInr,
        paybackYears: p.paybackYears,
      })),
    };

    const fullSystemPrompt = `${SYSTEM_PROMPT_TEMPLATE}\n\nUser Local Hour (0-23): ${params.clientHour ?? new Date().getHours()}\nConnected Virya Tech Grounding JSON:\n${JSON.stringify(llmContext).slice(0, 14000)}${params.attachmentSummary ? `\nAttached Document:\n${params.attachmentSummary.slice(0, 3000)}` : ''}`;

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
              ...params.history.slice(-10).map((h) => ({ role: h.role, content: h.content })),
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
              intent: detected.intent,
              contextUsed: deterministic.contextUsed,
              updatedContext: deterministic.nextContext,
            };
          }
        }
      } catch {
        // Fall back cleanly to grounded reply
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
              intent: detected.intent,
              contextUsed: deterministic.contextUsed,
              updatedContext: deterministic.nextContext,
            };
          }
        }
      } catch {
        // Fall back cleanly to grounded reply
      }
    }
  }

  return {
    reply: deterministic.reply,
    mode: 'virya-nlp-assistant',
    intent: detected.intent,
    contextUsed: deterministic.contextUsed,
    updatedContext: deterministic.nextContext,
  };
}
