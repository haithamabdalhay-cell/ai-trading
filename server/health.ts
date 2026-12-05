import fs from 'node:fs';
import path from 'node:path';
import { createTraceId, logger, redactSecrets } from './logger.ts';
import { getStore } from './storage.ts';

export type HealthState = 'healthy' | 'degraded' | 'down' | 'unknown';

export type ServiceId = 'mt5' | 'gemini' | 'telegram' | 'api1' | 'api2' | 'storage';

export interface Mt5HealthDetails {
  connectionStatus: 'healthy' | 'down' | 'unknown';
  dataStatus: 'fresh' | 'stale' | 'historical' | 'unknown';
  dataAgeMinutes: number | null;
  ingestAgeMinutes: number | null;
  lastIngestedAt: string | null;
  payloadTimestamp: string | null;
  ingestSource: string | null;
  treatAsHistoricalSnapshot: boolean;
  symbolCount: number;
}

export interface ServiceHealthRecord {
  service: ServiceId;
  label: string;
  status: HealthState;
  lastCheckedAt: string;
  reason: string;
  latencyMs: number | null;
  details?: Mt5HealthDetails | Record<string, unknown>;
}

export interface SystemHealthSnapshot {
  overallStatus: HealthState;
  intervalMs: number;
  lastRunAt: string | null;
  services: Record<ServiceId, ServiceHealthRecord>;
}

const HEALTH_TIMEOUT_MS = 6000;
const MIN_INTERVAL_MS = 30000;
const MAX_INTERVAL_MS = 60000;

function getCheckIntervalMs(): number {
  const raw = Number(process.env.HEALTH_CHECK_INTERVAL_MS);
  if (Number.isFinite(raw) && raw > 0) {
    return Math.min(MAX_INTERVAL_MS, Math.max(MIN_INTERVAL_MS, raw));
  }
  return 45000;
}

function getMt5MaxAgeMinutes(): number {
  const raw = Number(process.env.MT5_MAX_AGE_MINUTES);
  return Number.isFinite(raw) && raw > 0 ? raw : 15;
}

function isNetworkOfflineSimulated(): boolean {
  return process.env.SIMULATE_OFFLINE === '1' || process.env.SIMULATE_OFFLINE === 'true';
}

