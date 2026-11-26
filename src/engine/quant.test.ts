import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  auditDataQuality,
  buildDeterministicBaselineRun,
  DEFAULT_ECONOMIC_CALENDAR,
  evaluateConsistency,
  evaluateRiskGuardian,
  recalculateAgentReliability,
  resolveFinalDecision,
} from './quant';
import type { Mt5QuantPayload } from './types';

const samplePath = path.resolve(process.cwd(), 'public/assets/aistudio/COMMODITIES_QUANT_DATA_8ceaa48a.json');
const samplePayload = JSON.parse(fs.readFileSync(samplePath, 'utf-8')) as Mt5QuantPayload;

test('auditDataQuality flags stale live feed and missing DOM field', () => {
  const auditLive = auditDataQuality(samplePayload, 'XAUUSD', DEFAULT_ECONOMIC_CALENDAR, {
    nowMs: Date.parse('2026-11-25T03:00:00Z'),
    treatAsHistoricalSnapshot: false,
    staleThresholdMinutes: 15,
  });

  assert.equal(auditLive.isStale, true);
  assert.equal(auditLive.syncStatus, 'STALE');
  assert.ok(auditLive.missingFields.includes('microstructure_volume.dom_buy_pressure_pct'));
  assert.ok(auditLive.warnings.some((w) => w.code === 'STALE_FEED'));
});

test('auditDataQuality allows historical inspection mode without marking STALE critical lock', () => {
  const auditHistorical = auditDataQuality(samplePayload, 'XAUUSD', DEFAULT_ECONOMIC_CALENDAR, {
    nowMs: Date.parse('2026-11-25T03:00:00Z'),
    treatAsHistoricalSnapshot: true,
  });

  assert.equal(auditHistorical.syncStatus, 'SYNCHRONIZED');
  assert.ok(auditHistorical.warnings.some((w) => w.code === 'NOISE_REGIME'));
  assert.ok(auditHistorical.warnings.some((w) => w.code === 'ADR_EXHAUSTED'));
});

test('Risk Guardian VETO overrides Technical Judge SELL when compound trap risk or High Risk mode is active', () => {
  const run = buildDeterministicBaselineRun(
    samplePayload,
    'XAUUSD',
    'DEEP_ANALYSIS',
    DEFAULT_ECONOMIC_CALENDAR,
    [],
    'en',
  );

  // XAUUSD sample has NOISE + 122.95% ADR + 0.33 RVOL + Sydney_Quiet -> Risk Guardian vetoes SELL into WAIT
  assert.equal(run.technicalJudge.leaning, 'SELL');
  assert.equal(run.riskGuardian.vetoTriggered, true);
  assert.equal(run.finalDecision.status, 'WAIT');
  assert.ok(run.finalDecision.rejectionReason && run.finalDecision.rejectionReason.length > 0);

  // High Risk mode must escalate to NO_TRADE
  const highRiskRun = buildDeterministicBaselineRun(
    samplePayload,
    'XAUUSD',
    'HIGH_RISK',
    DEFAULT_ECONOMIC_CALENDAR,
    [],
    'en',
  );
  assert.equal(highRiskRun.finalDecision.status, 'NO_TRADE');
  assert.equal(highRiskRun.riskGuardian.recommendedCap, 'NO_TRADE');
});

test('Consistency Auditor catches price mismatch and inverted invalidation levels', () => {
  const run = buildDeterministicBaselineRun(
    samplePayload,
    'XAUUSD',
    'NORMAL',
    DEFAULT_ECONOMIC_CALENDAR,
    [],
    'en',
  );

  const tamperedBull = {
    ...run.bullCase,
    referencedPrice: 3699.0, // >140 USD drift from live 3556.16
    invalidationPrice: 3590.0, // Above current bid -> invalid for bullish case
  };

  const contradictions = evaluateConsistency(
    run.specialists,
    tamperedBull,
    run.bearCase,
    samplePayload.commodities.XAUUSD,
    run.dataAudit,
  );

  assert.ok(contradictions.some((c) => c.id === 'price-drift-bull-agent' && c.severity === 'HIGH'));
  assert.ok(contradictions.some((c) => c.id === 'bull-invalidation-inverted' && c.severity === 'HIGH'));
});

