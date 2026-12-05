import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  auditDataQuality,
  buildDomainSlices,
  evaluateConsistency,
  evaluateRiskGuardian,
  recalculateAgentReliability,
  resolveFinalDecision,
} from '../src/engine/quant.ts';
import type {
  CommitteeRunRecord,
  ContradictionItem,
  DebateChallenge,
  DirectionalCaseReport,
  EconomicEvent,
  EvidenceReviewItem,
  LanguageCode,
  Mt5QuantPayload,
  OperatingMode,
  SpecialistReport,
  Stance,
  TechnicalJudgeResult,
  TimeframeKey,
} from '../src/engine/types.ts';

const MODEL_CANDIDATES = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-4-neon',
] as const;

export class GeminiRateLimitError extends Error {
  public readonly retryAfterSeconds: number;
  public readonly statusCode: 429 | 503;

  constructor(message: string, retryAfterSeconds: number, statusCode: 429 | 503) {
    super(message);
    this.name = 'GeminiRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
    this.statusCode = statusCode;
  }
}

function resolveGeminiApiKeys(overrideKeys?: string[]): string[] {
  const candidates: string[] = [];
  if (Array.isArray(overrideKeys)) {
    for (const k of overrideKeys) {
      const trimmed = (k || '').trim();
      if (trimmed && trimmed !== 'MY_GEMINI_API_KEY') candidates.push(trimmed);
    }
  }
  const envPrimary = (process.env.GEMINI_API_KEY || '').trim();
  if (envPrimary && envPrimary !== 'MY_GEMINI_API_KEY') candidates.push(envPrimary);
  const envBackup = (process.env.GEMINI_API_KEY_2 || '').trim();
  if (envBackup && envBackup !== 'MY_GEMINI_API_KEY') candidates.push(envBackup);
  const api2Key = (process.env.API2_API_KEY || '').trim();
  const api2Url = (process.env.API2_URL || process.env.API2_HEALTH_URL || '').toLowerCase();
  if (api2Key && (api2Key.startsWith('AIza') || api2Url.includes('generativelanguage.googleapis.com'))) {
    candidates.push(api2Key);
  }
  return Array.from(new Set(candidates));
}

function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function langDirective(language: LanguageCode): string {
  return language === 'ar'
    ? 'Write all explanatory prose (summary, thesis, rationale, notes, keyEvidence, riskFlags, weaknesses) in clear, concise professional Arabic while keeping standard trading symbols/acronyms (XAUUSD, BOS, CHoCH, FVG, VWAP, POC, CVD, RVOL, ADR, DXY, PDL, PWL) in English.'
    : 'Write all explanatory prose in crisp, concise institutional English. Be direct and quantitative — cite exact numbers from the snapshot.';
}

function parseRetrySeconds(errText: string): number {
  const match =
    errText.match(/retry in\s+([\d.]+)s/i) || errText.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (match && match[1]) {
    const secs = Math.ceil(Number(match[1]));
    if (Number.isFinite(secs) && secs > 0) {
      return Math.max(8, Math.min(60, secs));
    }
  }
  return 15;
}

