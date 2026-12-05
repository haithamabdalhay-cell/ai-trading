import fs from 'node:fs';
import path from 'node:path';
import {
  buildDeterministicBaselineRun,
  recalculateAgentReliability,
} from '../src/engine/quant.ts';
import type {
  CommitteeRunRecord,
  EconomicEvent,
  Mt5QuantPayload,
  OutcomeEvaluation,
} from '../src/engine/types.ts';
import { logger } from './logger.ts';

export interface AppStore {
  payload: Mt5QuantPayload;
  ingestSource: string;
  lastIngestedAt: string;
  treatAsHistoricalSnapshot: boolean;
  calendar: EconomicEvent[];
  history: CommitteeRunRecord[];
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const SAMPLE_MT5_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/COMMODITIES_QUANT_DATA_8ceaa48a.json',
);

// These IDs were shipped as placeholder/demo events, not as a live economic calendar.
// Remove them from existing persistent stores during load so they cannot trigger risk vetoes.
const DEMO_CALENDAR_EVENT_IDS = new Set([
  'evt-us-pce',
  'evt-fed-minutes',
  'evt-us-claims',
  'evt-us-cpi',
]);

function removeDemoCalendarEvents(store: AppStore): boolean {
  if (!Array.isArray(store.calendar)) {
    store.calendar = [];
    return true;
  }
  const filtered = store.calendar.filter((event) => !DEMO_CALENDAR_EVENT_IDS.has(event.id));
  if (filtered.length === store.calendar.length) return false;
  store.calendar = filtered;
  return true;
}

export function loadSampleMt5Payload(): Mt5QuantPayload {
  const raw = fs.readFileSync(SAMPLE_MT5_PATH, 'utf-8');
  return JSON.parse(raw) as Mt5QuantPayload;
}

function buildSeedHistory(payload: Mt5QuantPayload): CommitteeRunRecord[] {
  // Seed examples must not use a fabricated economic calendar either.
  const baseRun = buildDeterministicBaselineRun(
    payload,
    'XAUUSD',
    'DEEP_ANALYSIS',
    [],
    [],
    'en',
  );

  // Create 4 evaluated historical XAUUSD cycles grounded in earlier candles from the real MT5 file
  const h1Candles = payload.commodities.XAUUSD.candles_data.H1;
  const seedSpecs: Array<{
    id: string;
    candleIndex: number;
    mode: 'NORMAL' | 'DEEP_ANALYSIS' | 'HIGH_RISK';
    status: 'BUY' | 'SELL' | 'WAIT' | 'NO_TRADE';
    bullScore: number;
    bearScore: number;
    regime: string;
    session: string;
    hadNews: boolean;
    rejectionReason: string | null;
    outcome: OutcomeEvaluation;
  }> = [
    {
      id: 'RUN-HIST-04',
      candleIndex: h1Candles.length - 6, // 2026.11.24 17:00 drop candle 3622 -> 3569
      mode: 'DEEP_ANALYSIS',
      status: 'SELL',
      bullScore: 41,
      bearScore: 84,
      regime: 'TRENDING',
      session: 'New_York_Open',
      hadNews: false,
      rejectionReason: null,
      outcome: {
        evaluatedAt: '2026-11-24T19:00:00Z',
        result: 'VALIDATED',
        exitPrice: 3569.0,
        errorSource: 'NONE',
        notes: 'NY breakdown below VWAP (3610) delivered clean expansion into 3569. Bear & Structure nailed alignment.',
        agentCorrectness: {
          structure: true,
          volume: true,
          liquidity: true,
          macro: true,
          bull: false,
          bear: true,
        },
      },
    },
    {
      id: 'RUN-HIST-03',
      candleIndex: h1Candles.length - 10, // 2026.11.24 14:00 London/NY pre-open sweep 3646.67
      mode: 'DEEP_ANALYSIS',
      status: 'WAIT',
      bullScore: 69,
      bearScore: 71,
      regime: 'NOISE',
      session: 'London_NY_Overlap',
      hadNews: false,
      rejectionReason: 'Liquidity Agent flagged London High sweep trap (3646.67) with conflicting Bull/Bear edge.',
      outcome: {
        evaluatedAt: '2026-11-24T16:00:00Z',
        result: 'VALIDATED',
        exitPrice: 3615.15,
        errorSource: 'NONE',
        notes: 'WAIT decision avoided bullish fakeout at 3646.67 before reversal.',
        agentCorrectness: {
          structure: true,
          volume: true,
          liquidity: true,
          macro: true,
          bull: false,
          bear: true,
        },
      },
    },
    {
      id: 'RUN-HIST-02',
      candleIndex: h1Candles.length - 16, // 2026.11.24 08:00 London open
      mode: 'NORMAL',
      status: 'SELL',
      bullScore: 54,
      bearScore: 76,
      regime: 'TRENDING',
      session: 'London_Open',
      hadNews: false,
      rejectionReason: null,
      outcome: {
        evaluatedAt: '2026-11-24T11:00:00Z',
        result: 'INVALIDATED',
        exitPrice: 3635.47,
        errorSource: 'TIMING',
        notes: 'Early London short stopped on mid-session liquidity pull to 3642 before real NY drop.',
        agentCorrectness: {
          structure: true,
          volume: false,
          liquidity: false,
          macro: true,
          bull: true,
          bear: false,
        },
      },
    },
    {
      id: 'RUN-HIST-01',
      candleIndex: h1Candles.length - 22, // 2026.11.24 02:00 Asia spike 3678.27
      mode: 'HIGH_RISK',
      status: 'NO_TRADE',
      bullScore: 74,
      bearScore: 52,
      regime: 'NOISE',
      session: 'Asia_Open',
      hadNews: true,
      rejectionReason: 'High Risk protection lock active during thin Asian volatility spike.',
      outcome: {
        evaluatedAt: '2026-11-24T05:00:00Z',
        result: 'VALIDATED',
        exitPrice: 3633.18,
        errorSource: 'NONE',
        notes: 'Protection lock prevented buying top of Asian High sweep at 3678.27.',
        agentCorrectness: {
          structure: false,
          volume: true,
          liquidity: true,
          macro: true,
          bull: false,
          bear: true,
        },
      },
    },
  ];

  const historicalRuns: CommitteeRunRecord[] = seedSpecs.map((spec) => {
    const candle = h1Candles[Math.max(0, spec.candleIndex)] ?? h1Candles[h1Candles.length - 1];
    const cloned = structuredClone(baseRun);
    cloned.id = spec.id;
    cloned.createdAt = candle.t.replace(/\./g, '-').replace(' ', 'T') + ':00Z';
    cloned.mode = spec.mode;
    cloned.priceAtAnalysis = candle.c;
    cloned.marketRegime = spec.regime;
    cloned.session = spec.session;
    cloned.hadNewsRisk = spec.hadNews;
    cloned.bullCase.evidenceStrength = spec.bullScore;
    cloned.bearCase.evidenceStrength = spec.bearScore;
    cloned.finalDecision.status = spec.status;
    cloned.finalDecision.rejectionReason = spec.rejectionReason;
    cloned.finalDecision.bullCalibratedScore = spec.bullScore;
    cloned.finalDecision.bearCalibratedScore = spec.bearScore;
    cloned.outcome = spec.outcome;
    return cloned;
  });

  const currentRun = buildDeterministicBaselineRun(
    payload,
    'XAUUSD',
    'DEEP_ANALYSIS',
    [],
    historicalRuns,
    'en',
  );
  currentRun.id = 'RUN-LIVE-INIT';

  return [currentRun, ...historicalRuns];
}

