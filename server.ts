import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  auditDataQuality,
  buildDeterministicBaselineRun,
  computeSnapshotId,
  recalculateAgentReliability,
} from './src/engine/quant.ts';
import type {
  CommitteeRunRecord,
  EconomicEvent,
  LanguageCode,
  Mt5QuantPayload,
  OperatingMode,
  OutcomeEvaluation,
  TimeframeKey,
} from './src/engine/types.ts';
import { GeminiRateLimitError, runLiveCommittee } from './server/committee.ts';
import { getStore, getStoreSummary, loadSampleMt5Payload, persistStore } from './server/storage.ts';

const MAX_CACHE_ENTRIES = 40;
const committeeCache = new Map<string, { run: CommitteeRunRecord; cachedAt: string }>();

function buildCommitteeCacheKey(params: {
  payload: Mt5QuantPayload;
  symbol: string;
  timeframe: TimeframeKey;
  mode: OperatingMode;
  language: LanguageCode;
  calendar: EconomicEvent[];
  treatAsHistoricalSnapshot: boolean;
}): string {
  const snapshotId = computeSnapshotId(params.payload, params.symbol);
  const activeCalSig = params.calendar
    .filter((evt) => evt.active)
    .map((evt) => `${evt.id}:${evt.impact}:${evt.minutesUntil}`)
    .sort()
    .join(',');
  return [
    snapshotId,
    params.symbol,
    params.timeframe,
    params.mode,
    params.language,
    params.treatAsHistoricalSnapshot ? 'hist' : 'live',
    activeCalSig,
  ].join('|');
}

function setBoundedCache(key: string, run: CommitteeRunRecord): string {
  const cachedAt = new Date().toISOString();
  if (committeeCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = committeeCache.keys().next().value;
    if (oldestKey) committeeCache.delete(oldestKey);
  }
  committeeCache.set(key, { run, cachedAt });
  return cachedAt;
}