function formatFriendlyGeminiError(err: unknown, language: LanguageCode): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (
    raw.includes('503') ||
    raw.includes('UNAVAILABLE') ||
    raw.toLowerCase().includes('high demand') ||
    raw.toLowerCase().includes('overloaded')
  ) {
    const waitSecs = parseRetrySeconds(raw);
    return new GeminiRateLimitError(
      language === 'ar'
        ? `جميع نماذج Gemini الرسمية تشهد ضغطاً مؤقتاً حالياً (503). سيعاد تفعيل الزر تلقائياً خلال ${waitSecs} ثانية.`
        : `All official Gemini fallback models are experiencing a temporary high-demand spike (503). Cooldown active for ${waitSecs}s.`,
      waitSecs,
      503,
    );
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    const waitSecs = parseRetrySeconds(raw);
    return new GeminiRateLimitError(
      language === 'ar'
        ? `تم استنفاد الحصة المجانية المؤقتة عبر جميع نماذج Gemini الاحتياطية. انتظر ${waitSecs} ثانية حتى ينتهي العداد، أو فعّل الفوترة لمفتاحك في Settings > Secrets.`
        : `Temporary Free Tier rate limit reached across all official Gemini fallback models. Wait ${waitSecs}s for the cooldown timer, or enable billing in Settings > Secrets.`,
      waitSecs,
      429,
    );
  }
  if (raw.includes('403') || raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID')) {
    return new Error(
      language === 'ar'
        ? 'مفتاح Gemini API غير صالح أو يفتقر للصلاحيات. تحقق منه من لوحة Settings > Secrets.'
        : 'Gemini API key is invalid or lacks permission. Please verify your API key in Settings > Secrets.',
    );
  }
  return err instanceof Error ? err : new Error(raw);
}

/**
 * Executes a structured Gemini request with INSTANT (0ms) failover across official
 * Gemini model buckets (`gemini-4-hydrogen` -> `gemini-3.1-flash-lite` -> `gemini-4-neon`)
 * when 429 rate limits or 503 high-demand spikes occur.
 */
async function generateStructuredJson<T>(
  clients: GoogleGenAI[],
  systemInstruction: string,
  userPrompt: string,
  responseSchema: Record<string, unknown>,
  thinkingLevel: ThinkingLevel,
  language: LanguageCode,
  onModelUsed?: (model: string) => void,
): Promise<T> {
  let lastError: unknown;

  for (let cIdx = 0; cIdx < clients.length; cIdx += 1) {
    const ai = clients[cIdx];
    for (let mIdx = 0; mIdx < MODEL_CANDIDATES.length; mIdx += 1) {
    const model = MODEL_CANDIDATES[mIdx];
    try {
      const config: Record<string, unknown> = {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema,
      };
      if (model !== 'gemini-3.1-flash-lite') {
        config.thinkingConfig = { thinkingLevel };
      }

      const response = await ai.models.generateContent({
        model,
        contents: userPrompt,
        config,
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        throw new Error(`Gemini (${model}) returned an empty response.`);
      }
      onModelUsed?.(model);
      return JSON.parse(text) as T;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.toLowerCase().includes('high demand') ||
        msg.toLowerCase().includes('overloaded');

      if (isTransient && mIdx < MODEL_CANDIDATES.length - 1) {
        continue;
      }
      if (cIdx < clients.length - 1) {
        // Failover to backup Gemini API key
        break;
      }

      throw formatFriendlyGeminiError(lastError, language);
    }
  }
  }

  throw formatFriendlyGeminiError(lastError, language);
}

const SINGLE_SPECIALIST_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    stance: {
      type: Type.STRING,
      description: 'Must be one of: BULLISH, BEARISH, NEUTRAL, HIGH_RISK',
    },
    analyticalConfidence: {
      type: Type.INTEGER,
      description: 'Evidence strength from 0 to 100 grounded strictly in this specialist domain.',
    },
    summary: { type: Type.STRING, description: '2 concise sentences summarizing this specialist verdict.' },
    keyEvidence: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Exactly 3 short quantitative evidence bullets citing exact numbers.',
    },
    riskFlags: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '1-2 specific blind spots, data gaps, or trap warnings.',
    },
    referencedPrice: {
      type: Type.NUMBER,
      description: 'Exact current bid price from the synchronized snapshot.',
    },
  },
  required: ['stance', 'analyticalConfidence', 'summary', 'keyEvidence', 'riskFlags', 'referencedPrice'],
};

