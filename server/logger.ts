import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error';

export type LogService =
  | 'server'
  | 'mt5'
  | 'gemini'
  | 'telegram'
  | 'api1'
  | 'api2'
  | 'storage'
  | 'health'
  | 'alerts';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  service: LogService | string;
  operation: string;
  message: string;
  traceId: string;
  meta?: Record<string, unknown>;
}

export interface LogQuery {
  service?: string;
  level?: string;
  search?: string;
  limit?: number;
}

const LOG_DIR = path.resolve(process.cwd(), 'data', 'logs');
const LOG_FILE = path.join(LOG_DIR, 'system.jsonl');
const MAX_ROTATED_FILES = 3;

function getMaxLogBytes(): number {
  const configured = Number(process.env.LOG_MAX_BYTES);
  if (Number.isFinite(configured) && configured >= 64 * 1024) {
    return configured;
  }
  return 2 * 1024 * 1024; // 2 MB default
}

function getSecretValues(): string[] {
  const keys = [
    'GEMINI_API_KEY',
    'TELEGRAM_BOT_TOKEN',
    'API1_API_KEY',
    'API2_API_KEY',
  ];
  const values: string[] = [];
  for (const key of keys) {
    const val = process.env[key];
    if (val && val.trim().length >= 6 && val !== 'MY_GEMINI_API_KEY') {
      values.push(val.trim());
    }
  }
  return values;
}

