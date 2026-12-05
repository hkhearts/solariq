import type { ChatIntent, ConversationContext } from '../types/chat.js';

function stemToken(word: string): string {
  return word
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/(?:ings|ing|ers|ed|es|s)$/i, (m) => (word.length > 4 ? (m === 's' ? '' : '') : m));
}

function tokenizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9₹]+/i)
    .map((w) => w.trim())
    .filter((w) => w.length > 0);
}

class SimpleBayesClassifier {
  private docCount = 0;
  private labelDocCounts = new Map<ChatIntent, number>();
  private labelTokenCounts = new Map<ChatIntent, Map<string, number>>();
  private labelTotalTokens = new Map<ChatIntent, number>();
  private vocab = new Set<string>();

  addDocument(text: string, label: ChatIntent): void {
    const tokens = tokenizeWords(text).map(stemToken).filter(Boolean);
    this.docCount += 1;
    this.labelDocCounts.set(label, (this.labelDocCounts.get(label) || 0) + 1);

    let tokMap = this.labelTokenCounts.get(label);
    if (!tokMap) {
      tokMap = new Map();
      this.labelTokenCounts.set(label, tokMap);
    }

    let total = this.labelTotalTokens.get(label) || 0;
    for (const tok of tokens) {
      this.vocab.add(tok);
      tokMap.set(tok, (tokMap.get(tok) || 0) + 1);
      total += 1;
    }
    this.labelTotalTokens.set(label, total);
  }

  classify(text: string): ChatIntent {
    const tokens = tokenizeWords(text).map(stemToken).filter(Boolean);
    const vocabSize = Math.max(1, this.vocab.size);
    let bestLabel: ChatIntent = 'general_conversation';
    let bestScore = -Infinity;

    for (const [label, lDocs] of this.labelDocCounts.entries()) {
      let score = Math.log(lDocs / Math.max(1, this.docCount));
      const tokMap = this.labelTokenCounts.get(label)!;
      const totalTokens = this.labelTotalTokens.get(label) || 0;
      for (const tok of tokens) {
        const count = tokMap.get(tok) || 0;
        score += Math.log((count + 1) / (totalTokens + vocabSize));
      }
      if (score > bestScore) {
        bestScore = score;
        bestLabel = label;
      }
    }
    return bestLabel;
  }
}

let trainedClassifier: SimpleBayesClassifier | null = null;

function getTrainedClassifier(): SimpleBayesClassifier {
  if (trainedClassifier) return trainedClassifier;
  const classifier = new SimpleBayesClassifier();

  const samples: Array<[string, ChatIntent]> = [
    ['hi', 'greeting'],
    ['hello there', 'greeting'],
    ['good morning', 'greeting'],
    ['good afternoon', 'greeting'],
    ['good evening', 'greeting'],
    ['vanakkam', 'greeting'],
    ['bye goodbye see you', 'farewell'],
    ['good night', 'farewell'],
    ['thank you thanks', 'gratitude'],
    ['nandri thanks pa', 'gratitude'],
    ['yes yeah sure ok okay alright', 'acknowledgement'],
    ['aama seri okie understood', 'acknowledgement'],
    ['how are you doing whats up', 'general_conversation'],
    ['who are you what can you do', 'general_conversation'],
    ['what is solar iq virya tech platform', 'platform_info'],
    ['what metrics do we have what data can i get', 'metrics_discovery'],
    ['what data is available for rooftop solar', 'dataset_info'],
    ['what is solar energy how do panels work difference kw kwh inverter', 'solar_knowledge'],
    ['tell me about our three projects existing projects portfolio', 'project_info'],
    ['how many projects total capacity highest capacity show me our capacity', 'data_retrieval'],
    ['analyse generation rooftop consumption performance', 'data_analysis'],
    ['compare projects residential vs commercial compare both', 'comparison'],
    ['how much can i save calculate monthly savings tariff rupees', 'calculation'],
    ['estimate a 10 kw installation how many panels 1000 sqft', 'estimation'],
    ['can i install solar panels on a cricket stadium football hospital mall school', 'rooftop_feasibility'],
    ['tell me more explain that what about generation show me increase it', 'followup'],
    ['who won cricket match movie story stock market news recipe python java', 'out_of_scope'],
    ['real time voltage telemetry inverter frequency rainfall wind speed', 'unavailable_telemetry'],
  ];

  for (const [text, intent] of samples) {
    classifier.addDocument(text, intent);
  }
  trainedClassifier = classifier;
  return classifier;
}

