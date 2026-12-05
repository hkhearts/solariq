export type ChatIntent =
  | 'greeting'
  | 'farewell'
  | 'gratitude'
  | 'acknowledgement'
  | 'general_conversation'
  | 'solar_knowledge'
  | 'platform_info'
  | 'project_info'
  | 'metrics_discovery'
  | 'data_retrieval'
  | 'data_analysis'
  | 'comparison'
  | 'calculation'
  | 'estimation'
  | 'rooftop_feasibility'
  | 'dataset_info'
  | 'followup'
  | 'out_of_scope'
  | 'unavailable_telemetry';

export type ChatTopic =
  | 'overview'
  | 'platform_info'
  | 'metrics_discovery'
  | 'capacity'
  | 'generation'
  | 'consumption'
  | 'rooftop'
  | 'financial'
  | 'boq'
  | 'comparison'
  | 'scheme'
  | 'documents'
  | 'solar_knowledge'
  | 'calculation'
  | 'feasibility'
  | 'export';

export type ProjectModuleFilter = 'residential' | 'commercial' | 'satellite';

export interface CalculationInputs {
  capacityKw?: number;
  tariffPerKwh?: number;
  monthlyBillInr?: number;
  rooftopAreaSqft?: number;
  rooftopAreaSqm?: number;
  usableRatio?: number;
  peakSunHours?: number;
  performanceRatio?: number;
  category?: 'residential' | 'commercial' | 'industrial';
  facilityType?: string;
  timeframePreference?: 'daily' | 'monthly' | 'annual';
}

export interface CalculationResult {
  capacityKw: number;
  tariffPerKwh: number;
  peakSunHours: number;
  performanceRatio: number;
  dailyGenerationKwh: number;
  monthlyGenerationKwh: number;
  annualGenerationKwh: number;
  monthlySavingsInr: number;
  annualSavingsInr: number;
  grossCostInr: number;
  subsidyInr: number;
  netCostInr: number;
  paybackYears: number;
  roiPct: number;
  co2TonnesPerYear: number;
  treesEquivalent: number;
  panelCountEstimate?: number;
  usableAreaSqm?: number;
  assumptions: string[];
  usedDefaultTariff: boolean;
}

export type PendingOfferType =
  | 'explain_or_retrieve_metrics'
  | 'retrieve_capacity_records'
  | 'explain_specific_metric'
  | 'estimate_facility_capacity'
  | 'refine_calculation_with_tariff'
  | 'compare_scenarios'
  | 'explore_solar_or_projects';

export interface ConversationContext {
  userId?: string;
  sessionId?: string;
  conversationId?: string;
  currentIntent?: ChatIntent;
  lastIntent?: ChatIntent;
  focusedProjectId?: string | null;
  lastProjectIds?: string[];
  lastTopic?: ChatTopic;
  lastMetric?: 'capacity' | 'generation' | 'savings' | 'payback' | 'roi' | 'rooftop' | 'consumption';
  selectedDataset?: ProjectModuleFilter | 'all' | null;
  lastModuleFilter?: ProjectModuleFilter | null;
  lastRankedMetric?: 'capacity' | 'generation' | 'savings' | 'payback' | 'roi' | 'rooftop';
  activeFilters?: Record<string, string | number | boolean>;
  pendingClarification?: string | null;
  pendingOffer?: PendingOfferType | null;
  lastExplainedConcept?: string | null;
  facilityHistory?: string[];
  lastFacilityTopic?: string | null;
  calcInputs?: CalculationInputs;
  lastCalcResult?: CalculationResult;
  previousCalcInputs?: CalculationInputs;
  previousCalcResult?: CalculationResult;
}

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  content: string;
  intent?: ChatIntent;
  createdAt?: string;
}

export interface RedisSessionRecord {
  userId: string;
  sessionId: string;
  activeConversationId: string | null;
  lastActiveAt: string;
  ttlSeconds: number;
}
