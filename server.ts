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
import {
  clearMt5IngestFailure,
  getHealthSnapshot,
  isValidServiceId,
  recordMt5IngestFailure,
  runAllHealthChecks,
  runSingleHealthCheck,
  startHealthScheduler,
} from './server/health.ts';
import { createTraceId, logger, queryLogs } from './server/logger.ts';
import {
  evaluateAndSendAlert,
  getAlertStateSummary,
  sendTelegramMessage,
  updateAlertSettings,
} from './server/telegram.ts';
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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Gemini-Key, X-Gemini-Backup-Key');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  // Read-only Health & Logs API (Phase 1)
  app.get('/api/health', async (req, res) => {
    const traceId = createTraceId('api');
    try {
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const snapshot = refresh ? await runAllHealthChecks('api_refresh') : getHealthSnapshot();
      res.json(snapshot);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to compute health snapshot';
      logger.error('health', 'GET /api/health', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  app.get('/api/health/check/:service', async (req, res) => {
    const traceId = createTraceId('api');
    const rawService = String(req.params.service || '').trim().toLowerCase();
    if (!isValidServiceId(rawService)) {
      logger.warn('health', 'GET /api/health/check', `Invalid service requested: ${rawService}`, undefined, traceId);
      res.status(400).json({ error: `Unknown service: ${rawService}`, traceId });
      return;
    }
    try {
      const record = await runSingleHealthCheck(rawService);
      res.json({ service: record, snapshot: getHealthSnapshot() });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Single service health check failed';
      logger.error('health', 'GET /api/health/check', msg, { service: rawService }, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  app.get('/api/logs', (req, res) => {
    const traceId = createTraceId('api');
    try {
      const entries = queryLogs({
        service: typeof req.query.service === 'string' ? req.query.service : undefined,
        level: typeof req.query.level === 'string' ? req.query.level : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : 100,
      });
      res.json({ logs: entries, count: entries.length });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to read logs';
      logger.error('server', 'GET /api/logs', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });


  // Telegram Alerts Settings & Evaluation API (Phase 4)
  app.get('/api/alerts/settings', (_req, res) => {
    const traceId = createTraceId('alrt');
    try {
      res.json(getAlertStateSummary());
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to load alert settings';
      logger.error('alerts', 'GET /api/alerts/settings', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  app.post('/api/alerts/settings', (req, res) => {
    const traceId = createTraceId('alrt');
    try {
      updateAlertSettings(req.body || {});
      res.json({ ok: true, ...getAlertStateSummary() });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to update alert settings';
      logger.error('alerts', 'POST /api/alerts/settings', msg, undefined, traceId);
      res.status(400).json({ error: msg, traceId });
    }
  });

  app.post('/api/alerts/evaluate', async (req, res) => {
    const traceId = createTraceId('alrt');
    try {
      const symbol = String(req.body?.symbol || 'XAUUSD');
      const signal = String(req.body?.signal || 'ANALYSIS_READY');
      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const result = await evaluateAndSendAlert({ symbol, signal, reason });
      res.json(result);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Alert evaluation failed';
      logger.error('alerts', 'POST /api/alerts/evaluate', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  // Direct Telegram summary send (Phase 5 — requires explicit user confirmation)
  app.post('/api/telegram/send-summary', async (req, res) => {
    const traceId = createTraceId('tg');
    try {
      if (req.body?.confirmed !== true) {
        res.status(400).json({ error: 'Explicit user confirmation is required before sending to Telegram.', traceId });
        return;
      }
      const text = String(req.body?.text || '').trim();
      if (!text) {
        res.status(400).json({ error: 'Summary text is required.', traceId });
        return;
      }
      const sendRes = await sendTelegramMessage(text, traceId);
      if (!sendRes.ok) {
        res.status(502).json({ ok: false, error: sendRes.error, traceId });
        return;
      }
      res.json({ ok: true, attempts: sendRes.attempts, traceId });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to send Telegram summary';
      logger.error('telegram', 'POST /api/telegram/send-summary', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  // GET /api/state — current synchronized MT5 hub + Agent Memory + Reliability
  app.get('/api/state', (_req, res) => {
    const traceId = createTraceId('api');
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
      const msg = error instanceof Error ? error.message : 'Failed to load state';
      logger.error('server', 'GET /api/state', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  // POST /api/committee/run — execute live Gemini multi-agent committee with smart snapshot cache
  app.post('/api/committee/run', async (req, res) => {
    const traceId = createTraceId('cmte');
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
          logger.info('gemini', 'committee_run', `Served cached committee result for ${symbol} ${timeframe}`, { mode }, traceId);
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

      const overrideApiKeys = [
        req.header('x-gemini-key') || '',
        req.header('x-gemini-backup-key') || '',
      ].filter((k) => k.trim().length > 0);

      const record = await runLiveCommittee({
        payload: store.payload,
        symbol,
        timeframe,
        mode,
        language,
        calendar: store.calendar,
        history: store.history,
        treatAsHistoricalSnapshot,
        overrideApiKeys,
      });

      setBoundedCache(cacheKey, record);

      const updatedHistory = [record, ...store.history].slice(0, 50);
      persistStore({
        ...store,
        treatAsHistoricalSnapshot,
        history: updatedHistory,
      });

      logger.info(
        'gemini',
        'committee_run',
        `Completed live committee run ${record.id} for ${symbol} ${timeframe} -> ${record.finalDecision.status}`,
        { mode, modelUsed: record.modelUsed },
        traceId,
      );

      res.json({
        run: record,
        history: updatedHistory,
        reliability: recalculateAgentReliability(updatedHistory),
        fromCache: false,
      });
    } catch (error) {
      if (error instanceof GeminiRateLimitError) {
        logger.warn('gemini', 'committee_run', error.message, { statusCode: error.statusCode, retryAfterSeconds: error.retryAfterSeconds }, traceId);
        res.status(error.statusCode).json({
          error: error.message,
          retryAfterSeconds: error.retryAfterSeconds,
          traceId,
        });
        return;
      }
      const message = error instanceof Error ? error.message : 'Committee execution failed';
      logger.error('gemini', 'committee_run', message, undefined, traceId);
      res.status(500).json({ error: message, traceId });
    }
  });

  // POST /api/committee/quant-snapshot — fast deterministic refresh when switching symbol/mode without spending API calls
  app.post('/api/committee/quant-snapshot', (req, res) => {
    const traceId = createTraceId('qnt');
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
      const msg = error instanceof Error ? error.message : 'Quant snapshot failed';
      logger.warn('server', 'quant_snapshot', msg, undefined, traceId);
      res.status(400).json({ error: msg, traceId });
    }
  });

  // POST /api/mt5/ingest — receive live MT5 EA JSON directly (or file upload / paste)
  app.post('/api/mt5/ingest', (req, res) => {
    const traceId = createTraceId('mt5');
    try {
      const payload = validateMt5Payload(req.body?.payload ?? req.body);
      const sourceLabel = String(req.body?.source || 'MT5 EA Live Push');
      const store = getStore();
      const nowIso = new Date().toISOString();

      // Auto-detect if fresh live feed (< 15m old)
      const ageMin = Math.abs(Date.now() - Date.parse(payload.utc_timestamp)) / 60000;
      const treatAsHistoricalSnapshot =
        typeof req.body?.treatAsHistoricalSnapshot === 'boolean'
          ? req.body.treatAsHistoricalSnapshot
          : Number.isFinite(ageMin)
            ? ageMin > 15
            : true;

      persistStore({
        ...store,
        payload,
        ingestSource: sourceLabel,
        lastIngestedAt: nowIso,
        treatAsHistoricalSnapshot,
      });

      clearMt5IngestFailure();
      const symbol = payload.commodities.XAUUSD ? 'XAUUSD' : Object.keys(payload.commodities)[0];
      const audit = auditDataQuality(payload, symbol, store.calendar, { treatAsHistoricalSnapshot });
      logger.info(
        'mt5',
        'ingest',
        `Ingested MT5 payload for ${symbol} from ${sourceLabel} (age ${Number.isFinite(ageMin) ? ageMin.toFixed(1) : 'N/A'}m)`,
        { symbol, treatAsHistoricalSnapshot, syncStatus: audit.syncStatus },
        traceId,
      );
      void runSingleHealthCheck('mt5');
      void evaluateAndSendAlert({ symbol, signal: 'MARKET_WINDOW_READY', payload, treatAsHistoricalSnapshot }).catch((e) => {
        logger.error('alerts', 'auto_evaluate', e instanceof Error ? e.message : String(e), { symbol }, traceId);
      });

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
      const msg = error instanceof Error ? error.message : 'Invalid MT5 JSON';
      recordMt5IngestFailure(msg);
      logger.error('mt5', 'ingest', `Rejected malformed MT5 payload: ${msg}`, undefined, traceId);
      res.status(400).json({ error: msg, traceId });
    }
  });

  // POST /api/mt5/fetch-url — pull MT5 JSON from a remote URL
  app.post('/api/mt5/fetch-url', async (req, res) => {
    const traceId = createTraceId('mt5');
    try {
      const rawUrl = String(req.body?.url || '').trim();
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(rawUrl);
      } catch (parseErr) {
        logger.warn('mt5', 'fetch_url', `Invalid URL provided: ${parseErr instanceof Error ? parseErr.message : String(parseErr)}`, undefined, traceId);
        res.status(400).json({ error: 'Please provide a valid HTTP or HTTPS JSON URL.', traceId });
        return;
      }
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        logger.warn('mt5', 'fetch_url', `Rejected unsupported protocol ${parsedUrl.protocol}`, undefined, traceId);
        res.status(400).json({ error: 'Only http:// and https:// URLs are supported.', traceId });
        return;
      }
      // Block cloud metadata IP
      if (parsedUrl.hostname === '169.254.169.254' || parsedUrl.hostname === 'metadata.google.internal') {
        logger.warn('mt5', 'fetch_url', `Blocked restricted metadata host ${parsedUrl.hostname}`, undefined, traceId);
        res.status(400).json({ error: 'Blocked restricted host.', traceId });
        return;
      }

      const upstream = await fetch(parsedUrl.toString(), { signal: AbortSignal.timeout(10000) });
      if (!upstream.ok) {
        logger.warn('mt5', 'fetch_url', `Remote feed returned HTTP ${upstream.status}`, { host: parsedUrl.host }, traceId);
        res.status(502).json({ error: `Remote feed returned HTTP ${upstream.status}.`, traceId });
        return;
      }
      const rawText = await upstream.text();
      if (rawText.trimStart().startsWith('<')) {
        logger.warn('mt5', 'fetch_url', 'Remote URL returned HTML instead of JSON', { host: parsedUrl.host }, traceId);
        res.status(400).json({
          error:
            'The URL returned an HTML webpage instead of raw MT5 JSON. Provide a direct JSON link or use "Link Live MT5 File (5s)".',
          traceId,
        });
        return;
      }
      let json: unknown;
      try {
        json = JSON.parse(rawText);
      } catch (jsonErr) {
        logger.error('mt5', 'fetch_url', `Remote URL returned invalid JSON: ${jsonErr instanceof Error ? jsonErr.message : String(jsonErr)}`, { host: parsedUrl.host }, traceId);
        res.status(400).json({ error: 'Remote URL did not return valid JSON.', traceId });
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

      clearMt5IngestFailure();
      const symbol = payload.commodities.XAUUSD ? 'XAUUSD' : Object.keys(payload.commodities)[0];
      logger.info('mt5', 'fetch_url', `Pulled MT5 payload from ${parsedUrl.host} for ${symbol}`, undefined, traceId);
      void runSingleHealthCheck('mt5');

      res.json({
        ok: true,
        payload,
        ingestSource: `URL Feed (${parsedUrl.host})`,
        lastIngestedAt: nowIso,
        treatAsHistoricalSnapshot,
        audit: auditDataQuality(payload, symbol, store.calendar, { treatAsHistoricalSnapshot }),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to fetch URL feed';
      recordMt5IngestFailure(msg);
      logger.error('mt5', 'fetch_url', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  // POST /api/mt5/settings — toggle Live vs Historical Snapshot freshness enforcement
  app.post('/api/mt5/settings', (req, res) => {
    const traceId = createTraceId('mt5');
    try {
      const store = getStore();
      const treatAsHistoricalSnapshot = Boolean(req.body?.treatAsHistoricalSnapshot);
      persistStore({ ...store, treatAsHistoricalSnapshot });
      const symbol = store.payload.commodities.XAUUSD ? 'XAUUSD' : Object.keys(store.payload.commodities)[0];
      logger.info('mt5', 'settings', `Updated treatAsHistoricalSnapshot=${treatAsHistoricalSnapshot}`, undefined, traceId);
      void runSingleHealthCheck('mt5');
      res.json({
        treatAsHistoricalSnapshot,
        audit: auditDataQuality(store.payload, symbol, store.calendar, { treatAsHistoricalSnapshot }),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to update MT5 settings';
      logger.error('mt5', 'settings', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  // POST /api/mt5/reset — restore sample MT5 JSON
  app.post('/api/mt5/reset', (_req, res) => {
    const traceId = createTraceId('mt5');
    try {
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
      clearMt5IngestFailure();
      logger.info('mt5', 'reset', 'Restored sample MT5 snapshot payload', undefined, traceId);
      void runSingleHealthCheck('mt5');
      res.json({ ok: true, ...getStoreSummary() });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to reset MT5 snapshot';
      logger.error('mt5', 'reset', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  // Economic Calendar CRUD
  app.post('/api/calendar', (req, res) => {
    const traceId = createTraceId('cal');
    try {
      const store = getStore();
      const title = String(req.body?.title || '').trim();
      if (!title) {
        res.status(400).json({ error: 'Event title is required.', traceId });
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
      logger.info('server', 'calendar_add', `Added economic event: ${title}`, { impact: newEvent.impact }, traceId);
      res.json({ calendar });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to add calendar event';
      logger.error('server', 'calendar_add', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  app.patch('/api/calendar/:id', (req, res) => {
    const traceId = createTraceId('cal');
    try {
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
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to update calendar event';
      logger.error('server', 'calendar_update', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  app.delete('/api/calendar/:id', (req, res) => {
    const traceId = createTraceId('cal');
    try {
      const store = getStore();
      const calendar = store.calendar.filter((evt) => evt.id !== req.params.id);
      persistStore({ ...store, calendar });
      res.json({ calendar });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to delete calendar event';
      logger.error('server', 'calendar_delete', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  // Agent Memory Outcome Evaluation
  app.post('/api/memory/:id/evaluate', (req, res) => {
    const traceId = createTraceId('mem');
    try {
      const store = getStore();
      const target = store.history.find((h) => h.id === req.params.id);
      if (!target) {
        res.status(404).json({ error: 'Cycle record not found.', traceId });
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
      logger.info('server', 'memory_evaluate', `Evaluated cycle ${req.params.id} as ${outcome.result}`, undefined, traceId);
      res.json({
        history,
        reliability: recalculateAgentReliability(history),
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Failed to evaluate cycle';
      logger.error('server', 'memory_evaluate', msg, undefined, traceId);
      res.status(500).json({ error: msg, traceId });
    }
  });

  // Ensure unmatched /api/* endpoints always return JSON rather than Vite index.html
  app.all('/api/*', (req, res) => {
    logger.warn('server', 'not_found', `Unmatched API route: ${req.method} ${req.path}`);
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

  startHealthScheduler();

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, '0.0.0.0', () => {
    logger.info('server', 'startup', `Aurum Desk server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  logger.error('server', 'startup_fatal', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