const DIRECTIONAL_CASE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    evidenceStrength: {
      type: Type.INTEGER,
      description: 'Honest 0-100 score of how strong this directional case really is (do NOT inflate).',
    },
    thesis: { type: Type.STRING, description: 'Concise 2-3 sentence core thesis.' },
    supportingEvidence: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 concrete data-backed supporting bullets.',
    },
    weaknesses: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '2 honest weaknesses or counter-factors against this case.',
    },
    invalidationPrice: {
      type: Type.NUMBER,
      description: 'Exact price level that invalidates this thesis (below bid for Bull, above bid for Bear).',
    },
    invalidationCondition: { type: Type.STRING, description: 'Short invalidation trigger rule.' },
    targetPrice: { type: Type.NUMBER, description: 'Realistic quantitative target price.' },
    referencedPrice: { type: Type.NUMBER, description: 'Exact current bid price from snapshot.' },
  },
  required: [
    'evidenceStrength',
    'thesis',
    'supportingEvidence',
    'weaknesses',
    'invalidationPrice',
    'invalidationCondition',
    'targetPrice',
    'referencedPrice',
  ],
};

const STAGE1_LOCK_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    structure: SINGLE_SPECIALIST_SCHEMA,
    volume: SINGLE_SPECIALIST_SCHEMA,
    liquidity: SINGLE_SPECIALIST_SCHEMA,
    macro: SINGLE_SPECIALIST_SCHEMA,
    bullCase: DIRECTIONAL_CASE_SCHEMA,
    bearCase: DIRECTIONAL_CASE_SCHEMA,
  },
  required: ['structure', 'volume', 'liquidity', 'macro', 'bullCase', 'bearCase'],
};

const DEBATE_AUDIT_AND_JUDGE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    round2Challenges: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          speaker: { type: Type.STRING, description: 'bull or bear' },
          targetPoint: { type: Type.STRING, description: 'Strongest opponent argument challenged.' },
          rebuttal: { type: Type.STRING, description: 'Direct 2-sentence data-backed counterargument.' },
          citedMetrics: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2-3 exact numeric metrics cited.',
          },
        },
        required: ['speaker', 'targetPoint', 'rebuttal', 'citedMetrics'],
      },
      description: 'Exactly 2 challenges (one from bull challenging bear, one from bear challenging bull). Empty array if HIGH_RISK mode.',
    },
    reviews: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          reviewer: { type: Type.STRING, description: 'structure, volume, or liquidity' },
          bullRebuttalVerdict: { type: Type.STRING, description: 'DATA_BACKED, PARTIAL, or RHETORIC' },
          bearRebuttalVerdict: { type: Type.STRING, description: 'DATA_BACKED, PARTIAL, or RHETORIC' },
          note: { type: Type.STRING, description: '1-sentence audit note.' },
        },
        required: ['reviewer', 'bullRebuttalVerdict', 'bearRebuttalVerdict', 'note'],
      },
    },
    aiContradictions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          severity: { type: Type.STRING, description: 'HIGH, MEDIUM, or LOW' },
          agentsInvolved: { type: Type.ARRAY, items: { type: Type.STRING } },
          description: { type: Type.STRING },
          dataReference: { type: Type.STRING },
        },
        required: ['severity', 'agentsInvolved', 'description', 'dataReference'],
      },
    },
    technicalJudge: {
      type: Type.OBJECT,
      properties: {
        leaning: { type: Type.STRING, description: 'BUY, SELL, or WAIT' },
        winningSide: { type: Type.STRING, description: 'BULL, BEAR, or SPLIT' },
        technicalScore: { type: Type.INTEGER, description: '0-100 technical clarity score.' },
        rationale: { type: Type.STRING, description: '2-3 sentence clear technical judge explanation.' },
        keyConflict: { type: Type.STRING, description: '1-sentence summary of the primary unresolved conflict.' },
      },
      required: ['leaning', 'winningSide', 'technicalScore', 'rationale', 'keyConflict'],
    },
  },
  required: ['round2Challenges', 'reviews', 'aiContradictions', 'technicalJudge'],
};

const UNIFIED_COMMITTEE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    ...STAGE1_LOCK_SCHEMA.properties,
    ...DEBATE_AUDIT_AND_JUDGE_SCHEMA.properties,
  },
  required: [...STAGE1_LOCK_SCHEMA.required, ...DEBATE_AUDIT_AND_JUDGE_SCHEMA.required],
};