function isServiceSimulatedDown(service: ServiceId): boolean {
  const list = (process.env.SIMULATE_DOWN_SERVICES || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(service);
}

let lastMt5IngestErrorAt: string | null = null;
let lastMt5IngestErrorMsg: string | null = null;

export function recordMt5IngestFailure(reason: string): void {
  lastMt5IngestErrorAt = new Date().toISOString();
  lastMt5IngestErrorMsg = redactSecrets(reason);
}

export function clearMt5IngestFailure(): void {
  lastMt5IngestErrorAt = null;
  lastMt5IngestErrorMsg = null;
}

async function safeFetch(url: string, init?: RequestInit): Promise<Response> {
  if (isNetworkOfflineSimulated()) {
    throw new Error('Network unreachable (offline simulation active)');
  }
  return fetch(url, {
    ...init,
    signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
  });
}

export async function checkMt5Health(traceId?: string): Promise<ServiceHealthRecord> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  try {
    if (isServiceSimulatedDown('mt5')) {
      return {
        service: 'mt5',
        label: 'MT5 Feed',
        status: 'down',
        lastCheckedAt: checkedAt,
        reason: 'MT5 feed stopped (simulated outage)',
        latencyMs: Date.now() - started,
        details: {
          connectionStatus: 'down',
          dataStatus: 'unknown',
          dataAgeMinutes: null,
          ingestAgeMinutes: null,
          lastIngestedAt: null,
          payloadTimestamp: null,
          ingestSource: null,
          treatAsHistoricalSnapshot: false,
          symbolCount: 0,
        },
      };
    }

    const store = getStore();
    const payload = store.payload;
    const symbols = payload?.commodities ? Object.keys(payload.commodities) : [];
    if (!payload || symbols.length === 0) {
      return {
        service: 'mt5',
        label: 'MT5 Feed',
        status: 'down',
        lastCheckedAt: checkedAt,
        reason: 'No valid MT5 payload loaded in store',
        latencyMs: Date.now() - started,
        details: {
          connectionStatus: 'down',
          dataStatus: 'unknown',
          dataAgeMinutes: null,
          ingestAgeMinutes: null,
          lastIngestedAt: store.lastIngestedAt || null,
          payloadTimestamp: null,
          ingestSource: store.ingestSource || null,
          treatAsHistoricalSnapshot: Boolean(store.treatAsHistoricalSnapshot),
          symbolCount: 0,
        },
      };
    }

    const maxAgeMin = getMt5MaxAgeMinutes();
    const payloadTs = Date.parse(payload.utc_timestamp);
    const ingestTs = Date.parse(store.lastIngestedAt);
    const now = Date.now();

    const dataAgeMinutes = Number.isFinite(payloadTs)
      ? Math.max(0, Math.round(((now - payloadTs) / 60000) * 10) / 10)
      : null;
    const ingestAgeMinutes = Number.isFinite(ingestTs)
      ? Math.max(0, Math.round(((now - ingestTs) / 60000) * 10) / 10)
      : null;

    // Separate connection freshness (recent push received) from market data timestamp age
    const recentIngestError =
      lastMt5IngestErrorAt &&
      (!Number.isFinite(ingestTs) || Date.parse(lastMt5IngestErrorAt) > ingestTs);

    const connectionHealthy =
      !recentIngestError && (ingestAgeMinutes === null ? false : ingestAgeMinutes <= Math.max(5, maxAgeMin));
    const dataFresh = dataAgeMinutes !== null && dataAgeMinutes <= maxAgeMin;

    let status: HealthState = 'healthy';
    let reason = `Connection healthy, data fresh (${dataAgeMinutes ?? 0}m old)`;
    let dataStatus: Mt5HealthDetails['dataStatus'] = 'fresh';
    let connectionStatus: Mt5HealthDetails['connectionStatus'] = connectionHealthy ? 'healthy' : 'down';

    if (recentIngestError) {
      status = 'degraded';
      connectionStatus = 'healthy';
      dataStatus = dataFresh ? 'fresh' : 'stale';
      reason = `Last MT5 push rejected: ${lastMt5IngestErrorMsg}`;
    } else if (store.treatAsHistoricalSnapshot) {
      connectionStatus = 'healthy';
      dataStatus = dataFresh ? 'fresh' : 'historical';
      if (dataFresh) {
        status = 'healthy';
        reason = `Snapshot loaded and fresh (${dataAgeMinutes}m old)`;
      } else {
        status = 'degraded';
        reason = `Connection healthy, stale data (${dataAgeMinutes ?? 'N/A'}m old · snapshot mode)`;
      }
    } else if (!connectionHealthy) {
      status = 'down';
      connectionStatus = 'down';
      dataStatus = dataFresh ? 'fresh' : 'stale';
      reason = `No MT5 push received for ${ingestAgeMinutes ?? 'unknown'}m (threshold ${maxAgeMin}m)`;
    } else if (!dataFresh) {
      status = 'degraded';
      connectionStatus = 'healthy';
      dataStatus = 'stale';
      reason = `Connection healthy, stale data (${dataAgeMinutes ?? 'unknown'}m old, max ${maxAgeMin}m)`;
    }

    return {
      service: 'mt5',
      label: 'MT5 Feed',
      status,
      lastCheckedAt: checkedAt,
      reason,
      latencyMs: Date.now() - started,
      details: {
        connectionStatus,
        dataStatus,
        dataAgeMinutes,
        ingestAgeMinutes,
        lastIngestedAt: store.lastIngestedAt || null,
        payloadTimestamp: payload.utc_timestamp || null,
        ingestSource: store.ingestSource || null,
        treatAsHistoricalSnapshot: Boolean(store.treatAsHistoricalSnapshot),
        symbolCount: symbols.length,
      },
    };
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err));
    logger.error('health', 'checkMt5Health', `MT5 health check failed: ${msg}`, undefined, traceId);
    return {
      service: 'mt5',
      label: 'MT5 Feed',
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: msg,
      latencyMs: Date.now() - started,
    };
  }
}