let cachedStore: AppStore | null = null;

function ensureStoreLoaded(): AppStore {
  if (cachedStore) return cachedStore;

  if (fs.existsSync(STORE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf-8')) as AppStore;
      if (parsed && parsed.payload && parsed.payload.commodities) {
        // Migrate old stores: drop only known built-in demo events, preserve user-entered entries.
        const changed = removeDemoCalendarEvents(parsed);
        if (changed) {
          persistStore(parsed);
          return parsed;
        }
        cachedStore = parsed;
        return cachedStore;
      }
      logger.warn('storage', 'ensureStoreLoaded', 'store.json missing payload.commodities; reinitializing from sample');
    } catch (err) {
      logger.error(
        'storage',
        'ensureStoreLoaded',
        `Failed to parse store.json, falling back to fresh initialization: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const samplePayload = loadSampleMt5Payload();
  const initialStore: AppStore = {
    payload: samplePayload,
    ingestSource: 'MT5 Snapshot (COMMODITIES_QUANT_DATA_8ceaa48a.json)',
    lastIngestedAt: new Date().toISOString(),
    treatAsHistoricalSnapshot: true,
    // No real calendar feed is connected, so do not seed events that could be mistaken for news.
    calendar: [],
    history: buildSeedHistory(samplePayload),
  };

  persistStore(initialStore);
  cachedStore = initialStore;
  return cachedStore;
}

export function persistStore(store: AppStore): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), 'utf-8');
    cachedStore = store;
  } catch (err) {
    logger.error(
      'storage',
      'persistStore',
      `Failed to persist store.json: ${err instanceof Error ? err.message : String(err)}`,
    );
    throw err;
  }
}

export function getStore(): AppStore {
  return ensureStoreLoaded();
}

export function getStoreSummary() {
  const store = getStore();
  return {
    ...store,
    reliability: recalculateAgentReliability(store.history),
  };
}