function clampScore(v: number): number {
  return Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
}

function normalizeStance(raw: string): Stance {
  const upper = (raw || '').toUpperCase().trim();
  if (upper === 'BULLISH' || upper === 'BEARISH' || upper === 'NEUTRAL' || upper === 'HIGH_RISK') {
    return upper;
  }
  return 'NEUTRAL';
}

type SpecialistRaw = Omit<SpecialistReport, 'agentId' | 'name' | 'role' | 'lockedAt'>;
type DirectionalCaseRaw = Omit<DirectionalCaseReport, 'agentId' | 'name' | 'stance' | 'lockedAt'>;
type JudgeBundleRaw = {
  round2Challenges: DebateChallenge[];
  reviews: EvidenceReviewItem[];
  aiContradictions: Array<{
    severity: 'HIGH' | 'MEDIUM' | 'LOW';
    agentsInvolved: string[];
    description: string;
    dataReference: string;
  }>;
  technicalJudge: TechnicalJudgeResult;
};

/**
 * Adaptive Quota-Smart Multi-Agent Committee:
 * - NORMAL / HIGH_RISK: 1 unified structured Gemini API call (5x higher Free Tier throughput)
 * - DEEP_ANALYSIS: 2 structured Gemini API calls (Stage 1 Lock -> Stage 2 Debate/Audit/Judge)
 * Always finishes with 100% deterministic local Consistency Audit, Risk Guardian Veto, and Dual Confidence.
 */