export function normalizeUserInput(raw: string): string {
  let s = raw.trim();
  const replacements: Array<[RegExp, string]> = [
    [/\bvanakkam\b/gi, 'hello'],
    [/\bepdi\s+iruk[a-z]*\b/gi, 'how are you'],
    [/\b(nandri|romba\s*thanks)\b/gi, 'thank you'],
    [/\bseri\b/gi, 'okay'],
    [/\baama\b/gi, 'yes'],
    [/\billai\b/gi, 'no'],
    [/\bsollunga\b/gi, 'tell me more'],
    [/\bkaattunga\b/gi, 'show me'],
    [/\benna\s+metrics\s+iruk[a-z]*\b/gi, 'what metrics do we have'],
    [/\bethana\s+projects?\s+iruk[a-z]*\b/gi, 'how many projects do we have'],
    [/\benna\s+projects?\s+iruk[a-z]*\b/gi, 'tell me about our projects'],
    [/\bevlo\s+save\b/gi, 'how much save'],
    [/\bevlo\s+capacity\b/gi, 'what is the capacity'],
    [/\bhii+\b/gi, 'hi'],
    [/\bokie+\b/gi, 'okay'],
    [/\bthx\b/gi, 'thanks'],
  ];
  for (const [rx, rep] of replacements) {
    s = s.replace(rx, rep);
  }
  return s;
}

export interface DetectedIntentResult {
  intent: ChatIntent;
  normalizedText: string;
  tokens: string[];
  nlpScoreIntent: string;
  isShortFollowUp: boolean;
}

const SHORT_YES_RX = /^(yes|yeah|yep|yup|sure|ok|okay|alright|definitely|please|go ahead|do it|yes please|of course)$/i;
const SHORT_NO_RX = /^(no|nope|nah|not now|no thanks|skip|cancel)$/i;
const SHORT_MORE_RX = /^(tell me more|more|explain|explain that|explain more|elaborate|continue|details|show me|show|show them|show it|show me please|what else|go on|anything else|next)$/i;

/**
 * Hybrid NLP intent detection combining:
 * 1. Input normalization (English + casual variations + Tanglish support)
 * 2. Context-aware grammar & sentence meaning classification
 * 3. `natural` Naive Bayes statistical intent classifier
 */
