import type {
  AgentId,
  AgentReliabilityMetric,
  CommodityData,
  CommitteeRunRecord,
  ContradictionItem,
  DataQualityAudit,
  DataQualityWarning,
  DirectionalCaseReport,
  EconomicEvent,
  FinalDecisionResult,
  LanguageCode,
  Mt5QuantPayload,
  OperatingMode,
  RiskGuardianResult,
  SpecialistReport,
  TechnicalJudgeResult,
  TimeframeKey,
} from './types';

export function fmtNum(
  v: number | null | undefined,
  digits = 2,
  fallback = 'N/A',
): string {
  return typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : fallback;
}

export function safeNum(v: number | null | undefined, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export const DEFAULT_ECONOMIC_CALENDAR: EconomicEvent[] = [
  {
    id: 'evt-us-pce',
    title: 'US Core PCE Price Index (MoM)',
    currency: 'USD',
    impact: 'HIGH',
    minutesUntil: 95,
    forecast: '0.3%',
    previous: '0.3%',
    active: true,
  },
  {
    id: 'evt-fed-minutes',
    title: 'FOMC Policy Minutes Release',
    currency: 'USD',
    impact: 'HIGH',
    minutesUntil: 210,
    forecast: 'Hawkish Tilt',
    previous: 'Neutral',
    active: true,
  },
  {
    id: 'evt-us-claims',
    title: 'US Initial Jobless Claims',
    currency: 'USD',
    impact: 'MEDIUM',
    minutesUntil: 55,
    forecast: '218K',
    previous: '213K',
    active: true,
  },
  {
    id: 'evt-us-cpi',
    title: 'US CPI YoY (Flash Risk Drill)',
    currency: 'USD',
    impact: 'HIGH',
    minutesUntil: 18,
    forecast: '2.7%',
    previous: '2.6%',
    active: false,
  },
];

export function computeSnapshotId(payload: Mt5QuantPayload, symbol: string): string {
  const commodity = payload.commodities[symbol];
  const bid = commodity?.meta?.bid ?? 0;
  const ts = payload.utc_timestamp ?? 'unknown';
  const raw = `${payload.broker}|${symbol}|${ts}|${bid}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `SNAP-${(hash >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

export function auditDataQuality(
  payload: Mt5QuantPayload,
  symbol: string,
  calendar: EconomicEvent[],
  options: { nowMs?: number; treatAsHistoricalSnapshot?: boolean; staleThresholdMinutes?: number } = {},
): DataQualityAudit {
  const nowMs = options.nowMs ?? Date.now();
  const treatAsHistoricalSnapshot = options.treatAsHistoricalSnapshot ?? true;
  const staleThresholdMinutes = options.staleThresholdMinutes ?? 15;

  const commodity = payload.commodities[symbol];
  const snapshotId = computeSnapshotId(payload, symbol);
  const warnings: DataQualityWarning[] = [];
  const missingFields: string[] = [];

  if (!commodity) {
    return {
      snapshotId,
      syncStatus: 'STALE',
      isStale: true,
      ageMinutes: 9999,
      treatAsHistoricalSnapshot,
      missingFields: [`commodities.${symbol}`],
      warnings: [
        {
          code: 'SYMBOL_MISSING',
          severity: 'CRITICAL',
          message: `Symbol ${symbol} is missing from MT5 payload.`,
        },
      ],
      activeHighImpactNews: [],
      qualityScore: 0,
    };
  }

  const parsedTs = Date.parse(payload.utc_timestamp);
  const ageMinutes = Number.isFinite(parsedTs)
    ? Math.max(0, Math.round((nowMs - parsedTs) / 60000))
    : 9999;
  const isStale = ageMinutes > staleThresholdMinutes;

  let qualityScore = 100;

  if (isStale) {
    if (treatAsHistoricalSnapshot) {
      warnings.push({
        code: 'SNAPSHOT_HISTORICAL_MODE',
        severity: 'INFO',
        message: `MT5 snapshot timestamp (${payload.utc_timestamp}) is ${ageMinutes}m old — running in Snapshot Inspection mode (not live execution).`,
      });
      qualityScore -= 12;
    } else {
      warnings.push({
        code: 'STALE_FEED',
        severity: 'CRITICAL',
        message: `Live feed data is stale by ${ageMinutes} minutes (threshold ${staleThresholdMinutes}m). Judge cannot treat snapshot as live.`,
      });
      qualityScore -= 45;
    }
  }

  if (commodity.microstructure_volume.dom_buy_pressure_pct === null) {
    missingFields.push('microstructure_volume.dom_buy_pressure_pct');
    warnings.push({
      code: 'MISSING_DOM',
      severity: 'WARNING',
      message: 'DOM buy pressure is null from MT5 broker feed; orderflow relies on synthetic CVD.',
    });
    qualityScore -= 10;
  }

  if (commodity.basis.futures_price === null) {
    missingFields.push('basis.futures_price');
    warnings.push({
      code: 'MISSING_BASIS',
      severity: 'INFO',
      message: 'Futures basis price unavailable for this instrument.',
    });
    qualityScore -= 5;
  }

  if (commodity.meta.spread_status !== 'NORMAL') {
    warnings.push({
      code: 'HIGH_SPREAD',
      severity: 'CRITICAL',
      message: `Broker spread warning: ${commodity.meta.spread_status} (${commodity.meta.spread_points} pts / $${commodity.meta.spread_usd}).`,
    });
    qualityScore -= 20;
  }

  if (safeNum(commodity.quant_regime?.daily_range_exhaustion_pct, 0) >= 100) {
    warnings.push({
      code: 'ADR_EXHAUSTED',
      severity: 'WARNING',
      message: `Daily range exhaustion at ${fmtNum(commodity.quant_regime?.daily_range_exhaustion_pct, 1)}% of ADR-14 ($${fmtNum(commodity.quant_regime?.adr_14, 2)}).`,
    });
    qualityScore -= 8;
  }

  if (commodity.quant_regime.detected_regime === 'NOISE') {
    warnings.push({
      code: 'NOISE_REGIME',
      severity: 'WARNING',
      message: `Hurst regime detected as NOISE (M15: ${commodity.quant_regime.hurst_m15}, H1: ${commodity.quant_regime.hurst_h1}).`,
    });
    qualityScore -= 10;
  }

  if (!commodity.meta.in_killzone) {
    warnings.push({
      code: 'OUTSIDE_KILLZONE',
      severity: 'INFO',
      message: `Session is ${commodity.meta.market_session} (outside high-liquidity killzone).`,
    });
    qualityScore -= 5;
  }

  const activeHighImpactNews = calendar.filter(
    (evt) => evt.active && evt.impact === 'HIGH' && evt.minutesUntil <= 45,
  );
  if (activeHighImpactNews.length > 0) {
    warnings.push({
      code: 'IMMINENT_HIGH_IMPACT_NEWS',
      severity: 'CRITICAL',
      message: `High-impact event imminent: ${activeHighImpactNews.map((e) => `${e.title} (${e.minutesUntil}m)`).join(', ')}.`,
    });
    qualityScore -= 15;
  }

  const syncStatus: DataQualityAudit['syncStatus'] =
    isStale && !treatAsHistoricalSnapshot
      ? 'STALE'
      : warnings.some((w) => w.severity === 'CRITICAL')
        ? 'DEGRADED'
        : 'SYNCHRONIZED';

  return {
    snapshotId,
    syncStatus,
    isStale,
    ageMinutes,
    treatAsHistoricalSnapshot,
    missingFields,
    warnings,
    activeHighImpactNews,
    qualityScore: Math.max(0, Math.min(100, qualityScore)),
  };
}

export function evaluateConsistency(
  specialists: SpecialistReport[],
  bullCase: DirectionalCaseReport,
  bearCase: DirectionalCaseReport,
  commodity: CommodityData,
  audit: DataQualityAudit,
): ContradictionItem[] {
  const contradictions: ContradictionItem[] = [];
  const liveBid = safeNum(commodity.meta?.bid, 0);
  const digits = safeNum(commodity.meta?.digits, 2);
  const maxPriceDrift = Math.max(safeNum(commodity.quant_regime?.atr_14?.M5, 1.5) * 1.5, 4);

  const structure = specialists.find((s) => s.agentId === 'structure');
  const volume = specialists.find((s) => s.agentId === 'volume');
  const liquidity = specialists.find((s) => s.agentId === 'liquidity');

  // 1. Price synchronization check across all agents
  const allReferenced = [
    ...specialists.map((s) => ({ name: s.name, price: s.referencedPrice })),
    { name: bullCase.name, price: bullCase.referencedPrice },
    { name: bearCase.name, price: bearCase.referencedPrice },
  ];
  for (const ref of allReferenced) {
    if (Number.isFinite(ref.price) && Math.abs(ref.price - liveBid) > maxPriceDrift) {
      contradictions.push({
        id: `price-drift-${ref.name.toLowerCase().replace(/\s+/g, '-')}`,
        severity: 'HIGH',
        agentsInvolved: [ref.name, 'Market Data Hub'],
        description: `${ref.name} cited reference price ${fmtNum(ref.price, digits)} while synchronized Bid is ${fmtNum(liveBid, digits)}.`,
        dataReference: `Bid ${fmtNum(liveBid, digits)} vs Cited ${fmtNum(ref.price, digits)}`,
      });
    }
  }

  // 2. Structure vs Bull/Bear directional contradiction
  if (
    structure &&
    structure.stance === 'BEARISH' &&
    commodity.smc_structure.macro.trend_bias === 'BEARISH' &&
    commodity.smc_structure.micro.trend_bias === 'BEARISH' &&
    bullCase.evidenceStrength >= 75
  ) {
    contradictions.push({
      id: 'bull-vs-dual-tf-structure',
      severity: 'MEDIUM',
      agentsInvolved: ['Structure Agent', 'Bull Agent'],
      description:
        'Bull Agent assigned high evidence strength (>=75) despite both H1 Macro and M15 Micro SMC structures confirming BEARISH bias.',
      dataReference: `H1 ${commodity.smc_structure.macro.trend_bias} / M15 ${commodity.smc_structure.micro.trend_bias} · Bull ${bullCase.evidenceStrength}/100`,
    });
  }

  if (
    structure &&
    structure.stance === 'BULLISH' &&
    commodity.smc_structure.macro.trend_bias === 'BULLISH' &&
    commodity.smc_structure.micro.trend_bias === 'BULLISH' &&
    bearCase.evidenceStrength >= 75
  ) {
    contradictions.push({
      id: 'bear-vs-dual-tf-structure',
      severity: 'MEDIUM',
      agentsInvolved: ['Structure Agent', 'Bear Agent'],
      description:
        'Bear Agent assigned high evidence strength (>=75) despite both H1 and M15 SMC structures confirming BULLISH bias.',
      dataReference: `H1 ${commodity.smc_structure.macro.trend_bias} / M15 ${commodity.smc_structure.micro.trend_bias} · Bear ${bearCase.evidenceStrength}/100`,
    });
  }

  // 3. Volume weakness vs high directional confidence contradiction
  if (
    commodity.microstructure_volume.rvol_m15 < 0.5 &&
    (bullCase.evidenceStrength >= 82 || bearCase.evidenceStrength >= 82)
  ) {
    const aggressiveAgent =
      bearCase.evidenceStrength >= bullCase.evidenceStrength ? 'Bear Agent' : 'Bull Agent';
    contradictions.push({
      id: 'low-rvol-overconfidence',
      severity: 'MEDIUM',
      agentsInvolved: ['Volume Agent', aggressiveAgent],
      description: `Volume Agent reports depressed participation (RVOL ${commodity.microstructure_volume.rvol_m15}x, state ${commodity.microstructure_volume.state}), contradicting high-conviction continuation claims.`,
      dataReference: `RVOL M15 = ${commodity.microstructure_volume.rvol_m15}x · Session CVD = ${commodity.microstructure_volume.synthetic_cvd_session}`,
    });
  }

  // 4. Invalidation logic sanity check
  if (bullCase.invalidationPrice >= liveBid) {
    contradictions.push({
      id: 'bull-invalidation-inverted',
      severity: 'HIGH',
      agentsInvolved: ['Bull Agent'],
      description: `Bull Agent invalidation (${bullCase.invalidationPrice}) is at or above current Bid (${liveBid}), violating bullish risk structure.`,
      dataReference: `Bull Invalidation ${bullCase.invalidationPrice} >= Bid ${liveBid}`,
    });
  }

  if (bearCase.invalidationPrice <= liveBid) {
    contradictions.push({
      id: 'bear-invalidation-inverted',
      severity: 'HIGH',
      agentsInvolved: ['Bear Agent'],
      description: `Bear Agent invalidation (${bearCase.invalidationPrice}) is at or below current Bid (${liveBid}), violating bearish risk structure.`,
      dataReference: `Bear Invalidation ${bearCase.invalidationPrice} <= Bid ${liveBid}`,
    });
  }

  // 5. Specialist split (Structure vs Liquidity divergence)
  if (
    structure &&
    liquidity &&
    ((structure.stance === 'BEARISH' && liquidity.stance === 'BULLISH') ||
      (structure.stance === 'BULLISH' && liquidity.stance === 'BEARISH'))
  ) {
    contradictions.push({
      id: 'structure-liquidity-divergence',
      severity: 'LOW',
      agentsInvolved: ['Structure Agent', 'Liquidity Agent'],
      description: `Trend structure (${structure.stance}) diverges from liquidity sweep positioning (${liquidity.stance}), creating elevated trap risk.`,
      dataReference: `Structure: ${structure.stance} vs Liquidity: ${liquidity.stance}`,
    });
  }

  // 6. Stale live feed treated without flag
  if (audit.syncStatus === 'STALE') {
    contradictions.push({
      id: 'stale-snapshot-guard',
      severity: 'HIGH',
      agentsInvolved: ['Market Data Hub', 'All Agents'],
      description: `Snapshot is stale by ${audit.ageMinutes} minutes in Live mode. Any actionable signal is logically invalid.`,
      dataReference: `Age ${audit.ageMinutes}m > threshold`,
    });
  }

  // 7. Volume Agent claiming strong DOM when DOM is null
  if (
    volume &&
    commodity.microstructure_volume.dom_buy_pressure_pct === null &&
    /dom buy pressure\s*(is|at)\s*\d+%/i.test(volume.summary)
  ) {
    contradictions.push({
      id: 'hallucinated-dom',
      severity: 'HIGH',
      agentsInvolved: ['Volume Agent'],
      description: 'Volume Agent referenced a DOM percentage despite dom_buy_pressure_pct being null in MT5 feed.',
      dataReference: 'dom_buy_pressure_pct: null',
    });
  }

  return contradictions;
}

export function evaluateRiskGuardian(
  commodity: CommodityData,
  audit: DataQualityAudit,
  mode: OperatingMode,
  contradictions: ContradictionItem[],
  bullScore: number,
  bearScore: number,
): RiskGuardianResult {
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (mode === 'HIGH_RISK') {
    blockers.push('High Risk / News Protection Mode is manually active — all directional signals suspended.');
  }

  if (audit.syncStatus === 'STALE') {
    blockers.push(`Live market data is stale (${audit.ageMinutes}m old) — decision execution blocked.`);
  }

  if (audit.activeHighImpactNews.length > 0) {
    blockers.push(
      `High-impact macro release within 45 minutes: ${audit.activeHighImpactNews.map((e) => e.title).join(', ')}.`,
    );
  }

  if (commodity.meta.spread_status !== 'NORMAL') {
    blockers.push(
      `Abnormal broker spread (${commodity.meta.spread_points} pts / ${commodity.meta.spread_status}) degrades execution expectancy.`,
    );
  }

  const highContradictions = contradictions.filter((c) => c.severity === 'HIGH');
  if (highContradictions.length > 0) {
    blockers.push(
      `${highContradictions.length} high-severity consistency contradiction(s) detected across agent reports.`,
    );
  }

  if (commodity.quant_regime.detected_regime === 'NOISE') {
    warnings.push(
      `Quant regime is NOISE (Hurst M15=${commodity.quant_regime.hurst_m15}, H1=${commodity.quant_regime.hurst_h1}) — directional follow-through unreliable.`,
    );
  }

  if (safeNum(commodity.quant_regime?.daily_range_exhaustion_pct, 0) >= 110) {
    warnings.push(
      `Daily range exhausted at ${fmtNum(commodity.quant_regime?.daily_range_exhaustion_pct, 1)}% of ADR-14 — high mean-reversion / snapback risk.`,
    );
  }

  if (commodity.microstructure_volume.rvol_m15 < 0.45 && !commodity.meta.in_killzone) {
    warnings.push(
      `Off-killzone session (${commodity.meta.market_session}) with thin RVOL (${commodity.microstructure_volume.rvol_m15}x) — liquidity sweep traps likely.`,
    );
  }

  if (Math.abs(bullScore - bearScore) < 12) {
    warnings.push(
      `Narrow evidence margin between Bull (${bullScore}) and Bear (${bearScore}) — insufficient edge.`,
    );
  }

  // Compound soft-risk veto: when NOISE + Exhausted ADR + Thin Off-Killzone volume stack simultaneously
  const compoundTrapRisk =
    commodity.quant_regime.detected_regime === 'NOISE' &&
    commodity.quant_regime.daily_range_exhaustion_pct >= 115 &&
    commodity.microstructure_volume.rvol_m15 < 0.45 &&
    !commodity.meta.in_killzone;

  if (compoundTrapRisk) {
    blockers.push(
      'Compound microstructure trap: NOISE regime + >115% ADR exhaustion + thin off-killzone RVOL (<0.45x).',
    );
  }

  const vetoTriggered = blockers.length > 0;
  const riskLevel: RiskGuardianResult['riskLevel'] =
    mode === 'HIGH_RISK' || audit.syncStatus === 'STALE' || audit.activeHighImpactNews.length > 0 || highContradictions.length > 0
      ? 'CRITICAL'
      : vetoTriggered || warnings.length >= 2
        ? 'ELEVATED'
        : 'LOW';

  const recommendedCap: RiskGuardianResult['recommendedCap'] =
    mode === 'HIGH_RISK' || audit.syncStatus === 'STALE' || audit.activeHighImpactNews.length > 0
      ? 'NO_TRADE'
      : vetoTriggered
        ? 'WAIT'
        : 'NONE';

  const statusHeadline =
    recommendedCap === 'NO_TRADE'
      ? 'Protection lock active — trading prohibited'
      : vetoTriggered
        ? 'Elevated trap & exhaustion risk — decision restricted'
        : warnings.length > 0
          ? 'Caution advised — secondary risk flags active'
          : 'Risk parameters nominal — cleared for committee verdict';

  return {
    vetoTriggered,
    riskLevel,
    statusHeadline,
    blockers,
    warnings,
    recommendedCap,
  };
}

export function recalculateAgentReliability(history: CommitteeRunRecord[]): AgentReliabilityMetric[] {
  const agentMeta: Record<AgentId, { label: string; role: string; priorReliability: number }> = {
    structure: { label: 'Structure Agent', role: 'Market Structure & SMC', priorReliability: 71 },
    volume: { label: 'Volume Agent', role: 'Volume Profile & CVD', priorReliability: 68 },
    liquidity: { label: 'Liquidity Agent', role: 'Liquidity Pools & Traps', priorReliability: 73 },
    macro: { label: 'Macro Agent', role: 'Intermarket & Calendar', priorReliability: 69 },
    bull: { label: 'Bull Agent', role: 'Bullish Thesis Builder', priorReliability: 64 },
    bear: { label: 'Bear Agent', role: 'Bearish Thesis Builder', priorReliability: 76 },
  };

  const ids: AgentId[] = ['structure', 'volume', 'liquidity', 'macro', 'bull', 'bear'];

  return ids.map((agentId) => {
    const meta = agentMeta[agentId];
    let evaluatedCount = 0;
    let wins = 0;
    let confSum = 0;
    let confCount = 0;

    for (const run of history) {
      if (agentId === 'bull') {
        confSum += run.bullCase.evidenceStrength;
        confCount += 1;
      } else if (agentId === 'bear') {
        confSum += run.bearCase.evidenceStrength;
        confCount += 1;
      } else {
        const rep = run.specialists.find((s) => s.agentId === agentId);
        if (rep) {
          confSum += rep.analyticalConfidence;
          confCount += 1;
        }
      }

      if (run.outcome) {
        evaluatedCount += 1;
        if (run.outcome.agentCorrectness[agentId]) {
          wins += 1;
        }
      }
    }

    // Bayesian smoothing with small prior (weight 2) so 1-2 trades don't swing to 0% or 100%
    const historicalReliability =
      evaluatedCount > 0
        ? Math.round(((wins + (meta.priorReliability / 100) * 2) / (evaluatedCount + 2)) * 100)
        : meta.priorReliability;

    const avgAnalyticalConfidence = confCount > 0 ? Math.round(confSum / confCount) : 70;
    const calibrationGap = avgAnalyticalConfidence - historicalReliability;

    return {
      agentId,
      label: meta.label,
      role: meta.role,
      historicalReliability,
      evaluatedCount,
      wins,
      avgAnalyticalConfidence,
      calibrationGap,
    };
  });
}

export function resolveFinalDecision(
  technicalJudge: TechnicalJudgeResult,
  riskGuardian: RiskGuardianResult,
  bullCase: DirectionalCaseReport,
  bearCase: DirectionalCaseReport,
  reliabilityMetrics: AgentReliabilityMetric[],
  language: LanguageCode = 'en',
): FinalDecisionResult {
  const bullRel = reliabilityMetrics.find((m) => m.agentId === 'bull')?.historicalReliability ?? 65;
  const bearRel = reliabilityMetrics.find((m) => m.agentId === 'bear')?.historicalReliability ?? 70;

  // Dual Confidence calibration: 65% current Analytical Evidence + 35% Historical Reliability
  const bullCalibratedScore = Math.round(bullCase.evidenceStrength * 0.65 + bullRel * 0.35);
  const bearCalibratedScore = Math.round(bearCase.evidenceStrength * 0.65 + bearRel * 0.35);
  const consensusSpread = Math.abs(bullCalibratedScore - bearCalibratedScore);

  let status: FinalDecisionResult['status'] = technicalJudge.leaning;
  let rejectionReason: string | null = null;

  // Rule 1 & 2: Risk Guardian holds strict VETO power over Technical Judge
  if (riskGuardian.vetoTriggered) {
    status = riskGuardian.recommendedCap === 'NO_TRADE' ? 'NO_TRADE' : 'WAIT';
    rejectionReason = riskGuardian.blockers[0] ?? riskGuardian.statusHeadline;
  } else if (consensusSpread < 10 || technicalJudge.leaning === 'WAIT') {
    status = 'WAIT';
    rejectionReason =
      technicalJudge.keyConflict ||
      'Insufficient calibrated edge between Bull and Bear hypotheses.';
  } else if (status === 'BUY' && bullCalibratedScore < 65) {
    status = 'WAIT';
    rejectionReason = `Calibrated Bull confidence (${bullCalibratedScore}/100) is below the 65/100 execution threshold.`;
  } else if (status === 'SELL' && bearCalibratedScore < 65) {
    status = 'WAIT';
    rejectionReason = `Calibrated Bear confidence (${bearCalibratedScore}/100) is below the 65/100 execution threshold.`;
  }

  const isAr = language === 'ar';

  const headlineMap: Record<FinalDecisionResult['status'], string> = isAr
    ? {
        BUY: 'توافق شرائي مُتحقَّق — الزخم والهيكل يدعمان الصعود',
        SELL: 'توافق بيعي مُتحقَّق — الهيكل والسيولة يدعمان الهبوط',
        WAIT: 'أدلة متعارضة أو مخاطرة مرتفعة — لا يوجد توافق مُعتمد',
        NO_TRADE: 'تجميد كامل للإشارات — حارس المخاطر فعّل وضع الحماية',
      }
    : {
        BUY: 'Validated bullish consensus — risk parameters cleared',
        SELL: 'Validated bearish consensus — risk parameters cleared',
        WAIT: 'Conflicting evidence or trap risk — no validated consensus',
        NO_TRADE: 'Signal generation suspended — Risk Guardian protection lock',
      };

  const explanation =
    status === 'WAIT' || status === 'NO_TRADE'
      ? `${technicalJudge.rationale} ${riskGuardian.vetoTriggered ? `Risk Guardian veto: ${rejectionReason}` : ''}`.trim()
      : technicalJudge.rationale;

  const activeCase = status === 'BUY' ? bullCase : status === 'SELL' ? bearCase : null;

  return {
    status,
    headline: headlineMap[status],
    explanation,
    rejectionReason,
    bullCalibratedScore,
    bearCalibratedScore,
    consensusSpread,
    actionablePlan: activeCase
      ? {
          entryZone: `${fmtNum(activeCase.referencedPrice, 2)}`,
          invalidation: `${fmtNum(activeCase.invalidationPrice, 2)} (${activeCase.invalidationCondition})`,
          targetZone: `${fmtNum(activeCase.targetPrice, 2)}`,
          positionNote: isAr
            ? 'مراقبة وتأكيد التنفيذ اليدوي فقط — التزم بشرط الإلغاء.'
            : 'Analysis & monitoring mode only — verify spread and respect strict invalidation.',
        }
      : {
          entryZone: null,
          invalidation: null,
          targetZone: null,
          positionNote: isAr
            ? 'لا توجد صفقة فعّالة. انتظر عودة السيولة في جلسة لندن/نيويورك أو تصفية التناقضات.'
            : 'Stand aside. Wait for killzone liquidity expansion or clear resolution of active risk blockers.',
        },
  };
}

export function buildDeterministicBaselineRun(
  payload: Mt5QuantPayload,
  symbol: string,
  mode: OperatingMode,
  calendar: EconomicEvent[],
  history: CommitteeRunRecord[],
  language: LanguageCode = 'en',
): CommitteeRunRecord {
  const commodity = payload.commodities[symbol] ?? Object.values(payload.commodities)[0];
  const resolvedSymbol = commodity.meta?.symbol ?? symbol;
  const digits = safeNum(commodity.meta?.digits, 2);
  const bid = safeNum(commodity.meta?.bid, 0);
  const nowIso = new Date().toISOString();
  const audit = auditDataQuality(payload, resolvedSymbol, calendar, {
    treatAsHistoricalSnapshot: true,
  });

  const isAr = language === 'ar';
  const macroBias = commodity.smc_structure?.macro?.trend_bias ?? 'NEUTRAL';
  const microBias = commodity.smc_structure?.micro?.trend_bias ?? 'NEUTRAL';
  const structureBearish = macroBias === 'BEARISH' && microBias === 'BEARISH';
  const dailyVwap = safeNum(commodity.microstructure_volume?.daily_vwap, bid);
  const vaLow = safeNum(commodity.microstructure_volume?.va_low, bid);
  const belowVwap = bid < dailyVwap;
  const pdlSwept = Boolean(commodity.liquidity_pools?.pdl?.swept);
  const londonLowSwept = Boolean(commodity.liquidity_pools?.london_low?.swept);
  const asianLowSwept = Boolean(commodity.liquidity_pools?.asian_low?.swept);
  const rvol = safeNum(commodity.microstructure_volume?.rvol_m15, 0);
  const exhaustion = safeNum(commodity.quant_regime?.daily_range_exhaustion_pct, 0);
  const atrM5 = safeNum(commodity.quant_regime?.atr_14?.M5, 1.5);
  const microBos = safeNum(commodity.smc_structure?.micro?.bos_level, bid - atrM5 * 2);
  const pwlPrice = safeNum(commodity.liquidity_pools?.pwl?.price, bid - atrM5 * 5);

  const specialists: SpecialistReport[] = [
    {
      agentId: 'structure',
      name: 'Structure Agent',
      role: 'Market Structure & SMC',
      stance: structureBearish ? 'BEARISH' : macroBias === 'BULLISH' && microBias === 'BULLISH' ? 'BULLISH' : 'NEUTRAL',
      analyticalConfidence: structureBearish ? 82 : 64,
      summary: isAr
        ? `الهيكل هابط بشكل متوافق على H1 و M15 (السعر ${fmtNum(bid, digits)} أدنى من EMA20 عند ${fmtNum(commodity.indicators?.ema20_m15, digits)} و EMA200 على H1 عند ${fmtNum(commodity.indicators?.ema200_h1, digits)}). لكن مؤشر Hurst يشير إلى نظام ${commodity.quant_regime?.detected_regime ?? 'N/A'} (${commodity.quant_regime?.hurst_m15 ?? 'N/A'}).`
        : `Both H1 Macro and M15 Micro SMC structures confirm ${macroBias} bias with price (${fmtNum(bid, digits)}) relative to EMA20 (${fmtNum(commodity.indicators?.ema20_m15, digits)}) and H1 EMA200 (${fmtNum(commodity.indicators?.ema200_h1, digits)}). However, Hurst M15 (${commodity.quant_regime?.hurst_m15 ?? 'N/A'}) flags a ${commodity.quant_regime?.detected_regime ?? 'N/A'} regime.`,
      keyEvidence: [
        `H1 Trend: ${macroBias} · BOS ${fmtNum(commodity.smc_structure?.macro?.bos_level, digits)} · CHoCH ${fmtNum(commodity.smc_structure?.macro?.choch_level, digits)}`,
        `M15 Trend: ${microBias} · BOS ${fmtNum(commodity.smc_structure?.micro?.bos_level, digits)} · Unmitigated Bearish FVG ${commodity.smc_structure?.micro?.nearest_fvg_bearish ? `${fmtNum(commodity.smc_structure.micro.nearest_fvg_bearish.low, digits)}-${fmtNum(commodity.smc_structure.micro.nearest_fvg_bearish.high, digits)}` : 'None'}`,
        `Quant Regime: ${commodity.quant_regime?.detected_regime ?? 'N/A'} (Hurst M15 ${commodity.quant_regime?.hurst_m15 ?? 'N/A'} / H1 ${commodity.quant_regime?.hurst_h1 ?? 'N/A'})`,
      ],
      riskFlags: [
        `Regime ${commodity.quant_regime?.detected_regime ?? 'N/A'} reduces breakout continuation reliability`,
        `Daily range exhaustion at ${fmtNum(exhaustion, 1)}% of ADR-14`,
      ],
      referencedPrice: bid,
      lockedAt: nowIso,
    },
    {
      agentId: 'volume',
      name: 'Volume Agent',
      role: 'Volume Profile & Order Flow',
      stance: rvol < 0.45 ? 'NEUTRAL' : belowVwap && safeNum(commodity.microstructure_volume?.synthetic_cvd_session, 0) < 0 ? 'BEARISH' : 'BULLISH',
      analyticalConfidence: rvol < 0.45 ? 58 : 74,
      summary: isAr
        ? `السعر يتداول بالنسبة لـ VWAP اليومي (${fmtNum(commodity.microstructure_volume?.daily_vwap, digits)}) و Value Area Low (${fmtNum(commodity.microstructure_volume?.va_low, digits)}) مع CVD الجلسة (${commodity.microstructure_volume?.synthetic_cvd_session ?? 'N/A'})، بينما RVOL عند (${rvol}x).`
        : `Price trades relative to Daily VWAP (${fmtNum(commodity.microstructure_volume?.daily_vwap, digits)}, slope ${commodity.microstructure_volume?.vwap_slope ?? 'N/A'}) and Value Area Low (${fmtNum(commodity.microstructure_volume?.va_low, digits)}) with session CVD at ${commodity.microstructure_volume?.synthetic_cvd_session ?? 'N/A'} and M15 RVOL at ${rvol}x.`,
      keyEvidence: [
        `POC ${fmtNum(commodity.microstructure_volume?.poc_level, digits)} · VA ${fmtNum(commodity.microstructure_volume?.va_low, digits)}–${fmtNum(commodity.microstructure_volume?.va_high, digits)}`,
        `VWAP ${fmtNum(commodity.microstructure_volume?.daily_vwap, digits)} (-1SD ${fmtNum(commodity.microstructure_volume?.vwap_lower_1sd, digits)}, -2SD ${fmtNum(commodity.microstructure_volume?.vwap_lower_2sd, digits)})`,
        `Synthetic CVD Session: ${commodity.microstructure_volume?.synthetic_cvd_session ?? 'N/A'} · M15 CVD: ${commodity.microstructure_volume?.synthetic_cvd_m15 ?? 'N/A'} · RVOL: ${rvol}x`,
      ],
      riskFlags: [
        commodity.microstructure_volume?.dom_buy_pressure_pct === null
          ? 'DOM buy pressure unavailable (null) — orderflow inferred from synthetic CVD only'
          : `DOM buy pressure reported at ${commodity.microstructure_volume?.dom_buy_pressure_pct}%`,
        `Current RVOL (${rvol}x) during ${commodity.meta?.market_session ?? 'Session'}`,
      ],
      referencedPrice: bid,
      lockedAt: nowIso,
    },
    {
      agentId: 'liquidity',
      name: 'Liquidity Agent',
      role: 'Liquidity Pools & Sweep Traps',
      stance: pdlSwept && londonLowSwept ? 'BULLISH' : 'BEARISH',
      analyticalConfidence: 76,
      summary: isAr
        ? `مناطق السيولة السفلية: PDL عند ${fmtNum(commodity.liquidity_pools?.pdl?.price, digits)} و London Low عند ${fmtNum(commodity.liquidity_pools?.london_low?.price, digits)} و Asian Low عند ${fmtNum(commodity.liquidity_pools?.asian_low?.price, digits)}، بينما تبقى سيولة الشراء العلوية (London High / PDH) مرصودة للارتداد أو فخاخ السيولة.`
        : `Sell-side pools tracked at PDL (${fmtNum(commodity.liquidity_pools?.pdl?.price, digits)}), London Low (${fmtNum(commodity.liquidity_pools?.london_low?.price, digits)}), Asian Low (${fmtNum(commodity.liquidity_pools?.asian_low?.price, digits)}), while buy-side pools above (London High ${fmtNum(commodity.liquidity_pools?.london_high?.price, digits)}, PDH ${fmtNum(commodity.liquidity_pools?.pdh?.price, digits)}) act as counter-liquidity magnets.`,
      keyEvidence: [
        `Sell-Side Pools: PDL (${pdlSwept ? 'Swept' : 'Intact'}), London Low (${londonLowSwept ? 'Swept' : 'Intact'}), Asian Low (${asianLowSwept ? 'Swept' : 'Intact'})`,
        `Upper Draw: NY 8:30 Open ${fmtNum(commodity.liquidity_pools?.ny_830_am_open, digits)} · London High ${fmtNum(commodity.liquidity_pools?.london_high?.price, digits)}`,
        `Weekly Floor: PWL at ${fmtNum(commodity.liquidity_pools?.pwl?.price, digits)} (${commodity.liquidity_pools?.pwl?.swept ? 'Swept' : 'Intact'})`,
      ],
      riskFlags: [
        'Chasing breakouts immediately after swept liquidity pools risks snapback traps',
      ],
      referencedPrice: bid,
      lockedAt: nowIso,
    },
    {
      agentId: 'macro',
      name: 'Macro Agent',
      role: 'Intermarket, Basis & News',
      stance: audit.activeHighImpactNews.length > 0 || exhaustion >= 115 ? 'HIGH_RISK' : 'NEUTRAL',
      analyticalConfidence: 74,
      summary: isAr
        ? `الجلسة الحالية ${commodity.meta?.market_session ?? 'N/A'}، والمدى اليومي مستنفد بنسبة ${fmtNum(exhaustion, 1)}%. مؤشر الدولار DXY عند (${payload.intermarket?.dxy_price ?? 'N/A'}) مع ارتباط الذهب بالدولار (${commodity.indicators?.corr_dxy_h1 ?? 'N/A'}) ومع الفضة (${commodity.indicators?.corr_xag_h1 ?? 'N/A'}).`
        : `Session is ${commodity.meta?.market_session ?? 'N/A'} (killzone: ${commodity.meta?.in_killzone ?? false}) with daily ADR exhaustion at ${fmtNum(exhaustion, 1)}%. DXY sits at ${payload.intermarket?.dxy_price ?? 'N/A'} (${payload.intermarket?.dxy_change_pct ?? 'N/A'}%), XAU/XAG ratio is ${payload.intermarket?.xau_xag_ratio ?? 'N/A'}, and Gold-Silver H1 correlation is ${commodity.indicators?.corr_xag_h1 ?? 'N/A'}.`,
      keyEvidence: [
        `DXY ${payload.intermarket?.dxy_price ?? 'N/A'} (${payload.intermarket?.dxy_change_pct ?? 'N/A'}%) · Corr H1: ${commodity.indicators?.corr_dxy_h1 ?? 'N/A'}`,
        `XAU/XAG Ratio ${payload.intermarket?.xau_xag_ratio ?? 'N/A'} · Silver Corr H1: ${commodity.indicators?.corr_xag_h1 ?? 'N/A'}`,
        typeof commodity.basis?.basis_spread_usd === 'number'
          ? `Futures Basis: $${fmtNum(commodity.basis.basis_spread_usd, 2)} (Futures ${fmtNum(commodity.basis.futures_price, digits)})`
          : 'Futures Basis: Not provided',
      ],
      riskFlags: [
        `Daily change ${fmtNum(commodity.meta?.daily_change_percent, 2)}% · ADR exhaustion ${fmtNum(exhaustion, 1)}%`,
        audit.activeHighImpactNews.length > 0
          ? `Imminent high-impact release: ${audit.activeHighImpactNews[0].title}`
          : 'Monitor upcoming USD macro releases before scaling position risk',
      ],
      referencedPrice: bid,
      lockedAt: nowIso,
    },
  ];

  const bullInvalidation = Number(fmtNum(microBos - atrM5, digits, String(bid)));
  const bullTarget = Number(fmtNum(dailyVwap, digits, String(bid)));
  const bearInvalidation = Number(
    fmtNum(
      safeNum(commodity.smc_structure?.macro?.nearest_fvg_bearish?.high, dailyVwap) + atrM5,
      digits,
      String(bid),
    ),
  );
  const bearTarget = Number(fmtNum(pwlPrice, digits, String(bid)));

  const bullCase: DirectionalCaseReport = {
    agentId: 'bull',
    name: 'Bull Agent',
    stance: 'BULLISH',
    evidenceStrength: 66,
    thesis: isAr
      ? `فرضية ارتداد تصحيحي (Mean Reversion): مراقبة سيولة PDL و London Low مع استنفاد ${fmtNum(exhaustion, 1)}% من المدى اليومي و RSI-H1 عند (${commodity.indicators?.rsi14_h1 ?? 'N/A'}) نحو VWAP (${fmtNum(commodity.microstructure_volume?.daily_vwap, digits)}).`
      : `Mean-reversion bounce thesis: Sell-side liquidity (PDL ${fmtNum(commodity.liquidity_pools?.pdl?.price, digits)}, London Low ${fmtNum(commodity.liquidity_pools?.london_low?.price, digits)}) alongside ${fmtNum(exhaustion, 1)}% ADR exhaustion and H1 RSI at ${commodity.indicators?.rsi14_h1 ?? 'N/A'} favors a relief move toward VA Low (${fmtNum(vaLow, digits)}) and VWAP (${fmtNum(dailyVwap, digits)}).`,
    supportingEvidence: [
      `Sell-side reference pools at PDL (${fmtNum(commodity.liquidity_pools?.pdl?.price, digits)}) and Asian/London lows`,
      `Daily range at ${fmtNum(exhaustion, 1)}% ADR-14 near -2SD VWAP (${fmtNum(commodity.microstructure_volume?.vwap_lower_2sd, digits)})`,
      `M15 CVD reading at (${commodity.microstructure_volume?.synthetic_cvd_m15 ?? 'N/A'})`,
    ],
    weaknesses: [
      `Counter-trend risk against ${macroBias}/${microBias} SMC structure`,
      `RVOL (${rvol}x) requires institutional volume confirmation`,
    ],
    invalidationPrice: bullInvalidation,
    invalidationCondition: `M15 close below ${fmtNum(bullInvalidation, digits)} (below micro BOS ${fmtNum(commodity.smc_structure?.micro?.bos_level, digits)})`,
    targetPrice: bullTarget,
    referencedPrice: bid,
    lockedAt: nowIso,
  };

  const bearCase: DirectionalCaseReport = {
    agentId: 'bear',
    name: 'Bear Agent',
    stance: 'BEARISH',
    evidenceStrength: 79,
    thesis: isAr
      ? `فرضية استمرار الهبوط: متابعة هيكل H1 (${macroBias}) و M15 (${microBias}) بالنسبة لـ VWAP (${fmtNum(dailyVwap, digits)}) و Value Area Low (${fmtNum(vaLow, digits)}) و CVD الجلسة (${commodity.microstructure_volume?.synthetic_cvd_session ?? 'N/A'}) باتجاه PWL (${fmtNum(commodity.liquidity_pools?.pwl?.price, digits)}).`
      : `Trend continuation short thesis: H1 (${macroBias}) and M15 (${microBias}) SMC structures below VWAP (${fmtNum(dailyVwap, digits)}) and Value Area Low (${fmtNum(vaLow, digits)}), with session CVD at ${commodity.microstructure_volume?.synthetic_cvd_session ?? 'N/A'} targeting PWL at ${fmtNum(commodity.liquidity_pools?.pwl?.price, digits)}.`,
    supportingEvidence: [
      `H1 (${macroBias}) & M15 (${microBias}) structure relative to EMA20 (${fmtNum(commodity.indicators?.ema20_m15, digits)}) and EMA50 (${fmtNum(commodity.indicators?.ema50_m15, digits)})`,
      `Overhead bearish FVG supply (M15: ${fmtNum(commodity.smc_structure?.micro?.nearest_fvg_bearish?.low, digits)}–${fmtNum(commodity.smc_structure?.micro?.nearest_fvg_bearish?.high, digits)}, H1: ${fmtNum(commodity.smc_structure?.macro?.nearest_fvg_bearish?.low, digits)}–${fmtNum(commodity.smc_structure?.macro?.nearest_fvg_bearish?.high, digits)})`,
      `PWL liquidity target at ${fmtNum(commodity.liquidity_pools?.pwl?.price, digits)} with Silver (XAGUSD) correlation (${commodity.indicators?.corr_xag_h1 ?? 'N/A'})`,
    ],
    weaknesses: [
      `Entering after ${fmtNum(exhaustion, 1)}% ADR exhaustion risks poor reward-to-risk before pullback`,
      `RVOL (${rvol}x) and ${commodity.quant_regime?.detected_regime ?? 'N/A'} Hurst regime raise whipsaw risk`,
    ],
    invalidationPrice: bearInvalidation,
    invalidationCondition: `H1 reclaim above ${fmtNum(bearInvalidation, digits)} (clearing H1 bearish FVG & VWAP)`,
    targetPrice: bearTarget,
    referencedPrice: bid,
    lockedAt: nowIso,
  };

  const debate = {
    mode,
    round1LockedAt: nowIso,
    round2Challenges:
      mode === 'HIGH_RISK'
        ? []
        : [
            {
              speaker: 'bull' as const,
              targetPoint: `Bear reliance on continuation after ${fmtNum(exhaustion, 1)}% ADR exhaustion`,
              rebuttal: isAr
                ? `البيع عند مدى يومي مستنفد بنسبة ${fmtNum(exhaustion, 1)}% من ADR مع M15 CVD (${commodity.microstructure_volume?.synthetic_cvd_m15 ?? 'N/A'}) يعرض البائعين لارتداد سريع نحو VA Low (${fmtNum(vaLow, digits)}).`
                : `Shorting into ${fmtNum(exhaustion, 1)}% ADR exhaustion while M15 CVD sits at ${commodity.microstructure_volume?.synthetic_cvd_m15 ?? 'N/A'} exposes shorts to mean reversion into VA Low (${fmtNum(vaLow, digits)}).`,
              citedMetrics: [`ADR ${fmtNum(exhaustion, 1)}%`, `PDL ${fmtNum(commodity.liquidity_pools?.pdl?.price, digits)}`, `CVD M15 ${commodity.microstructure_volume?.synthetic_cvd_m15 ?? 'N/A'}`],
            },
            {
              speaker: 'bear' as const,
              targetPoint: 'Bull mean-reversion call without structural CHoCH or volume sponsorship',
              rebuttal: isAr
                ? `الارتداد الصاعد غير مدعوم بتغيير هيكل (CHoCH عند ${fmtNum(commodity.smc_structure?.micro?.choch_level, digits)}) ولا بحجم تداول قوي (RVOL ${rvol}x)، مع وجود مقاومة فجوة بيعية عند ${fmtNum(commodity.smc_structure?.micro?.nearest_fvg_bearish?.low, digits)}.`
                : `Counter-trend longs lack structural CHoCH (resting at ${fmtNum(commodity.smc_structure?.micro?.choch_level, digits)}), lack RVOL sponsorship (${rvol}x), and run into M15 bearish FVG supply (${fmtNum(commodity.smc_structure?.micro?.nearest_fvg_bearish?.low, digits)}–${fmtNum(commodity.smc_structure?.micro?.nearest_fvg_bearish?.high, digits)}).`,
              citedMetrics: [`M15 CHoCH ${fmtNum(commodity.smc_structure?.micro?.choch_level, digits)}`, `RVOL ${rvol}x`, `Session CVD ${commodity.microstructure_volume?.synthetic_cvd_session ?? 'N/A'}`],
            },
          ],
    round3Reviews:
      mode === 'HIGH_RISK'
        ? []
        : [
            {
              reviewer: 'structure' as const,
              bullRebuttalVerdict: 'PARTIAL' as const,
              bearRebuttalVerdict: 'DATA_BACKED' as const,
              note: 'Bear accurately cites unmitigated FVG supply and distant CHoCH; Bull correctly warns of ADR stretch but lacks a reversal break.',
            },
            {
              reviewer: 'volume' as const,
              bullRebuttalVerdict: 'DATA_BACKED' as const,
              bearRebuttalVerdict: 'PARTIAL' as const,
              note: `Both sides face current participation (RVOL ${rvol}x); neither continuation nor reversal has clean institutional volume confirmation right now.`,
            },
            {
              reviewer: 'liquidity' as const,
              bullRebuttalVerdict: 'DATA_BACKED' as const,
              bearRebuttalVerdict: 'PARTIAL' as const,
              note: 'Sell-side sweeps at PDL and London Low validate Bull trap warning; Bear PWL target remains valid only after a premium retrace.',
            },
          ],
    skippedReason: mode === 'HIGH_RISK' ? 'High Risk / News mode active — debate truncated to risk containment.' : undefined,
  };

  const contradictions = evaluateConsistency(specialists, bullCase, bearCase, commodity, audit);

  const technicalJudge: TechnicalJudgeResult = {
    leaning: bearCase.evidenceStrength - bullCase.evidenceStrength >= 12 ? 'SELL' : 'WAIT',
    winningSide: bearCase.evidenceStrength > bullCase.evidenceStrength ? 'BEAR' : 'SPLIT',
    technicalScore: Math.round((bearCase.evidenceStrength + 78) / 2),
    rationale: isAr
      ? `الحجة البيعية أقوى تقنياً (${bearCase.evidenceStrength}/100 مقابل ${bullCase.evidenceStrength}/100) لتوافق هيكلي H1 و M15 والـ VWAP، لكن انقسام وكيل السيولة وحالة RVOL (${rvol}x) واستنفاد المدى اليومي (${fmtNum(exhaustion, 1)}%) يمنع إصدار إشارة مباشرة قبل التأكيد.`
      : `The bearish case holds stronger structural evidence (${bearCase.evidenceStrength}/100 vs ${bullCase.evidenceStrength}/100) with aligned H1/M15 SMC and VWAP positioning, but independent agents remain divided on trap risk in a ${commodity.quant_regime?.detected_regime ?? 'mixed'} regime.`,
    keyConflict: `H1/M15 structure conflicts with sell-side liquidity sweeps, ${fmtNum(exhaustion, 1)}% ADR exhaustion, and ${rvol}x RVOL.`,
  };

  const riskGuardian = evaluateRiskGuardian(
    commodity,
    audit,
    mode,
    contradictions,
    bullCase.evidenceStrength,
    bearCase.evidenceStrength,
  );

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
    createdAt: nowIso,
    source: 'QUANT_BASELINE',
    modelUsed: 'Quant Engine Pre-Audit',
    language,
    symbol: resolvedSymbol,
    timeframe: 'M15',
    mode,
    priceAtAnalysis: bid,
    marketRegime: commodity.quant_regime.detected_regime,
    session: commodity.meta.market_session,
    hadNewsRisk: audit.activeHighImpactNews.length > 0,
    dataAudit: audit,
    specialists,
    bullCase,
    bearCase,
    debate,
    contradictions,
    technicalJudge,
    riskGuardian,
    finalDecision,
    outcome: null,
  };
}

export function buildDomainSlices(
  payload: Mt5QuantPayload,
  symbol: string,
  calendar: EconomicEvent[],
) {
  const c = payload.commodities[symbol];
  const recentM15 = c.candles_data.M15.slice(-12);
  const recentH1 = c.candles_data.H1.slice(-8);

  return {
    snapshotMeta: {
      symbol: c.meta.symbol,
      broker: payload.broker,
      utc_timestamp: payload.utc_timestamp,
      bid: c.meta.bid,
      ask: c.meta.ask,
      spread_points: c.meta.spread_points,
      spread_status: c.meta.spread_status,
      session: c.meta.market_session,
      in_killzone: c.meta.in_killzone,
    },
    structureSlice: {
      bid: c.meta.bid,
      smc_structure: c.smc_structure,
      quant_regime: c.quant_regime,
      ema20_m15: c.indicators.ema20_m15,
      ema50_m15: c.indicators.ema50_m15,
      ema200_h1: c.indicators.ema200_h1,
      rsi14_m15: c.indicators.rsi14_m15,
      rsi14_h1: c.indicators.rsi14_h1,
      recent_m15_candles: recentM15,
      recent_h1_candles: recentH1,
    },
    volumeSlice: {
      bid: c.meta.bid,
      microstructure_volume: c.microstructure_volume,
      session: c.meta.market_session,
      in_killzone: c.meta.in_killzone,
      recent_m15_volumes: recentM15.map((k) => ({ t: k.t, c: k.c, v: k.v })),
    },
    liquiditySlice: {
      bid: c.meta.bid,
      liquidity_pools: c.liquidity_pools,
      daily_range_exhaustion_pct: c.quant_regime.daily_range_exhaustion_pct,
      atr_m15: c.quant_regime.atr_14.M15,
      recent_m15_highs_lows: recentM15.map((k) => ({ t: k.t, h: k.h, l: k.l, c: k.c })),
    },
    macroSlice: {
      bid: c.meta.bid,
      daily_change_percent: c.meta.daily_change_percent,
      session: c.meta.market_session,
      in_killzone: c.meta.in_killzone,
      basis: c.basis,
      intermarket: payload.intermarket,
      correlations: {
        corr_dxy_h1: c.indicators.corr_dxy_h1,
        corr_xag_h1: c.indicators.corr_xag_h1,
      },
      adr_14: c.quant_regime.adr_14,
      daily_range_exhaustion_pct: c.quant_regime.daily_range_exhaustion_pct,
      economic_calendar: calendar.filter((e) => e.active),
    },
  };
}