function validateMt5Payload(body: unknown): Mt5QuantPayload {
  if (!body || typeof body !== 'object') {
    throw new Error('Invalid JSON payload: expected an object.');
  }
  const candidate = body as Partial<Mt5QuantPayload>;
  if (!candidate.commodities || typeof candidate.commodities !== 'object') {
    throw new Error('Missing "commodities" object in MT5 payload.');
  }
  const symbols = Object.keys(candidate.commodities);
  if (symbols.length === 0) {
    throw new Error('MT5 payload must contain at least one symbol under "commodities".');
  }
  const first = candidate.commodities[symbols[0]];
  if (!first?.meta?.bid || !first?.candles_data?.M15) {
    throw new Error('MT5 commodity entry is missing required "meta.bid" or "candles_data.M15".');
  }
  return candidate as Mt5QuantPayload;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  // Allow MT5 EA or local laptop tools to post directly without friction
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  // GET /api/state — current synchronized MT5 hub + Agent Memory + Reliability
  app.get('/api/state', (_req, res) => {
    try {
      const summary = getStoreSummary();
      const defaultSymbol = summary.payload.commodities.XAUUSD
        ? 'XAUUSD'
        : Object.keys(summary.payload.commodities)[0];
      const audit = auditDataQuality(summary.payload, defaultSymbol, summary.calendar, {
        treatAsHistoricalSnapshot: summary.treatAsHistoricalSnapshot,
      });
      res.json({
        ...summary,
        defaultSymbol,
        audit,
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to load state' });
    }
  });

  // POST /api/committee/run — execute live Gemini multi-agent committee with smart snapshot cache
  app.post('/api/committee/run', async (req, res) => {
    try {
      const store = getStore();
      const symbol = String(req.body?.symbol || 'XAUUSD');
      const timeframe = (req.body?.timeframe || 'M15') as TimeframeKey;
      const mode = (req.body?.mode || 'DEEP_ANALYSIS') as OperatingMode;
      const language = (req.body?.language || 'en') as LanguageCode;
      const force = Boolean(req.body?.force);
      const treatAsHistoricalSnapshot =
        typeof req.body?.treatAsHistoricalSnapshot === 'boolean'
          ? req.body.treatAsHistoricalSnapshot
          : store.treatAsHistoricalSnapshot;

      const cacheKey = buildCommitteeCacheKey({
        payload: store.payload,
        symbol,
        timeframe,
        mode,
        language,
        calendar: store.calendar,
        treatAsHistoricalSnapshot,
      });

      if (!force) {
        const cached = committeeCache.get(cacheKey);
        if (cached) {
          res.json({
            run: cached.run,
            history: store.history,
            reliability: recalculateAgentReliability(store.history),
            fromCache: true,
            cachedAt: cached.cachedAt,
          });
          return;
        }
      }

      const record = await runLiveCommittee({
        payload: store.payload,
        symbol,
        timeframe,
        mode,
        language,
        calendar: store.calendar,
        history: store.history,
        treatAsHistoricalSnapshot,
      });

      setBoundedCache(cacheKey, record);

      const updatedHistory = [record, ...store.history].slice(0, 50);
      persistStore({
        ...store,
        treatAsHistoricalSnapshot,
        history: updatedHistory,
      });

      res.json({
        run: record,
        history: updatedHistory,
        reliability: recalculateAgentReliability(updatedHistory),
        fromCache: false,
      });
    } catch (error) {
      if (error instanceof GeminiRateLimitError) {
        res.status(error.statusCode).json({
          error: error.message,
          retryAfterSeconds: error.retryAfterSeconds,
        });
        return;
      }
      const message = error instanceof Error ? error.message : 'Committee execution failed';
      res.status(500).json({ error: message });
    }
  });

  // POST /api/committee/quant-snapshot — fast deterministic refresh when switching symbol/mode without spending API calls
  app.post('/api/committee/quant-snapshot', (req, res) => {
    try {
      const store = getStore();
      const symbol = String(req.body?.symbol || 'XAUUSD');
      const mode = (req.body?.mode || 'DEEP_ANALYSIS') as OperatingMode;
      const language = (req.body?.language || 'en') as LanguageCode;
      const record = buildDeterministicBaselineRun(
        store.payload,
        symbol,
        mode,
        store.calendar,
        store.history,
        language,
      );
      res.json({ run: record });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Quant snapshot failed' });
    }
  });

  // POST /api/mt5/ingest — receive live MT5 EA JSON directly (or file upload / paste)
  app.post('/api/mt5/ingest', (req, res) => {
    try {
      const payload = validateMt5Payload(req.body?.payload ?? req.body);
      const sourceLabel = String(req.body?.source || 'MT5 EA Live Push');
      const store = getStore();
      const nowIso = new Date().toISOString();

      // Auto-detect if fresh live feed (< 15m old)
      const ageMin = Math.abs(Date.now() - Date.parse(payload.utc_timestamp)) / 60000;
      const treatAsHistoricalSnapshot = Number.isFinite(ageMin) ? ageMin > 15 : true;

      persistStore({
        ...store,
        payload,
        ingestSource: sourceLabel,
        lastIngestedAt: nowIso,
        treatAsHistoricalSnapshot,
      });

      const symbol = payload.commodities.XAUUSD ? 'XAUUSD' : Object.keys(payload.commodities)[0];
      const audit = auditDataQuality(payload, symbol, store.calendar, { treatAsHistoricalSnapshot });
      res.json({
        ok: true,
        symbol,
        ingestSource: sourceLabel,
        lastIngestedAt: nowIso,
        treatAsHistoricalSnapshot,
        payload,
        audit,
      });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid MT5 JSON' });
    }
  });

  // POST /api/mt5/fetch-url — pull MT5 JSON from a remote URL
  app.post('/api/mt5/fetch-url', async (req, res) => {
    try {
      const rawUrl = String(req.body?.url || '').trim();
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl);
      } catch {
        res.status(400).json({ error: 'Please provide a valid HTTP or HTTPS JSON URL.' });
        return;
      }
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        res.status(400).json({ error: 'Only http:// and https:// URLs are supported.' });
        return;
      }
      // Block cloud metadata IP
      if (parsedUrl.hostname === '169.254.169.254' || parsedUrl.hostname === 'metadata.google.internal') {
        res.status(400).json({ error: 'Blocked restricted host.' });
        return;
      }

      const upstream = await fetch(parsedUrl.toString(), { signal: AbortSignal.timeout(10000) });
      if (!upstream.ok) {
        res.status(502).json({ error: `Remote feed returned HTTP ${upstream.status}.` });
        return;
      }
      const rawText = await upstream.text();
      if (rawText.trimStart().startsWith('<')) {
        res.status(400).json({
          error:
            'The URL returned an HTML webpage instead of raw MT5 JSON. Provide a direct JSON link or use "Link Live MT5 File (5s)".',
        });
        return;
      }
      let json: unknown;
      try {
        json = JSON.parse(rawText);
      } catch {
        res.status(400).json({ error: 'Remote URL did not return valid JSON.' });
        return;
      }
      const payload = validateMt5Payload(json);
      const store = getStore();
      const nowIso = new Date().toISOString();
      const ageMin = Math.abs(Date.now() - Date.parse(payload.utc_timestamp)) / 60000;
      const treatAsHistoricalSnapshot = Number.isFinite(ageMin) ? ageMin > 15 : true;

      persistStore({
        ...store,
        payload,
        ingestSource: `URL Feed (${parsedUrl.host})`,
        lastIngestedAt: nowIso,
        treatAsHistoricalSnapshot,
      });

      const symbol = payload.commodities.XAUUSD ? 'XAUUSD' : Object.keys(payload.commodities)[0];
      res.json({
        ok: true,
        payload,
        ingestSource: `URL Feed (${parsedUrl.host})`,
        lastIngestedAt: nowIso,
        treatAsHistoricalSnapshot,
        audit: auditDataQuality(payload, symbol, store.calendar, { treatAsHistoricalSnapshot }),
      });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to fetch URL feed' });
    }
  });

  // POST /api/mt5/settings — toggle Live vs Historical Snapshot freshness enforcement
  app.post('/api/mt5/settings', (req, res) => {
    const store = getStore();
    const treatAsHistoricalSnapshot = Boolean(req.body?.treatAsHistoricalSnapshot);
    persistStore({ ...store, treatAsHistoricalSnapshot });
    const symbol = store.payload.commodities.XAUUSD ? 'XAUUSD' : Object.keys(store.payload.commodities)[0];
    res.json({
      treatAsHistoricalSnapshot,
      audit: auditDataQuality(store.payload, symbol, store.calendar, { treatAsHistoricalSnapshot }),
    });
  });

  // POST /api/mt5/reset — restore sample MT5 JSON
  app.post('/api/mt5/reset', (_req, res) => {
    const store = getStore();
    const sample = loadSampleMt5Payload();
    const nowIso = new Date().toISOString();
    persistStore({
      ...store,
      payload: sample,
      ingestSource: 'MT5 Snapshot (COMMODITIES_QUANT_DATA_8ceaa48a.json)',
      lastIngestedAt: nowIso,
      treatAsHistoricalSnapshot: true,
    });
    res.json({ ok: true, ...getStoreSummary() });
  });

  // Economic Calendar CRUD
  app.post('/api/calendar', (req, res) => {
    const store = getStore();
    const title = String(req.body?.title || '').trim();
    if (!title) {
      res.status(400).json({ error: 'Event title is required.' });
      return;
    }
    const newEvent: EconomicEvent = {
      id: `evt-${Date.now().toString(36)}`,
      title,
      currency: (req.body?.currency || 'USD') as EconomicEvent['currency'],
      impact: (req.body?.impact || 'HIGH') as EconomicEvent['impact'],
      minutesUntil: Math.max(0, Number(req.body?.minutesUntil ?? 20)),
      forecast: String(req.body?.forecast || 'TBD'),
      previous: String(req.body?.previous || 'TBD'),
      active: true,
    };
    const calendar = [newEvent, ...store.calendar];
    persistStore({ ...store, calendar });
    res.json({ calendar });
  });

  app.patch('/api/calendar/:id', (req, res) => {
    const store = getStore();
    const calendar = store.calendar.map((evt) =>
      evt.id === req.params.id
        ? {
            ...evt,
            active: typeof req.body?.active === 'boolean' ? req.body.active : evt.active,
            minutesUntil:
              typeof req.body?.minutesUntil === 'number' ? req.body.minutesUntil : evt.minutesUntil,
          }
        : evt,
    );
    persistStore({ ...store, calendar });
    res.json({ calendar });
  });

  app.delete('/api/calendar/:id', (req, res) => {
    const store = getStore();
    const calendar = store.calendar.filter((evt) => evt.id !== req.params.id);
    persistStore({ ...store, calendar });
    res.json({ calendar });
  });

  // Agent Memory Outcome Evaluation
  app.post('/api/memory/:id/evaluate', (req, res) => {
    const store = getStore();
    const target = store.history.find((h) => h.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'Cycle record not found.' });
      return;
    }
    const outcome: OutcomeEvaluation = {
      evaluatedAt: new Date().toISOString(),
      result: (req.body?.result || 'VALIDATED') as OutcomeEvaluation['result'],
      exitPrice: Number(req.body?.exitPrice ?? target.priceAtAnalysis),
      errorSource: (req.body?.errorSource || 'NONE') as OutcomeEvaluation['errorSource'],
      notes: String(req.body?.notes || '').trim() || 'Evaluated by trader.',
      agentCorrectness: req.body?.agentCorrectness ?? {
        structure: req.body?.result === 'VALIDATED',
        volume: req.body?.result === 'VALIDATED',
        liquidity: req.body?.result === 'VALIDATED',
        macro: true,
        bull: target.finalDecision.status === 'BUY' ? req.body?.result === 'VALIDATED' : req.body?.result !== 'VALIDATED',
        bear: target.finalDecision.status === 'SELL' ? req.body?.result === 'VALIDATED' : req.body?.result !== 'VALIDATED',
      },
    };

    const history = store.history.map((h) => (h.id === req.params.id ? { ...h, outcome } : h));
    persistStore({ ...store, history });
    res.json({
      history,
      reliability: recalculateAgentReliability(history),
    });
  });

  // Ensure unmatched /api/* endpoints always return JSON rather than Vite index.html
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Aurum Desk server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