const SECRET_PATTERNS: Array<{ regex: RegExp; replacement: string }> = [
  // Telegram bot tokens in URLs or plain text
  { regex: /bot\d{5,}:[A-Za-z0-9_-]{20,}/g, replacement: 'bot[REDACTED]' },
  { regex: /\b\d{7,12}:[A-Za-z0-9_-]{25,}\b/g, replacement: '[REDACTED]' },
  // Google / Gemini API keys
  { regex: /\bAIza[0-9A-Za-z_-]{20,}\b/g, replacement: '[REDACTED]' },
  // Bearer tokens
  { regex: /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, replacement: '$1[REDACTED]' },
  // Query parameters containing secrets
  {
    regex: /([?&](?:key|api_key|apikey|token|access_token|secret|auth)=)[^&\s"'<>]+/gi,
    replacement: '$1[REDACTED]',
  },
  // JSON / key=value secrets
  {
    regex: /((?:api[_-]?key|token|secret|password|authorization|bot[_-]?token)["']?\s*[:=]\s*["']?)[^\s,"'&}]+/gi,
    replacement: '$1[REDACTED]',
  },
];

export function redactSecrets(input: string): string {
  if (!input) return '';
  let output = String(input);

  for (const secret of getSecretValues()) {
    if (output.includes(secret)) {
      output = output.split(secret).join('[REDACTED]');
    }
  }

  for (const { regex, replacement } of SECRET_PATTERNS) {
    output = output.replace(regex, replacement);
  }

  return output;
}

function sanitizeValue(val: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (val === null || val === undefined) return val;
  if (typeof val === 'string') return redactSecrets(val);
  if (typeof val === 'number' || typeof val === 'boolean') return val;
  if (val instanceof Error) {
    return {
      name: val.name,
      message: redactSecrets(val.message),
    };
  }
  if (Array.isArray(val)) {
    return val.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (/key|token|secret|password|authorization/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return redactSecrets(String(val));
}

function ensureLogDir(): void {
  if (!fs.existsSync(LOG_DIR)) {
    fs.mkdirSync(LOG_DIR, { recursive: true });
  }
}

function rotateLogsIfNeeded(): void {
  try {
    if (!fs.existsSync(LOG_FILE)) return;
    const stats = fs.statSync(LOG_FILE);
    if (stats.size < getMaxLogBytes()) return;

    for (let i = MAX_ROTATED_FILES; i >= 1; i -= 1) {
      const src = i === 1 ? LOG_FILE : `${LOG_FILE}.${i - 1}`;
      const dst = `${LOG_FILE}.${i}`;
      if (fs.existsSync(src)) {
        if (i === MAX_ROTATED_FILES && fs.existsSync(dst)) {
          fs.unlinkSync(dst);
        }
        fs.renameSync(src, dst);
      }
    }
  } catch (err) {
    process.stderr.write(`[logger] rotation failed: ${redactSecrets(String(err))}\n`);
  }
}

export function createTraceId(prefix = 'trc'): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

export function logEvent(params: {
  level: LogLevel;
  service: LogService | string;
  operation: string;
  message: string;
  traceId?: string;
  meta?: Record<string, unknown>;
}): LogEntry {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level: params.level,
    service: params.service,
    operation: params.operation,
    message: redactSecrets(params.message),
    traceId: params.traceId || createTraceId(),
  };

  if (params.meta && Object.keys(params.meta).length > 0) {
    entry.meta = sanitizeValue(params.meta) as Record<string, unknown>;
  }

  try {
    ensureLogDir();
    rotateLogsIfNeeded();
    fs.appendFileSync(LOG_FILE, `${JSON.stringify(entry)}\n`, 'utf-8');
  } catch (err) {
    process.stderr.write(`[logger] write failed: ${redactSecrets(String(err))}\n`);
  }

  const line = `[${entry.timestamp}] [${entry.level.toUpperCase()}] [${entry.service}/${entry.operation}] (${entry.traceId}) ${entry.message}`;
  if (entry.level === 'error') {
    console.error(line);
  } else if (entry.level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }

  return entry;
}

export const logger = {
  info(service: LogService | string, operation: string, message: string, meta?: Record<string, unknown>, traceId?: string) {
    return logEvent({ level: 'info', service, operation, message, meta, traceId });
  },
  warn(service: LogService | string, operation: string, message: string, meta?: Record<string, unknown>, traceId?: string) {
    return logEvent({ level: 'warn', service, operation, message, meta, traceId });
  },
  error(service: LogService | string, operation: string, message: string, meta?: Record<string, unknown>, traceId?: string) {
    return logEvent({ level: 'error', service, operation, message, meta, traceId });
  },
};

export function queryLogs(query: LogQuery = {}): LogEntry[] {
  const limit = Math.min(500, Math.max(1, Number(query.limit) || 100));
  const serviceFilter = query.service?.trim().toLowerCase() || '';
  const levelFilter = query.level?.trim().toLowerCase() || '';
  const searchFilter = query.search?.trim().toLowerCase() || '';

  const files: string[] = [];
  for (let i = MAX_ROTATED_FILES; i >= 1; i -= 1) {
    const f = `${LOG_FILE}.${i}`;
    if (fs.existsSync(f)) files.push(f);
  }
  if (fs.existsSync(LOG_FILE)) files.push(LOG_FILE);

  const allEntries: LogEntry[] = [];
  for (const file of files) {
    try {
      const content = fs.readFileSync(file, 'utf-8');
      const lines = content.split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as LogEntry;
          if (!parsed || !parsed.timestamp || !parsed.level) continue;
          // Double-redact on read for defense in depth
          parsed.message = redactSecrets(parsed.message);
          allEntries.push(parsed);
        } catch {
          // Skip malformed line without crashing
        }
      }
    } catch (err) {
      process.stderr.write(`[logger] read failed for ${file}: ${redactSecrets(String(err))}\n`);
    }
  }

  // Newest first
  allEntries.reverse();

  const filtered = allEntries.filter((entry) => {
    if (serviceFilter && serviceFilter !== 'all' && entry.service.toLowerCase() !== serviceFilter) {
      return false;
    }
    if (levelFilter && levelFilter !== 'all' && entry.level.toLowerCase() !== levelFilter) {
      return false;
    }
    if (searchFilter) {
      const haystack = `${entry.service} ${entry.operation} ${entry.message} ${entry.traceId} ${
        entry.meta ? JSON.stringify(entry.meta) : ''
      }`.toLowerCase();
      if (!haystack.includes(searchFilter)) return false;
    }
    return true;
  });

  return filtered.slice(0, limit);
}

export function getLogFilePath(): string {
  return LOG_FILE;
}
