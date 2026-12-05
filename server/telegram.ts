import fs from 'node:fs';
import path from 'node:path';
import { auditDataQuality, evaluateRiskGuardian, buildDeterministicBaselineRun } from '../src/engine/quant.ts';
import type { Mt5QuantPayload } from '../src/engine/types.ts';
import { createTraceId, logger, redactSecrets } from './logger.ts';
import { getStore } from './storage.ts';

export interface AlertSettings {
  enabled: boolean;
  symbols: string[];
  allowedSessions: string[];
  allowedUtcHours: { start: number; end: number };
  minRvol: number;
  minAtrM15: number;
  maxAdrExhaustionPct: number;
  maxSpreadPoints: number;
  maxDataAgeMinutes: number;
  cooldownMinutes: number;
}

export interface AlertHistoryEntry {
  id: string;
  timestamp: string;
  symbol: string;
  signal: string;
  dedupKey: string;
  sent: boolean;
  reason: string;
  dataAgeMinutes: number | null;
}

interface PersistedAlertState {
  settings: AlertSettings;
  cooldowns: Record<string, string>; // dedupKey -> ISO timestamp of last sent alert
  history: AlertHistoryEntry[];
}

const STATE_PATH = path.resolve(process.cwd(), 'data', 'alerts-state.json');
const SEND_TIMEOUT_MS = 7000;
const MAX_RETRIES = 2;

const DEFAULT_SETTINGS: AlertSettings = {
  enabled: false,
  symbols: ['XAUUSD'],
  allowedSessions: [],
  allowedUtcHours: { start: 0, end: 23 },
  minRvol: 0.7,
  minAtrM15: 0.5,
  maxAdrExhaustionPct: 92,
  maxSpreadPoints: 65,
  maxDataAgeMinutes: 15,
  cooldownMinutes: 30,
};

let cachedState: PersistedAlertState | null = null;