export async function runLiveCommittee(params: {
  payload: Mt5QuantPayload;
  symbol: string;
  timeframe: TimeframeKey;
  mode: OperatingMode;
  language: LanguageCode;
  calendar: EconomicEvent[];
  history: CommitteeRunRecord[];
  treatAsHistoricalSnapshot: boolean;
  overrideApiKeys?: string[];
}): Promise<CommitteeRunRecord> {
  const { payload, symbol, timeframe, mode, language, calendar, history, treatAsHistoricalSnapshot, overrideApiKeys } = params;
  const commodity = payload.commodities[symbol];
  if (!commodity) {
    throw new Error(`Symbol ${symbol} not found in MT5 dataset.`);
  }

  const apiKeys = resolveGeminiApiKeys(overrideApiKeys);
  if (apiKeys.length === 0) {
    throw new Error(
      language === 'ar'
        ? 'مفتاح GEMINI_API_KEY غير مهيأ. أضفه في Railway Variables أو من تبويب مراقبة النظام.'
        : 'GEMINI_API_KEY is not configured. Configure it in Railway Variables or System Monitor.',
    );
  }
  const ai = apiKeys.map((k) => createGeminiClient(k));
  const audit = auditDataQuality(payload, symbol, calendar, { treatAsHistoricalSnapshot });
  const slices = buildDomainSlices(payload, symbol, calendar);
  const langRule = langDirective(language);
  const modelsUsed = new Set<string>();
  const trackModel = (m: string) => {
    modelsUsed.add(m);
  };

  let stage1Raw: {
    structure: SpecialistRaw;
    volume: SpecialistRaw;
    liquidity: SpecialistRaw;
    macro: SpecialistRaw;
    bullCase: DirectionalCaseRaw;
    bearCase: DirectionalCaseRaw;
  };
  let judgeBundle: JudgeBundleRaw;
  let stage1Lock = new Date().toISOString();

  const snapshotEnvelope = {
    mode,
    snapshotId: audit.snapshotId,
    snapshotBid: commodity.meta.bid,
    dataQuality: { syncStatus: audit.syncStatus, warnings: audit.warnings },
    marketMeta: slices.snapshotMeta,
    domainSlices: {
      structureSlice: slices.structureSlice,
      volumeSlice: slices.volumeSlice,
      liquiditySlice: slices.liquiditySlice,
      macroSlice: slices.macroSlice,
    },
  };

  if (mode === 'DEEP_ANALYSIS') {
    // DEEP ANALYSIS: 2 API Calls (Stage 1 Independent Lock -> Stage 2 Cross-Challenge Debate & Arbitration)
    stage1Raw = await generateStructuredJson<typeof stage1Raw>(
      ai,
      `You are executing Stage 1 of an institutional trading committee for ${symbol} (Mode: DEEP_ANALYSIS).
Produce 4 STRICTLY INDEPENDENT domain specialist reports, followed by locked blind Bull and Bear cases:
- structure: Analyze ONLY SMC structure (H1/M15 trend bias, BOS, CHoCH, FVG, Order Blocks, EMAs, Hurst regime).
- volume: Analyze ONLY volume profile (POC, VAH, VAL), VWAP & SD bands, synthetic CVD, RVOL, and DOM availability (never invent DOM values if null).
- liquidity: Analyze ONLY liquidity pools (PDH/PDL, PWH/PWL, Asian/London highs & lows, NY opens), swept vs unswept stops, and trap risk.
- macro: Analyze ONLY intermarket drivers (DXY, XAU/XAG ratio, Silver correlation, Basis spread), session killzone timing, daily range exhaustion, and Economic Calendar risk. Use HIGH_RISK stance if imminent high-impact news or extreme exhaustion threatens trading.
- bullCase: Strongest honest BULLISH hypothesis grounded in the snapshot. Be brutally honest in weaknesses and evidenceStrength. invalidationPrice MUST be strictly BELOW current bid (${commodity.meta.bid}).
- bearCase: Strongest honest BEARISH hypothesis grounded in the snapshot. Be brutally honest in weaknesses and evidenceStrength. invalidationPrice MUST be strictly ABOVE current bid (${commodity.meta.bid}).
Do not mimic stances across specialists; allow disagreement. ${langRule}`,
      JSON.stringify(snapshotEnvelope),
      STAGE1_LOCK_SCHEMA,
      ThinkingLevel.MEDIUM,
      language,
      trackModel,
    );
    stage1Lock = new Date().toISOString();

    judgeBundle = await generateStructuredJson<JudgeBundleRaw>(
      ai,
      `You execute Stage 2 (Post-Lock Debate, Consistency Audit & Level 1 Technical Judge) for ${symbol}:
1. Round 2 Challenges: Generate 2 data-backed cross-challenges: Bull challenging Bear's single strongest point using verified snapshot numbers, and Bear challenging Bull's single strongest point.
2. Round 3 Evidence Review: Have Structure, Volume, and Liquidity reviewers judge whether Bull and Bear rebuttals are DATA_BACKED, PARTIAL, or RHETORIC.
3. Consistency Auditor: Identify genuine logical contradictions across specialists and Bull/Bear (never suggest BUY/SELL in contradictions).
4. Level 1 Technical Judge: Weigh Structure, Volume, Liquidity, Timing, and Debate evidence to determine technical leaning (BUY, SELL, or WAIT). Output WAIT if evidence is divided or trap risk dominates. ${langRule}`,
      JSON.stringify({
        mode,
        snapshotId: audit.snapshotId,
        snapshotBid: commodity.meta.bid,
        dataQuality: { syncStatus: audit.syncStatus, warnings: audit.warnings },
        lockedStage1: stage1Raw,
      }),
      DEBATE_AUDIT_AND_JUDGE_SCHEMA,
      ThinkingLevel.MEDIUM,
      language,
      trackModel,
    );
  } else {
    // NORMAL & HIGH_RISK: 1 Unified Structured Gemini API Call (5x Free Tier throughput)
    const unified = await generateStructuredJson<typeof stage1Raw & JudgeBundleRaw>(
      ai,
      `You are executing the complete institutional multi-agent gold trading committee for ${symbol} (Mode: ${mode}) in one structured pass with strict internal separation between stages:
1. 4 Independent Specialists (each cites ONLY its own isolated domain slice; allow genuine disagreement; never invent null DOM values):
   - structure (SMC H1/M15, BOS, CHoCH, FVG, OB, EMAs, Hurst)
   - volume (POC, VAH/VAL, VWAP, CVD, RVOL, DOM)
   - liquidity (PDH/PDL, PWH/PWL, Asian/London pools, sweep traps)
   - macro (DXY, XAU/XAG, Silver corr, Basis, session killzone, ADR exhaustion, Economic Calendar; use HIGH_RISK if imminent high-impact news or extreme exhaustion)
2. Locked Directional Cases:
   - bullCase: Honest bullish hypothesis, realistic evidenceStrength (0-100), invalidationPrice STRICTLY BELOW current bid (${commodity.meta.bid}).
   - bearCase: Honest bearish hypothesis, realistic evidenceStrength (0-100), invalidationPrice STRICTLY ABOVE current bid (${commodity.meta.bid}).
3. Debate & Evidence Audit:
   - round2Challenges: If mode is HIGH_RISK return []. Otherwise generate 2 sharp data-backed cross-challenges (1 bull vs bear, 1 bear vs bull).
   - reviews: If mode is HIGH_RISK return []. Otherwise Structure, Volume, Liquidity rate each side as DATA_BACKED, PARTIAL, or RHETORIC.
   - aiContradictions: Genuine logical conflicts between agents.
4. Level 1 Technical Judge: Weigh all evidence honestly (BUY, SELL, or WAIT; default to WAIT if divided or thin liquidity). ${langRule}`,
      JSON.stringify(snapshotEnvelope),
      UNIFIED_COMMITTEE_SCHEMA,
      ThinkingLevel.LOW,
      language,
      trackModel,
    );
    stage1Lock = new Date().toISOString();
    stage1Raw = {
      structure: unified.structure,
      volume: unified.volume,
      liquidity: unified.liquidity,
      macro: unified.macro,
      bullCase: unified.bullCase,
      bearCase: unified.bearCase,
    };
    judgeBundle = {
      round2Challenges: unified.round2Challenges,
      reviews: unified.reviews,
      aiContradictions: unified.aiContradictions,
      technicalJudge: unified.technicalJudge,
    };
  }

  const specialists: SpecialistReport[] = [
    {
      agentId: 'structure',
      name: 'Structure Agent',
      role: 'Market Structure & SMC',
      ...stage1Raw.structure,
      stance: normalizeStance(stage1Raw.structure.stance),
      analyticalConfidence: clampScore(stage1Raw.structure.analyticalConfidence),
      lockedAt: stage1Lock,
    },
    {
      agentId: 'volume',
      name: 'Volume Agent',
      role: 'Volume Profile & Order Flow',
      ...stage1Raw.volume,
      stance: normalizeStance(stage1Raw.volume.stance),
      analyticalConfidence: clampScore(stage1Raw.volume.analyticalConfidence),
      lockedAt: stage1Lock,
    },
    {
      agentId: 'liquidity',
      name: 'Liquidity Agent',
      role: 'Liquidity Pools & Sweep Traps',
      ...stage1Raw.liquidity,
      stance: normalizeStance(stage1Raw.liquidity.stance),
      analyticalConfidence: clampScore(stage1Raw.liquidity.analyticalConfidence),
      lockedAt: stage1Lock,
    },
    {
      agentId: 'macro',
      name: 'Macro Agent',
      role: 'Intermarket, Basis & News',
      ...stage1Raw.macro,
      stance: normalizeStance(stage1Raw.macro.stance),
      analyticalConfidence: clampScore(stage1Raw.macro.analyticalConfidence),
      lockedAt: stage1Lock,
    },
  ];

  const bullCase: DirectionalCaseReport = {
    agentId: 'bull',
    name: 'Bull Agent',
    stance: 'BULLISH',
    ...stage1Raw.bullCase,
    evidenceStrength: clampScore(stage1Raw.bullCase.evidenceStrength),
    lockedAt: stage1Lock,
  };
  const bearCase: DirectionalCaseReport = {
    agentId: 'bear',
    name: 'Bear Agent',
    stance: 'BEARISH',
    ...stage1Raw.bearCase,
    evidenceStrength: clampScore(stage1Raw.bearCase.evidenceStrength),
    lockedAt: stage1Lock,
  };

  const round2Challenges: DebateChallenge[] =
    mode === 'HIGH_RISK'
      ? []
      : (judgeBundle.round2Challenges ?? []).map((ch) => ({
          speaker: ch.speaker === 'bull' ? 'bull' : 'bear',
          targetPoint: ch.targetPoint,
          rebuttal: ch.rebuttal,
          citedMetrics: ch.citedMetrics ?? [],
        }));

  // Merge deterministic rule-based contradictions with Gemini Consistency Auditor findings
  const ruleContradictions = evaluateConsistency(specialists, bullCase, bearCase, commodity, audit);
  const aiContradictions: ContradictionItem[] = (judgeBundle.aiContradictions ?? [])
    .slice(0, 4)
    .map((c, idx) => ({
      id: `ai-audit-${idx + 1}`,
      severity: c.severity === 'HIGH' || c.severity === 'MEDIUM' ? c.severity : 'LOW',
      agentsInvolved: c.agentsInvolved ?? ['Committee'],
      description: c.description,
      dataReference: c.dataReference,
    }));

  const contradictions: ContradictionItem[] = [...ruleContradictions, ...aiContradictions];

  const technicalJudge: TechnicalJudgeResult = {
    leaning:
      judgeBundle.technicalJudge.leaning === 'BUY' || judgeBundle.technicalJudge.leaning === 'SELL'
        ? judgeBundle.technicalJudge.leaning
        : 'WAIT',
    winningSide:
      judgeBundle.technicalJudge.winningSide === 'BULL' ||
      judgeBundle.technicalJudge.winningSide === 'BEAR'
        ? judgeBundle.technicalJudge.winningSide
        : 'SPLIT',
    technicalScore: clampScore(judgeBundle.technicalJudge.technicalScore),
    rationale: judgeBundle.technicalJudge.rationale,
    keyConflict: judgeBundle.technicalJudge.keyConflict,
  };

  // LEVEL 2: Deterministic Risk Guardian (VETO power — AI Judge cannot bypass!)
  const riskGuardian = evaluateRiskGuardian(
    commodity,
    audit,
    mode,
    contradictions,
    bullCase.evidenceStrength,
    bearCase.evidenceStrength,
  );

  // LEVEL 3: Final Decision Engine with Dual Confidence calibration from Agent Memory
  const reliability = recalculateAgentReliability(history);
  const finalDecision = resolveFinalDecision(
    technicalJudge,
    riskGuardian,
    bullCase,
    bearCase,
    reliability,
    language,
  );

  return {
    id: `RUN-${Date.now().toString(36).toUpperCase()}`,
    createdAt: new Date().toISOString(),
    source: 'GEMINI_AI',
    modelUsed: Array.from(modelsUsed).join(' + ') || MODEL_CANDIDATES[0],
    language,
    symbol,
    timeframe,
    mode,
    priceAtAnalysis: commodity.meta.bid,
    marketRegime: commodity.quant_regime.detected_regime,
    session: commodity.meta.market_session,
    hadNewsRisk: audit.activeHighImpactNews.length > 0,
    dataAudit: audit,
    specialists,
    bullCase,
    bearCase,
    debate: {
      mode,
      round1LockedAt: stage1Lock,
      round2Challenges,
      round3Reviews: mode === 'HIGH_RISK' ? [] : judgeBundle.reviews ?? [],
      skippedReason:
        mode === 'HIGH_RISK'
          ? 'High Risk / News mode active — debate truncated to protection lock.'
          : undefined,
    },
    contradictions,
    technicalJudge,
    riskGuardian,
    finalDecision,
    outcome: null,
  };
}