export async function checkGeminiHealth(traceId?: string): Promise<ServiceHealthRecord> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();

  if (isServiceSimulatedDown('gemini')) {
    return {
      service: 'gemini',
      label: 'Gemini AI',
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: 'Gemini service unreachable (simulated outage)',
      latencyMs: Date.now() - started,
    };
  }

  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      service: 'gemini',
      label: 'Gemini AI',
      status: 'unknown',
      lastCheckedAt: checkedAt,
      reason: 'GEMINI_API_KEY is not configured',
      latencyMs: Date.now() - started,
    };
  }

  try {
    const baseUrl = process.env.GEMINI_HEALTH_URL || 'https://generativelanguage.googleapis.com/v1beta/models';
    const sep = baseUrl.includes('?') ? '&' : '?';
    const res = await safeFetch(`${baseUrl}${sep}key=${encodeURIComponent(apiKey)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const latencyMs = Date.now() - started;

    if (res.ok) {
      return {
        service: 'gemini',
        label: 'Gemini AI',
        status: 'healthy',
        lastCheckedAt: checkedAt,
        reason: `Gemini API reachable (HTTP ${res.status})`,
        latencyMs,
      };
    }
    if (res.status === 429 || res.status === 503) {
      return {
        service: 'gemini',
        label: 'Gemini AI',
        status: 'degraded',
        lastCheckedAt: checkedAt,
        reason: `Gemini API rate-limited or busy (HTTP ${res.status})`,
        latencyMs,
      };
    }
    return {
      service: 'gemini',
      label: 'Gemini AI',
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: `Gemini API rejected request (HTTP ${res.status})`,
      latencyMs,
    };
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err));
    logger.warn('health', 'checkGeminiHealth', `Gemini health check unreachable: ${msg}`, undefined, traceId);
    return {
      service: 'gemini',
      label: 'Gemini AI',
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: `Network/API error: ${msg}`,
      latencyMs: Date.now() - started,
    };
  }
}

export async function checkTelegramHealth(traceId?: string): Promise<ServiceHealthRecord> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();

  if (isServiceSimulatedDown('telegram')) {
    return {
      service: 'telegram',
      label: 'Telegram Bot',
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: 'Telegram Bot API unreachable (simulated outage)',
      latencyMs: Date.now() - started,
    };
  }

  if (!token) {
    return {
      service: 'telegram',
      label: 'Telegram Bot',
      status: 'unknown',
      lastCheckedAt: checkedAt,
      reason: 'TELEGRAM_BOT_TOKEN is not configured',
      latencyMs: Date.now() - started,
    };
  }

  try {
    const apiBase = (process.env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
    const res = await safeFetch(`${apiBase}/bot${encodeURIComponent(token)}/getMe`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      return {
        service: 'telegram',
        label: 'Telegram Bot',
        status: 'down',
        lastCheckedAt: checkedAt,
        reason: `Telegram getMe failed (HTTP ${res.status})`,
        latencyMs,
      };
    }

    const body = (await res.json().catch(() => ({}))) as { ok?: boolean; result?: { username?: string } };
    if (!body.ok) {
      return {
        service: 'telegram',
        label: 'Telegram Bot',
        status: 'down',
        lastCheckedAt: checkedAt,
        reason: 'Telegram Bot API returned ok=false',
        latencyMs,
      };
    }

    if (!chatId) {
      return {
        service: 'telegram',
        label: 'Telegram Bot',
        status: 'degraded',
        lastCheckedAt: checkedAt,
        reason: `Bot connected (@${body.result?.username || 'bot'}), but TELEGRAM_CHAT_ID is missing`,
        latencyMs,
      };
    }

    return {
      service: 'telegram',
      label: 'Telegram Bot',
      status: 'healthy',
      lastCheckedAt: checkedAt,
      reason: `Bot @${body.result?.username || 'bot'} reachable and chat configured`,
      latencyMs,
    };
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err));
    logger.warn('health', 'checkTelegramHealth', `Telegram health check failed: ${msg}`, undefined, traceId);
    return {
      service: 'telegram',
      label: 'Telegram Bot',
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: `Network/API error: ${msg}`,
      latencyMs: Date.now() - started,
    };
  }
}

async function checkExternalApi(
  service: 'api1' | 'api2',
  prefix: 'API1' | 'API2',
  traceId?: string,
): Promise<ServiceHealthRecord> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();
  const label = (process.env[`${prefix}_NAME`] || prefix).trim();

  if (isServiceSimulatedDown(service)) {
    return {
      service,
      label,
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: `${label} unreachable (simulated outage)`,
      latencyMs: Date.now() - started,
    };
  }

  const rawUrl = (process.env[`${prefix}_HEALTH_URL`] || process.env[`${prefix}_URL`] || '').trim();
  const authType = (process.env[`${prefix}_AUTH_TYPE`] || 'none').trim().toLowerCase();
  const authHeader = (process.env[`${prefix}_AUTH_HEADER`] || 'Authorization').trim();
  const apiKey = (process.env[`${prefix}_API_KEY`] || '').trim();

  if (!rawUrl) {
    return {
      service,
      label,
      status: 'unknown',
      lastCheckedAt: checkedAt,
      reason: `${prefix}_URL / ${prefix}_HEALTH_URL is not configured`,
      latencyMs: Date.now() - started,
    };
  }

  try {
    const parsed = new URL(rawUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return {
        service,
        label,
        status: 'down',
        lastCheckedAt: checkedAt,
        reason: `Unsupported URL protocol: ${parsed.protocol}`,
        latencyMs: Date.now() - started,
      };
    }

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) {
      if (authType === 'bearer') {
        headers[authHeader] = `Bearer ${apiKey}`;
      } else if (authType === 'header') {
        headers[authHeader] = apiKey;
      } else if (authType === 'query') {
        parsed.searchParams.set('api_key', apiKey);
      }
    }

    const res = await safeFetch(parsed.toString(), { method: 'GET', headers });
    const latencyMs = Date.now() - started;

    if (res.ok) {
      return {
        service,
        label,
        status: 'healthy',
        lastCheckedAt: checkedAt,
        reason: `${label} responded HTTP ${res.status}`,
        latencyMs,
      };
    }
    if (res.status === 429 || res.status >= 500) {
      return {
        service,
        label,
        status: 'degraded',
        lastCheckedAt: checkedAt,
        reason: `${label} temporary error (HTTP ${res.status})`,
        latencyMs,
      };
    }
    return {
      service,
      label,
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: `${label} returned HTTP ${res.status}`,
      latencyMs,
    };
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err));
    logger.warn('health', `check_${service}`, `${label} health check failed: ${msg}`, undefined, traceId);
    return {
      service,
      label,
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: `Network/API error: ${msg}`,
      latencyMs: Date.now() - started,
    };
  }
}

export async function checkApi1Health(traceId?: string): Promise<ServiceHealthRecord> {
  return checkExternalApi('api1', 'API1', traceId);
}

export async function checkApi2Health(traceId?: string): Promise<ServiceHealthRecord> {
  return checkExternalApi('api2', 'API2', traceId);
}

export async function checkStorageHealth(traceId?: string): Promise<ServiceHealthRecord> {
  const started = Date.now();
  const checkedAt = new Date().toISOString();

  if (isServiceSimulatedDown('storage')) {
    return {
      service: 'storage',
      label: 'Local Storage',
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: 'Storage unavailable (simulated outage)',
      latencyMs: Date.now() - started,
    };
  }

  try {
    const dataDir = path.resolve(process.cwd(), 'data');
    const storePath = path.join(dataDir, 'store.json');
    const probePath = path.join(dataDir, '.health-probe');

    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    fs.writeFileSync(probePath, checkedAt, 'utf-8');
    const readBack = fs.readFileSync(probePath, 'utf-8');
    fs.unlinkSync(probePath);

    if (readBack !== checkedAt) {
      return {
        service: 'storage',
        label: 'Local Storage',
        status: 'degraded',
        lastCheckedAt: checkedAt,
        reason: 'Storage write/read verification mismatch',
        latencyMs: Date.now() - started,
      };
    }

    let storeSizeKb = 0;
    if (fs.existsSync(storePath)) {
      const raw = fs.readFileSync(storePath, 'utf-8');
      JSON.parse(raw);
      storeSizeKb = Math.round((Buffer.byteLength(raw, 'utf-8') / 1024) * 10) / 10;
    }

    return {
      service: 'storage',
      label: 'Local Storage',
      status: 'healthy',
      lastCheckedAt: checkedAt,
      reason: `store.json valid (${storeSizeKb} KB) & logs directory writable`,
      latencyMs: Date.now() - started,
      details: { storeSizeKb },
    };
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err));
    logger.error('health', 'checkStorageHealth', `Storage health check failed: ${msg}`, undefined, traceId);
    return {
      service: 'storage',
      label: 'Local Storage',
      status: 'down',
      lastCheckedAt: checkedAt,
      reason: `Storage error: ${msg}`,
      latencyMs: Date.now() - started,
    };
  }
}

const CHECKERS: Record<ServiceId, (traceId?: string) => Promise<ServiceHealthRecord>> = {
  mt5: checkMt5Health,
  gemini: checkGeminiHealth,
  telegram: checkTelegramHealth,
  api1: checkApi1Health,
  api2: checkApi2Health,
  storage: checkStorageHealth,
};

function createInitialRecord(service: ServiceId, label: string): ServiceHealthRecord {
  return {
    service,
    label,
    status: 'unknown',
    lastCheckedAt: new Date(0).toISOString(),
    reason: 'Not checked yet',
    latencyMs: null,
  };
}

let cachedServices: Record<ServiceId, ServiceHealthRecord> = {
  mt5: createInitialRecord('mt5', 'MT5 Feed'),
  gemini: createInitialRecord('gemini', 'Gemini AI'),
  telegram: createInitialRecord('telegram', 'Telegram Bot'),
  api1: createInitialRecord('api1', (process.env.API1_NAME || 'API1').trim()),
  api2: createInitialRecord('api2', (process.env.API2_NAME || 'API2').trim()),
  storage: createInitialRecord('storage', 'Local Storage'),
};
let lastRunAt: string | null = null;
let schedulerHandle: NodeJS.Timeout | null = null;

function computeOverallStatus(services: Record<ServiceId, ServiceHealthRecord>): HealthState {
  const values = Object.values(services);
  if (values.some((s) => s.status === 'down')) return 'down';
  if (values.some((s) => s.status === 'degraded')) return 'degraded';
  if (values.every((s) => s.status === 'unknown')) return 'unknown';
  return 'healthy';
}

export async function runAllHealthChecks(reason = 'scheduled'): Promise<SystemHealthSnapshot> {
  const traceId = createTraceId('hlth');
  const ids: ServiceId[] = ['mt5', 'gemini', 'telegram', 'api1', 'api2', 'storage'];
  const results = await Promise.all(ids.map((id) => CHECKERS[id](traceId)));

  for (const rec of results) {
    const prev = cachedServices[rec.service];
    cachedServices[rec.service] = rec;
    if (prev && prev.status !== rec.status && prev.lastCheckedAt !== new Date(0).toISOString()) {
      const lvl = rec.status === 'down' ? 'error' : rec.status === 'degraded' ? 'warn' : 'info';
      logger[lvl](
        rec.service,
        'health_transition',
        `Health changed from ${prev.status} to ${rec.status}: ${rec.reason}`,
        { from: prev.status, to: rec.status, trigger: reason },
        traceId,
      );
    }
  }

  lastRunAt = new Date().toISOString();
  return getHealthSnapshot();
}

export async function runSingleHealthCheck(service: ServiceId): Promise<ServiceHealthRecord> {
  const traceId = createTraceId('hlth');
  const checker = CHECKERS[service];
  const rec = await checker(traceId);
  cachedServices[service] = rec;
  lastRunAt = new Date().toISOString();
  logger.info(
    service,
    'manual_health_check',
    `Manual read-only check completed: ${rec.status} (${rec.reason})`,
    { latencyMs: rec.latencyMs },
    traceId,
  );
  return rec;
}

export function getHealthSnapshot(): SystemHealthSnapshot {
  return {
    overallStatus: computeOverallStatus(cachedServices),
    intervalMs: getCheckIntervalMs(),
    lastRunAt,
    services: { ...cachedServices },
  };
}

export function startHealthScheduler(): void {
  if (schedulerHandle) return;
  const intervalMs = getCheckIntervalMs();
  void runAllHealthChecks('startup');
  schedulerHandle = setInterval(() => {
    void runAllHealthChecks('interval');
  }, intervalMs);
  if (typeof schedulerHandle.unref === 'function') {
    schedulerHandle.unref();
  }
  logger.info('health', 'scheduler_start', `Health scheduler started with interval ${intervalMs}ms`);
}

export function isValidServiceId(value: string): value is ServiceId {
  return value in CHECKERS;
}