export function detectChatIntent(rawMessage: string, context: ConversationContext = {}): DetectedIntentResult {
  const normalizedText = normalizeUserInput(rawMessage);
  const q = normalizedText.toLowerCase().replace(/[!?.]+$/g, '').trim();
  const tokens = tokenizeWords(q);
  const classifier = getTrainedClassifier();
  const nlpScoreIntent = classifier.classify(q || 'hello');

  // 1. Exact conversational expressions & short replies
  if (/^(hi+|hey+|hello+|yo|hola|namaste|greetings?|good\s*morning|gm|good\s*afternoon|ga|good\s*evening|ge)(\s+there|\s+bot|\s+assistant)?$/i.test(q)) {
    return { intent: 'greeting', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }
  if (/^(bye|goodbye|see you|see ya|take care|good\s*night|gn)$/i.test(q)) {
    return { intent: 'farewell', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }
  if (/^(thanks|thank you|thank you so much|ty|cheers|appreciate it)$/i.test(q)) {
    return { intent: 'gratitude', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }
  if (/^(how are you|how's it going|whats up|what's up|how r u|how are you doing|who are you|what are you|what can you do|can you help me|help me|help)$/i.test(q)) {
    return { intent: 'general_conversation', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  // Short contextual replies ("Yes", "No", "Okay", "Tell me more", "Show me", "Makes sense", "Cool")
  if (SHORT_YES_RX.test(q) || SHORT_NO_RX.test(q) || /^(got it|understood|cool|nice|great|awesome|fine|makes sense|noted|oh really|interesting|super)$/i.test(q)) {
    return { intent: 'acknowledgement', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: true };
  }
  if (SHORT_MORE_RX.test(q)) {
    return { intent: 'followup', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: true };
  }

  // 2. Missing live telemetry guard (when specifically asking for real-time SCADA/sensor streams not stored in DB)
  if (
    /\b(live\s*voltage|real[-\s]?time\s*(?:voltage|current|frequency|power|telemetry)|hourly\s*(?:generation|meter|reading)|minute[-\s]?by[-\s]?minute|wind\s*speed|humidity|rainfall|cloud\s*cover|scada\s*telemetry|string\s*current|dc\s*bus\s*voltage)\b/i.test(
      q,
    )
  ) {
    return { intent: 'unavailable_telemetry', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  // 3. Domain boundary — CONTEXTUAL, NOT keyword-based (Section 10)
  // Check whether the sentence talks about solar energy, panels, installation, electricity, power, capacity, rooftop, locations, sessions, or follows an active thread!
  const hasSolarOrEnergyConcept =
    /\b(solar|pv|photovoltaic|rooftop|roof|inverter|panel|panels|watt|kw|kwp|kw\b|mw|mwp|kwh|generation|generate|consumption|energy|electricity|power|bill|tariff|unit|discom|subsidy|surya\s*ghar|boq|bess|battery|storage|payback|roi|irr|npv|lcoe|irradiance|azimuth|satellite|virya|solar\s*iq|solariq|project|projects|report|reports|ocr|document|asset|assets|capacity|net\s*meter|dataset|datasets|metric|metrics|saving|savings|export|calculate|estimate|installation|install|sqft|sq\.?\s*ft|sqm|sq\.?\s*m|stadium|hospital|school|mall|factory|warehouse|compare|comparison|location|locations|city|cities|state|states|session|sessions|visitor|visitors|supabase|insights|clean|cleaning|maintenance|bifacial|topcon|mono\s*perc|monocrystalline|co2|carbon|warranty)\b/i.test(
      q,
    );

  // Follow-up in an existing solar/feasibility/calculation thread (e.g. "Which is more suitable?", "What about a football stadium?")
  const isFollowUpInActiveThread =
    Boolean(context.lastTopic) &&
    /\b(what about|how about|which is better|which is more suitable|compare both|what if|can i increase|show me|explain|and its|its |it\b|that\b|those\b|both\b|export)\b/i.test(
      q,
    );

  const clearOffTopicPattern =
    /\b(who won|won the .* match|cricket match|football match|score of|ipl|world cup|movie story|tell me a .* story|film|song|lyrics|recipe|cook|biryani|stock market|share price|nifty|sensex|bitcoin|crypto|president|prime minister|election|politics|horoscope|joke|poem|write a (?:java|python|c\+\+|javascript|html|react) program)\b/i.test(
      q,
    );

  if (clearOffTopicPattern && !/\b(install\s+solar|solar\s+panel|solar\s+power|generate|capacity|rooftop|stadium)\b/i.test(q)) {
    return { intent: 'out_of_scope', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  // Facility solar feasibility & contextual follow-ups (cricket stadium, football stadium, hospital, mall, school, etc.)
  if (
    (/\b(install\s+solar|solar\s+(?:panel|panels|power|setup|system|installation|feasibility)|how much solar|more suitable)\b/i.test(q) &&
      /\b(stadium|cricket|football|hospital|mall|school|college|campus|factory|airport|warehouse|parking|building|apartment)\b/i.test(q)) ||
    (context.lastTopic === 'feasibility' &&
      /\b(what about|how about|which is more suitable|which is better|stadium|hospital|school|mall|capacity)\b/i.test(q))
  ) {
    return { intent: 'rooftop_feasibility', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  // 4. Platform Info ("What is Solar IQ?")
  if (/\b(what is solar\s*iq|what is solariq|tell me about solar\s*iq|what is virya\s*tech|about solar\s*iq)\b/i.test(q)) {
    return { intent: 'platform_info', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  // 5. Calculation / Estimation with numerical inputs OR active calculation follow-up inputs ("tariff is ₹8", "monthly savings", "what if 20 kW", "1000 sqft")
  const mentionsSavedProject = /\b(this project|that project|for the project|our projects|our total|our saved|database|all 3|three projects|highest|lowest|#\d+)\b/i.test(
    q,
  );
  const hasCalcSignal =
    /\b(calculate|estimate|how much.*save|how many panels|monthly savings|annual savings|my tariff|tariff is|my capacity|if i install|what if i install|rooftop area is)\b/i.test(
      q,
    ) ||
    /\d+\s*(?:kw|kwp|mw|sq\.?\s*ft|sqft|sq\.?\s*m|sqm|rupees|\/unit|per unit)\b/i.test(q) ||
    (/(?:₹|rs\.?)\s*\d+/i.test(q) && !/\b(scheme|subsidy|surya ghar|project)\b/i.test(q)) ||
    (context.lastTopic === 'calculation' && /\b(payback|roi|monthly|annual|daily)\b/i.test(q));

  if (hasCalcSignal && !mentionsSavedProject) {
    const isEstOnly = /\b(estimate|how many panels|rooftop area is|installation cost)\b/i.test(q);
    return {
      intent: isEstOnly ? 'estimation' : 'calculation',
      normalizedText,
      tokens,
      nlpScoreIntent,
      isShortFollowUp: false,
    };
  }

  // Compare scenarios or projects
  if (/\b(compare|comparison|versus|vs|difference between)\b/i.test(q)) {
    // Wait: "difference between kw and kwh" is solar_knowledge!
    if (/\b(kw\b.*kwh|ac\b.*dc|on[-\s]?grid.*off[-\s]?grid|mono.*poly|perc.*topcon)\b/i.test(q)) {
      return { intent: 'solar_knowledge', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
    }
    return { intent: 'comparison', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  // 6. Export question ("Can I export it?")
  if (/\b(export|download|pdf|csv|json|print report)\b/i.test(q)) {
    return { intent: 'followup', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  // 7. Dynamic Metrics & Dataset Metadata Discovery
  if (
    /\b(what metrics|give me the metrics|list metrics|available metrics|metrics do (?:you|we) have|what data can i (?:get|obtain)|available fields|what fields|schema|dataset info)\b/i.test(
      q,
    )
  ) {
    const isDatasetQ = /\b(what data|dataset|rooftop solar|installation data|fields)\b/i.test(q);
    return {
      intent: isDatasetQ ? 'dataset_info' : 'metrics_discovery',
      normalizedText,
      tokens,
      nlpScoreIntent,
      isShortFollowUp: false,
    };
  }

  // 8. Data retrieval & analysis across the 3 Virya Tech projects
  if (
    /\b(how many|count of|total|combined|sum|highest|largest|biggest|max|maximum|lowest|smallest|min|shortest|our capacity|our generation|our consumption|our rooftop|show me.*capacity|show.*rooftop|commercial projects|residential projects|satellite)\b/i.test(
      q,
    )
  ) {
    if (/\b(analyse|analyze|analysis|breakdown|distribution|performance|trend)\b/i.test(q)) {
      return { intent: 'data_analysis', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
    }
    return { intent: 'data_retrieval', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  if (/\b(analyse|analyze|analysis|breakdown|summary|stats|statistics)\b/i.test(q)) {
    return { intent: 'data_analysis', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  if (/\b(three projects|3 projects|existing projects|our projects|my projects|available projects|categories|what projects|list projects)\b/i.test(q)) {
    return { intent: 'project_info', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  // 9. Follow-up contextual cues ("What about its generation?", "Can I increase it?", "Solar capacity." right after asking which metric!)
  if (
    isFollowUpInActiveThread ||
    (context.pendingOffer && /^(solar capacity|capacity|generation|energy generation|consumption|rooftop|rooftop data|financials|savings)$/i.test(q))
  ) {
    return { intent: 'followup', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: true };
  }

  // 10. General Solar Education (only when NOT explicitly querying saved/our DB metrics)
  if (
    /\b(what is solar|how does solar|how do solar panels|solar capacity|solar energy|photovoltaic|solar panel|solar inverter|rooftop solar|irradiance|peak sun hours|net metering|panel efficiency|degradation|off[-\s]?grid|on[-\s]?grid|hybrid solar|battery storage|explain solar|lcoe|bifacial|topcon|mono\s*perc|cleaning|maintenance|carbon|co2|roi|payback)\b/i.test(
      q,
    ) &&
    !/\b(our|my|saved|recorded|projects|database)\b/i.test(q)
  ) {
    return { intent: 'solar_knowledge', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  if (!hasSolarOrEnergyConcept && !isFollowUpInActiveThread && tokens.length >= 2) {
    // Check Bayes fallback vs polite out-of-scope
    if (nlpScoreIntent === 'out_of_scope') {
      return { intent: 'out_of_scope', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
    }
    // Any other completely non-solar question -> polite redirect
    return { intent: 'out_of_scope', normalizedText, tokens, nlpScoreIntent, isShortFollowUp: false };
  }

  return {
    intent: nlpScoreIntent as ChatIntent,
    normalizedText,
    tokens,
    nlpScoreIntent,
    isShortFollowUp: false,
  };
}