test('Dual Confidence and Risk Guardian allow clean directional signal when risk gates pass', () => {
  const xau = structuredClone(samplePayload.commodities.XAUUSD);
  xau.quant_regime.detected_regime = 'TRENDING';
  xau.quant_regime.daily_range_exhaustion_pct = 55;
  xau.microstructure_volume.rvol_m15 = 1.45;
  xau.meta.in_killzone = true;
  xau.meta.market_session = 'New_York_Open';

  const cleanPayload: Mt5QuantPayload = {
    ...samplePayload,
    utc_timestamp: new Date().toISOString(),
    commodities: { XAUUSD: xau },
  };

  const cleanAudit = auditDataQuality(cleanPayload, 'XAUUSD', [], {
    treatAsHistoricalSnapshot: false,
  });
  const risk = evaluateRiskGuardian(xau, cleanAudit, 'DEEP_ANALYSIS', [], 48, 86);
  assert.equal(risk.vetoTriggered, false);

  const baseline = buildDeterministicBaselineRun(cleanPayload, 'XAUUSD', 'DEEP_ANALYSIS', [], [], 'en');
  const finalDecision = resolveFinalDecision(
    {
      leaning: 'SELL',
      winningSide: 'BEAR',
      technicalScore: 84,
      rationale: 'Aligned bearish structure with high killzone RVOL.',
      keyConflict: 'None',
    },
    risk,
    { ...baseline.bullCase, evidenceStrength: 48 },
    { ...baseline.bearCase, evidenceStrength: 86 },
    recalculateAgentReliability([]),
    'en',
  );

  assert.equal(finalDecision.status, 'SELL');
  assert.ok(finalDecision.bearCalibratedScore > finalDecision.bullCalibratedScore);
});

test('recalculateAgentReliability updates Historical Reliability from evaluated Agent Memory outcomes', () => {
  const run1 = buildDeterministicBaselineRun(samplePayload, 'XAUUSD', 'NORMAL', [], [], 'en');
  const run2 = buildDeterministicBaselineRun(samplePayload, 'XAUUSD', 'NORMAL', [], [], 'en');

  run1.outcome = {
    evaluatedAt: new Date().toISOString(),
    result: 'VALIDATED',
    exitPrice: 3530,
    errorSource: 'NONE',
    notes: 'Bear thesis hit target',
    agentCorrectness: {
      structure: true,
      volume: true,
      liquidity: false,
      macro: true,
      bull: false,
      bear: true,
    },
  };

  run2.outcome = {
    evaluatedAt: new Date().toISOString(),
    result: 'VALIDATED',
    exitPrice: 3525,
    errorSource: 'NONE',
    notes: 'Second validated cycle',
    agentCorrectness: {
      structure: true,
      volume: true,
      liquidity: false,
      macro: true,
      bull: false,
      bear: true,
    },
  };

  const metrics = recalculateAgentReliability([run1, run2]);
  const bearMetric = metrics.find((m) => m.agentId === 'bear')!;
  const bullMetric = metrics.find((m) => m.agentId === 'bull')!;

  assert.equal(bearMetric.evaluatedCount, 2);
  assert.equal(bearMetric.wins, 2);
  assert.ok(bearMetric.historicalReliability > bullMetric.historicalReliability);
});

test('buildDeterministicBaselineRun handles sparse MT5 JSON with null liquidity, SMC, VWAP, and ATR fields without crashing', () => {
  const sparse = structuredClone(samplePayload) as unknown as Record<string, unknown>;
  const xau = (sparse.commodities as Record<string, Record<string, unknown>>).XAUUSD;
  (xau.liquidity_pools as Record<string, unknown>).london_high = { price: null, swept: false };
  (xau.liquidity_pools as Record<string, unknown>).london_low = { price: null, swept: false };
  (xau.liquidity_pools as Record<string, unknown>).asian_high = { price: null, swept: false };
  (xau.liquidity_pools as Record<string, unknown>).asian_low = { price: null, swept: false };
  (xau.liquidity_pools as Record<string, unknown>).ny_830_am_open = null;
  ((xau.smc_structure as Record<string, Record<string, unknown>>).macro).bos_level = null;
  ((xau.smc_structure as Record<string, Record<string, unknown>>).macro).choch_level = null;
  ((xau.smc_structure as Record<string, Record<string, unknown>>).macro).nearest_fvg_bearish = null;
  ((xau.smc_structure as Record<string, Record<string, unknown>>).micro).bos_level = null;
  ((xau.smc_structure as Record<string, Record<string, unknown>>).micro).choch_level = null;
  ((xau.smc_structure as Record<string, Record<string, unknown>>).micro).nearest_fvg_bearish = null;
  (xau.microstructure_volume as Record<string, unknown>).daily_vwap = null;
  (xau.microstructure_volume as Record<string, unknown>).poc_level = null;
  (xau.microstructure_volume as Record<string, unknown>).va_low = null;
  (xau.microstructure_volume as Record<string, unknown>).va_high = null;
  (xau.quant_regime as Record<string, unknown>).daily_range_exhaustion_pct = null;
  ((xau.quant_regime as Record<string, Record<string, unknown>>).atr_14).M5 = null;
  (xau.basis as Record<string, unknown>).basis_spread_usd = null;

  const runEn = buildDeterministicBaselineRun(
    sparse as unknown as Mt5QuantPayload,
    'XAUUSD',
    'DEEP_ANALYSIS',
    [],
    [],
    'en',
  );
  const runAr = buildDeterministicBaselineRun(
    sparse as unknown as Mt5QuantPayload,
    'XAUUSD',
    'DEEP_ANALYSIS',
    [],
    [],
    'ar',
  );

  assert.equal(runEn.symbol, 'XAUUSD');
  assert.equal(runAr.symbol, 'XAUUSD');
  assert.equal(runEn.specialists.length, 4);
  assert.ok(runEn.specialists[2].summary.includes('N/A'));
});

