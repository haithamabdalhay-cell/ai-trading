import type { CommitteeRunRecord, TimeframeKey } from './types';

export type AnalysisLevelKind = 'ENTRY' | 'SL' | 'TP1' | 'TP2' | 'TP3';

export interface ValidatedAnalysisLevel {
  kind: AnalysisLevelKind;
  label: string;
  price: number;
  color: string;
}

export interface AnalysisLevelsEvaluation {
  status: 'VALID' | 'STALE' | 'MISMATCH' | 'NONE';
  levels: ValidatedAnalysisLevel[];
  analysisSymbol: string | null;
  analysisTimeframe: TimeframeKey | null;
  analysisCreatedAt: string | null;
  ageMinutes: number | null;
  reason: string;
}

function parseFirstPrice(raw: string | null | undefined): number | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.match(/\b\d+(?:\.\d+)?\b/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function parseTargetPrices(raw: string | null | undefined): number[] {
  if (!raw || typeof raw !== 'string') return [];
  // Extract explicit numeric prices from targetZone without fabricating extra targets
  const matches = raw.match(/\b\d+(?:\.\d+)?\b/g);
  if (!matches) return [];
  const nums: number[] = [];
  for (const m of matches) {
    const num = Number(m);
    if (Number.isFinite(num) && num > 0 && !nums.includes(num)) {
      nums.push(num);
    }
    if (nums.length >= 3) break;
  }
  return nums;
}

/**
 * Extracts confirmed Entry / Stop Loss / TP1..TP3 levels strictly from a stored
 * CommitteeRunRecord. Never fabricates prices if missing or if the decision is WAIT / NO_TRADE.
 */
export function extractValidatedAnalysisLevels(
  run: CommitteeRunRecord | null | undefined,
  currentSymbol: string,
  currentTimeframe: TimeframeKey,
  options?: { maxAgeMinutes?: number; nowMs?: number },
): AnalysisLevelsEvaluation {
  const maxAgeMinutes = options?.maxAgeMinutes ?? 60;
  const nowMs = options?.nowMs ?? Date.now();

  if (!run) {
    return {
      status: 'NONE',
      levels: [],
      analysisSymbol: null,
      analysisTimeframe: null,
      analysisCreatedAt: null,
      ageMinutes: null,
      reason: 'no_analysis',
    };
  }

  const createdMs = Date.parse(run.createdAt);
  const ageMinutes = Number.isFinite(createdMs)
    ? Math.max(0, Math.round(((nowMs - createdMs) / 60000) * 10) / 10)
    : null;

  // Hide levels completely if symbol or timeframe does not match
  if (run.symbol !== currentSymbol || run.timeframe !== currentTimeframe) {
    return {
      status: 'MISMATCH',
      levels: [],
      analysisSymbol: run.symbol,
      analysisTimeframe: run.timeframe,
      analysisCreatedAt: run.createdAt,
      ageMinutes,
      reason: 'symbol_or_timeframe_mismatch',
    };
  }

  // Only BUY / SELL decisions carry confirmed actionable levels
  if (run.finalDecision.status !== 'BUY' && run.finalDecision.status !== 'SELL') {
    return {
      status: 'NONE',
      levels: [],
      analysisSymbol: run.symbol,
      analysisTimeframe: run.timeframe,
      analysisCreatedAt: run.createdAt,
      ageMinutes,
      reason: 'decision_not_directional',
    };
  }

  const plan = run.finalDecision.actionablePlan;
  const entry = parseFirstPrice(plan?.entryZone);
  const sl = parseFirstPrice(plan?.invalidation);
  const targets = parseTargetPrices(plan?.targetZone);

  // If stop loss OR at least one target is missing, do not draw incomplete/unconfirmed levels
  if (sl === null || targets.length === 0) {
    return {
      status: 'NONE',
      levels: [],
      analysisSymbol: run.symbol,
      analysisTimeframe: run.timeframe,
      analysisCreatedAt: run.createdAt,
      ageMinutes,
      reason: 'missing_stop_or_target',
    };
  }

  const levels: ValidatedAnalysisLevel[] = [];
  if (entry !== null) {
    levels.push({ kind: 'ENTRY', label: 'ENTRY', price: entry, color: '#D4A843' });
  }
  levels.push({ kind: 'SL', label: 'SL', price: sl, color: '#EF4444' });

  const tpKinds: Array<'TP1' | 'TP2' | 'TP3'> = ['TP1', 'TP2', 'TP3'];
  targets.slice(0, 3).forEach((price, idx) => {
    levels.push({
      kind: tpKinds[idx],
      label: tpKinds[idx],
      price,
      color: '#10B981',
    });
  });

  const isStale = ageMinutes !== null && ageMinutes > maxAgeMinutes;

  return {
    status: isStale ? 'STALE' : 'VALID',
    levels,
    analysisSymbol: run.symbol,
    analysisTimeframe: run.timeframe,
    analysisCreatedAt: run.createdAt,
    ageMinutes,
    reason: isStale ? 'analysis_stale' : 'ok',
  };
}
