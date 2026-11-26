export type TimeframeKey = 'M5' | 'M15' | 'H1' | 'H4' | 'D1';

export type OperatingMode = 'NORMAL' | 'DEEP_ANALYSIS' | 'HIGH_RISK';

export type Stance = 'BULLISH' | 'BEARISH' | 'NEUTRAL' | 'HIGH_RISK';

export type FinalDecisionStatus = 'BUY' | 'SELL' | 'WAIT' | 'NO_TRADE';

export type AgentId = 'structure' | 'volume' | 'liquidity' | 'macro' | 'bull' | 'bear';

export type LanguageCode = 'en' | 'ar';

export interface Candle {
  t: string;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export interface PriceZone {
  low: number;
  high: number;
  status: string;
}

export interface LiquidityLevel {
  price: number;
  swept: boolean;
}

export interface CommodityData {
  meta: {
    symbol: string;
    digits: number;
    market_session: string;
    in_killzone: boolean;
    bid: number;
    ask: number;
    spread_points: number;
    spread_usd: number;
    spread_status: string;
    daily_change_percent: number;
    contract_specs: {
      contract_size: number;
      tick_value: number;
      tick_size: number;
      min_lot: number;
      lot_step: number;
    };
  };
  basis: {
    futures_price: number | null;
    basis_spread_usd: number | null;
  };
  quant_regime: {
    hurst_m15: number;
    hurst_h1: number;
    detected_regime: string;
    atr_14: {
      M5: number;
      M15: number;
      H1: number;
      D1: number;
    };
    adr_14: number;
    daily_range_exhaustion_pct: number;
  };
  indicators: {
    ema20_m15: number;
    ema50_m15: number;
    ema200_h1: number;
    rsi14_m15: number;
    rsi14_h1: number;
    corr_dxy_h1: number;
    corr_xag_h1: number;
  };
  microstructure_volume: {
    poc_level: number;
    va_high: number;
    va_low: number;
    daily_vwap: number;
    vwap_upper_1sd: number;
    vwap_lower_1sd: number;
    vwap_upper_2sd: number;
    vwap_lower_2sd: number;
    vwap_slope: string;
    synthetic_cvd_session: number;
    synthetic_cvd_m15: number;
    rvol_m15: number;
    dom_buy_pressure_pct: number | null;
    state: string;
  };
  smc_structure: {
    macro: {
      tf: string;
      trend_bias: string;
      bos_level: number;
      choch_level: number;
      nearest_fvg_bullish: PriceZone | null;
      nearest_fvg_bearish: PriceZone | null;
      nearest_ob_bullish: PriceZone | null;
      nearest_ob_bearish: PriceZone | null;
    };
    micro: {
      tf: string;
      trend_bias: string;
      bos_level: number;
      choch_level: number;
      nearest_fvg_bullish: PriceZone | null;
      nearest_fvg_bearish: PriceZone | null;
      nearest_ob_bullish: PriceZone | null;
      nearest_ob_bearish: PriceZone | null;
    };
  };
  liquidity_pools: {
    ny_midnight_open: number;
    ny_830_am_open: number;
    pdh: LiquidityLevel;
    pdl: LiquidityLevel;
    pwh: LiquidityLevel;
    pwl: LiquidityLevel;
    asian_high: LiquidityLevel;
    asian_low: LiquidityLevel;
    london_high: LiquidityLevel;
    london_low: LiquidityLevel;
  };
  candles_data: Record<TimeframeKey, Candle[]>;
}

export interface Mt5QuantPayload {
  schema_version: string;
  broker: string;
  utc_timestamp: string;
  server_utc_offset_hours: number;
  target_strategy: string;
  intermarket: {
    dxy_price: number;
    dxy_change_pct: number;
    xau_xag_ratio: number;
  };
  commodities: Record<string, CommodityData>;
  diagnostics?: {
    processing_time_sec: number;
    status: string;
  };
}

export interface EconomicEvent {
  id: string;
  title: string;
  currency: 'USD' | 'XAU' | 'EUR' | 'GBP';
  impact: 'HIGH' | 'MEDIUM' | 'LOW';
  minutesUntil: number;
  forecast: string;
  previous: string;
  active: boolean;
}

export interface DataQualityWarning {
  code: string;
  severity: 'CRITICAL' | 'WARNING' | 'INFO';
  message: string;
}

export interface DataQualityAudit {
  snapshotId: string;
  syncStatus: 'SYNCHRONIZED' | 'DEGRADED' | 'STALE';
  isStale: boolean;
  ageMinutes: number;
  treatAsHistoricalSnapshot: boolean;
  missingFields: string[];
  warnings: DataQualityWarning[];
  activeHighImpactNews: EconomicEvent[];
  qualityScore: number; // 0-100
}

export interface SpecialistReport {
  agentId: 'structure' | 'volume' | 'liquidity' | 'macro';
  name: string;
  role: string;
  stance: Stance;
  analyticalConfidence: number; // 0-100
  summary: string;
  keyEvidence: string[];
  riskFlags: string[];
  referencedPrice: number;
  lockedAt: string;
}

export interface DirectionalCaseReport {
  agentId: 'bull' | 'bear';
  name: string;
  stance: 'BULLISH' | 'BEARISH';
  evidenceStrength: number; // 0-100
  thesis: string;
  supportingEvidence: string[];
  weaknesses: string[];
  invalidationPrice: number;
  invalidationCondition: string;
  targetPrice: number;
  referencedPrice: number;
  lockedAt: string;
}

export interface DebateChallenge {
  speaker: 'bull' | 'bear';
  targetPoint: string;
  rebuttal: string;
  citedMetrics: string[];
}

export interface EvidenceReviewItem {
  reviewer: 'structure' | 'volume' | 'liquidity';
  bullRebuttalVerdict: 'DATA_BACKED' | 'PARTIAL' | 'RHETORIC';
  bearRebuttalVerdict: 'DATA_BACKED' | 'PARTIAL' | 'RHETORIC';
  note: string;
}

export interface DebateTranscript {
  mode: OperatingMode;
  round1LockedAt: string;
  round2Challenges: DebateChallenge[];
  round3Reviews: EvidenceReviewItem[];
  skippedReason?: string;
}

export interface ContradictionItem {
  id: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  agentsInvolved: string[];
  description: string;
  dataReference: string;
}

export interface TechnicalJudgeResult {
  leaning: 'BUY' | 'SELL' | 'WAIT';
  winningSide: 'BULL' | 'BEAR' | 'SPLIT';
  technicalScore: number; // 0-100
  rationale: string;
  keyConflict: string;
}

export interface RiskGuardianResult {
  vetoTriggered: boolean;
  riskLevel: 'LOW' | 'ELEVATED' | 'CRITICAL';
  statusHeadline: string;
  blockers: string[];
  warnings: string[];
  recommendedCap: FinalDecisionStatus | 'NONE';
}

export interface FinalDecisionResult {
  status: FinalDecisionStatus;
  headline: string;
  explanation: string;
  rejectionReason: string | null;
  bullCalibratedScore: number;
  bearCalibratedScore: number;
  consensusSpread: number;
  actionablePlan: {
    entryZone: string | null;
    invalidation: string | null;
    targetZone: string | null;
    positionNote: string;
  };
}

export interface OutcomeEvaluation {
  evaluatedAt: string;
  result: 'VALIDATED' | 'INVALIDATED' | 'EXPIRED_FLAT';
  exitPrice: number;
  errorSource: 'NONE' | 'ANALYSIS' | 'TIMING' | 'MARKET_DATA';
  notes: string;
  agentCorrectness: Record<AgentId, boolean>;
}

export interface CommitteeRunRecord {
  id: string;
  createdAt: string;
  source: 'GEMINI_AI' | 'QUANT_BASELINE';
  modelUsed: string;
  language: LanguageCode;
  symbol: string;
  timeframe: TimeframeKey;
  mode: OperatingMode;
  priceAtAnalysis: number;
  marketRegime: string;
  session: string;
  hadNewsRisk: boolean;
  dataAudit: DataQualityAudit;
  specialists: SpecialistReport[];
  bullCase: DirectionalCaseReport;
  bearCase: DirectionalCaseReport;
  debate: DebateTranscript;
  contradictions: ContradictionItem[];
  technicalJudge: TechnicalJudgeResult;
  riskGuardian: RiskGuardianResult;
  finalDecision: FinalDecisionResult;
  outcome: OutcomeEvaluation | null;
}

export interface AgentReliabilityMetric {
  agentId: AgentId;
  label: string;
  role: string;
  historicalReliability: number; // 0-100 %
  evaluatedCount: number;
  wins: number;
  avgAnalyticalConfidence: number;
  calibrationGap: number; // analytical - reliability (overconfidence metric)
}