function loadAlertState(): PersistedAlertState {
  if (cachedState) return cachedState;
  if (fs.existsSync(STATE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STATE_PATH, 'utf-8')) as Partial<PersistedAlertState>;
      cachedState = {
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) },
        cooldowns: parsed.cooldowns && typeof parsed.cooldowns === 'object' ? parsed.cooldowns : {},
        history: Array.isArray(parsed.history) ? parsed.history.slice(0, 100) : [],
      };
      return cachedState;
    } catch (err) {
      logger.error(
        'alerts',
        'loadAlertState',
        `Failed to parse alerts-state.json, resetting defaults: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  cachedState = {
    settings: { ...DEFAULT_SETTINGS },
    cooldowns: {},
    history: [],
  };
  saveAlertState(cachedState);
  return cachedState;
}

function saveAlertState(state: PersistedAlertState): void {
  try {
    const dir = path.dirname(STATE_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
    cachedState = state;
  } catch (err) {
    logger.error(
      'alerts',
      'saveAlertState',
      `Failed to save alerts-state.json: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export function getAlertStateSummary() {
  const state = loadAlertState();
  return {
    settings: state.settings,
    cooldowns: state.cooldowns,
    history: state.history.slice(0, 50),
    telegramConfigured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
  };
}

export function updateAlertSettings(patch: Partial<AlertSettings>): AlertSettings {
  const state = loadAlertState();
  const next: AlertSettings = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : state.settings.enabled,
    symbols: Array.isArray(patch.symbols)
      ? patch.symbols.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
      : state.settings.symbols,
    allowedSessions: Array.isArray(patch.allowedSessions)
      ? patch.allowedSessions.map((s) => String(s).trim()).filter(Boolean)
      : state.settings.allowedSessions,
    allowedUtcHours:
      patch.allowedUtcHours &&
      typeof patch.allowedUtcHours.start === 'number' &&
      typeof patch.allowedUtcHours.end === 'number'
        ? {
            start: Math.max(0, Math.min(23, Math.floor(patch.allowedUtcHours.start))),
            end: Math.max(0, Math.min(23, Math.floor(patch.allowedUtcHours.end))),
          }
        : state.settings.allowedUtcHours,
    minRvol: typeof patch.minRvol === 'number' && Number.isFinite(patch.minRvol) ? Math.max(0, patch.minRvol) : state.settings.minRvol,
    minAtrM15: typeof patch.minAtrM15 === 'number' && Number.isFinite(patch.minAtrM15) ? Math.max(0, patch.minAtrM15) : state.settings.minAtrM15,
    maxAdrExhaustionPct:
      typeof patch.maxAdrExhaustionPct === 'number' && Number.isFinite(patch.maxAdrExhaustionPct)
        ? Math.max(10, Math.min(200, patch.maxAdrExhaustionPct))
        : state.settings.maxAdrExhaustionPct,
    maxSpreadPoints:
      typeof patch.maxSpreadPoints === 'number' && Number.isFinite(patch.maxSpreadPoints)
        ? Math.max(1, patch.maxSpreadPoints)
        : state.settings.maxSpreadPoints,
    maxDataAgeMinutes:
      typeof patch.maxDataAgeMinutes === 'number' && Number.isFinite(patch.maxDataAgeMinutes)
        ? Math.max(1, patch.maxDataAgeMinutes)
        : state.settings.maxDataAgeMinutes,
    cooldownMinutes:
      typeof patch.cooldownMinutes === 'number' && Number.isFinite(patch.cooldownMinutes)
        ? Math.max(1, patch.cooldownMinutes)
        : state.settings.cooldownMinutes,
  };
  saveAlertState({ ...state, settings: next });
  logger.info('alerts', 'update_settings', `Updated Telegram alert settings (enabled=${next.enabled}, symbols=${next.symbols.join(',')})`);
  return next;
}

export async function sendTelegramMessage(
  text: string,
  traceId?: string,
): Promise<{ ok: boolean; error?: string; attempts: number }> {
  const tid = traceId || createTraceId('tg');
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();

  if (!token || !chatId) {
    const errMsg = 'Telegram credentials (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID) are not configured on server.';
    logger.warn('telegram', 'send_message', errMsg, undefined, tid);
    return { ok: false, error: errMsg, attempts: 0 };
  }

  if (process.env.SIMULATE_OFFLINE === '1' || process.env.SIMULATE_OFFLINE === 'true') {
    const errMsg = 'Telegram send failed: network unreachable (offline simulation)';
    logger.error('telegram', 'send_message', errMsg, undefined, tid);
    return { ok: false, error: errMsg, attempts: 1 };
  }

  const apiBase = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
  const endpoint = `${apiBase}/bot${encodeURIComponent(token)}/sendMessage`;

  let lastError = 'Unknown Telegram error';
  for (let attempt = 1; attempt <= MAX_RETRIES + 1; attempt += 1) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
      });

      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (res.ok && body.ok) {
        logger.info('telegram', 'send_message', `Telegram message delivered (attempt ${attempt})`, undefined, tid);
        return { ok: true, attempts: attempt };
      }

      lastError = redactSecrets(`HTTP ${res.status}: ${body.description || 'Telegram API rejected message'}`);
      // Do not retry 4xx auth/bad-request errors
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        logger.error('telegram', 'send_message', `Telegram delivery rejected: ${lastError}`, { status: res.status }, tid);
        return { ok: false, error: lastError, attempts: attempt };
      }
    } catch (err) {
      lastError = redactSecrets(err instanceof Error ? err.message : String(err));
    }

    if (attempt <= MAX_RETRIES) {
      await new Promise((r) => setTimeout(r, 400 * attempt));
    }
  }

  logger.error('telegram', 'send_message', `Telegram delivery failed after retries: ${lastError}`, undefined, tid);
  return { ok: false, error: lastError, attempts: MAX_RETRIES + 1 };
}

function isWithinUtcHours(hour: number, range: { start: number; end: number }): boolean {
  if (range.start <= range.end) {
    return hour >= range.start && hour <= range.end;
  }
  return hour >= range.start || hour <= range.end;
}

export async function evaluateAndSendAlert(params: {
  symbol: string;
  signal: string;
  reason?: string;
  payload?: Mt5QuantPayload;
  treatAsHistoricalSnapshot?: boolean;
  bypassEnabledCheck?: boolean;
}): Promise<{
  sent: boolean;
  deduplicated: boolean;
  reason: string;
  dedupKey: string;
  dataAgeMinutes: number | null;
  alertText?: string;
}> {
  const traceId = createTraceId('alrt');
  const state = loadAlertState();
  const { settings } = state;
  const symbol = params.symbol.trim().toUpperCase();
  const signal = params.signal.trim().toUpperCase();
  const dedupKey = `${symbol}:${signal}`;

  const recordHistory = (sent: boolean, reason: string, dataAgeMinutes: number | null) => {
    const entry: AlertHistoryEntry = {
      id: `alrt-${Date.now().toString(36)}`,
      timestamp: new Date().toISOString(),
      symbol,
      signal,
      dedupKey,
      sent,
      reason,
      dataAgeMinutes,
    };
    const latest = loadAlertState();
    saveAlertState({
      ...latest,
      history: [entry, ...latest.history].slice(0, 100),
    });
  };

  if (!params.bypassEnabledCheck && !settings.enabled) {
    return { sent: false, deduplicated: false, reason: 'Alerts are disabled in settings', dedupKey, dataAgeMinutes: null };
  }

  if (settings.symbols.length > 0 && !settings.symbols.includes(symbol)) {
    return { sent: false, deduplicated: false, reason: `Symbol ${symbol} is not enabled for alerts`, dedupKey, dataAgeMinutes: null };
  }

  const store = getStore();
  const payload = params.payload ?? store.payload;
  const commodity = payload?.commodities?.[symbol];
  if (!commodity) {
    const r = `Symbol ${symbol} missing from MT5 payload`;
    recordHistory(false, r, null);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes: null };
  }

  // 1. Check MT5 data freshness & validity
  const payloadTs = Date.parse(payload.utc_timestamp);
  const dataAgeMinutes = Number.isFinite(payloadTs)
    ? Math.max(0, Math.round(((Date.now() - payloadTs) / 60000) * 10) / 10)
    : null;

  const isHistorical =
    typeof params.treatAsHistoricalSnapshot === 'boolean'
      ? params.treatAsHistoricalSnapshot
      : store.treatAsHistoricalSnapshot;

  const audit = auditDataQuality(payload, symbol, store.calendar, { treatAsHistoricalSnapshot: false });

  if (isHistorical || dataAgeMinutes === null || dataAgeMinutes > settings.maxDataAgeMinutes || audit.syncStatus === 'STALE') {
    const r = `Blocked: MT5 data is stale or historical (${dataAgeMinutes ?? 'unknown'}m old, max ${settings.maxDataAgeMinutes}m)`;
    logger.warn('alerts', 'evaluate', r, { symbol, signal, dataAgeMinutes }, traceId);
    recordHistory(false, r, dataAgeMinutes);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes };
  }

  // 2. Check user numeric "good time" conditions
  const nowUtcHour = new Date().getUTCHours();
  if (!isWithinUtcHours(nowUtcHour, settings.allowedUtcHours)) {
    const r = `Blocked: UTC hour ${nowUtcHour} outside allowed window (${settings.allowedUtcHours.start}-${settings.allowedUtcHours.end})`;
    recordHistory(false, r, dataAgeMinutes);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes };
  }

  const session = commodity.meta?.market_session || '';
  if (settings.allowedSessions.length > 0 && !settings.allowedSessions.includes(session)) {
    const r = `Blocked: session ${session} not in allowed sessions`;
    recordHistory(false, r, dataAgeMinutes);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes };
  }

  const rvol = Number(commodity.microstructure_volume?.rvol_m15 ?? 0);
  if (rvol < settings.minRvol) {
    const r = `Blocked: RVOL ${rvol}x below minimum ${settings.minRvol}x`;
    recordHistory(false, r, dataAgeMinutes);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes };
  }

  const atrM15 = Number(commodity.quant_regime?.atr_14?.M15 ?? 0);
  if (atrM15 < settings.minAtrM15) {
    const r = `Blocked: ATR(M15) ${atrM15} below minimum ${settings.minAtrM15}`;
    recordHistory(false, r, dataAgeMinutes);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes };
  }

  const adrPct = Number(commodity.quant_regime?.daily_range_exhaustion_pct ?? 0);
  if (adrPct > settings.maxAdrExhaustionPct) {
    const r = `Blocked: ADR exhaustion ${adrPct}% exceeds max ${settings.maxAdrExhaustionPct}%`;
    recordHistory(false, r, dataAgeMinutes);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes };
  }

  const spreadPts = Number(commodity.meta?.spread_points ?? 0);
  if (spreadPts > settings.maxSpreadPoints) {
    const r = `Blocked: Spread ${spreadPts}pt exceeds max ${settings.maxSpreadPoints}pt`;
    recordHistory(false, r, dataAgeMinutes);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes };
  }

  // 3. Check Risk Guardian veto
  const baseline = buildDeterministicBaselineRun(payload, symbol, 'NORMAL', store.calendar, store.history, 'en');
  const risk = evaluateRiskGuardian(
    commodity,
    audit,
    'NORMAL',
    baseline.contradictions,
    baseline.bullCase.evidenceStrength,
    baseline.bearCase.evidenceStrength,
  );

  if (risk.vetoTriggered || risk.recommendedCap === 'NO_TRADE') {
    const r = `Blocked by Risk Guardian: ${risk.blockers[0] || risk.statusHeadline}`;
    logger.warn('alerts', 'evaluate', r, { symbol, signal }, traceId);
    recordHistory(false, r, dataAgeMinutes);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes };
  }

  // 4. Persistent Deduplication check (survives restarts)
  const lastSentIso = state.cooldowns[dedupKey];
  if (lastSentIso) {
    const elapsedMin = (Date.now() - Date.parse(lastSentIso)) / 60000;
    if (Number.isFinite(elapsedMin) && elapsedMin < settings.cooldownMinutes) {
      const remaining = Math.ceil(settings.cooldownMinutes - elapsedMin);
      const r = `Deduplicated: cooldown active for ${dedupKey} (${remaining}m remaining)`;
      logger.info('alerts', 'deduplicate', r, { dedupKey, remaining }, traceId);
      recordHistory(false, r, dataAgeMinutes);
      return { sent: false, deduplicated: true, reason: r, dedupKey, dataAgeMinutes };
    }
  }

  // 5. Build alert text with mandatory disclaimer
  const nowIso = new Date().toISOString();
  const reasonText =
    params.reason?.trim() ||
    `Session: ${session.replace(/_/g, ' ')} | RVOL: ${rvol}x | ATR(M15): ${atrM15} | Spread: ${spreadPts}pt`;

  const alertText = [
    `🔔 تنبيه تحليل السوق · ${symbol}`,
    `الإشارة: ${signal}`,
    `الوقت (UTC): ${nowIso}`,
    `السبب: ${reasonText}`,
    `عمر بيانات MT5: ${dataAgeMinutes} دقيقة`,
    '',
    '⚠️ هذا تنبيه لبدء التحليل وليس توصية دخول',
  ].join('\n');

  const sendRes = await sendTelegramMessage(alertText, traceId);
  if (!sendRes.ok) {
    const r = `Telegram send failed: ${sendRes.error}`;
    recordHistory(false, r, dataAgeMinutes);
    return { sent: false, deduplicated: false, reason: r, dedupKey, dataAgeMinutes, alertText };
  }

  // Persist cooldown immediately so restarts preserve deduplication
  const latest = loadAlertState();
  latest.cooldowns[dedupKey] = nowIso;
  saveAlertState(latest);
  recordHistory(true, 'Alert delivered via Telegram', dataAgeMinutes);

  return {
    sent: true,
    deduplicated: false,
    reason: 'Alert delivered via Telegram',
    dedupKey,
    dataAgeMinutes,
    alertText,
  };
}
