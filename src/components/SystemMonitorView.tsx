import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { LanguageCode } from '../engine/types';
import { t } from '../i18n';
import { GeminiKeysPanel } from './GeminiKeysPanel';
import { TelegramAlertsPanel } from './TelegramAlertsPanel';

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

export interface LogEntry {
  timestamp: string;
  level: 'info' | 'warn' | 'error';
  service: string;
  operation: string;
  message: string;
  traceId: string;
  meta?: Record<string, unknown>;
}

interface SystemMonitorViewProps {
  language: LanguageCode;
}

const SERVICE_ORDER: ServiceId[] = ['mt5', 'gemini', 'telegram', 'api1', 'api2', 'storage'];

function statusBadgeMeta(status: HealthState, isAr: boolean) {
  switch (status) {
    case 'healthy':
      return {
        label: isAr ? 'سليم' : 'Healthy',
        badgeClass: 'border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]',
        icon: <CheckCircle2 className="h-4 w-4 text-[#10B981]" />,
      };
    case 'degraded':
      return {
        label: isAr ? 'متدهور' : 'Degraded',
        badgeClass: 'border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]',
        icon: <AlertTriangle className="h-4 w-4 text-[#F59E0B]" />,
      };
    case 'down':
      return {
        label: isAr ? 'متوقف' : 'Down',
        badgeClass: 'border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]',
        icon: <XCircle className="h-4 w-4 text-[#EF4444]" />,
      };
    default:
      return {
        label: isAr ? 'غير معروف' : 'Unknown',
        badgeClass: 'border-white/[0.12] bg-white/[0.04] text-[#94A3B8]',
        icon: <HelpCircle className="h-4 w-4 text-[#94A3B8]" />,
      };
  }
}

function levelBadgeClass(level: LogEntry['level']): string {
  switch (level) {
    case 'error':
      return 'bg-[#EF4444]/15 text-[#EF4444] border-[#EF4444]/35';
    case 'warn':
      return 'bg-[#F59E0B]/15 text-[#F59E0B] border-[#F59E0B]/35';
    default:
      return 'bg-[#10B981]/10 text-[#10B981] border-[#10B981]/25';
  }
}

function formatTime(iso: string | null | undefined): string {
  if (!iso || iso.startsWith('1970-01-01')) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export const SystemMonitorView: React.FC<SystemMonitorViewProps> = ({ language }) => {
  const copy = t(language);
  const isAr = language === 'ar';

  const [health, setHealth] = useState<SystemHealthSnapshot | null>(null);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loadingHealth, setLoadingHealth] = useState<boolean>(true);
  const [loadingLogs, setLoadingLogs] = useState<boolean>(true);
  const [checkingService, setCheckingService] = useState<ServiceId | null>(null);
  const [refreshingAll, setRefreshingAll] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [serviceFilter, setServiceFilter] = useState<string>('all');
  const [levelFilter, setLevelFilter] = useState<string>('all');
  const [searchText, setSearchText] = useState<string>('');

  const fetchHealth = useCallback(async (forceRefresh = false) => {
    try {
      const url = forceRefresh ? '/api/health?refresh=1' : '/api/health';
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as SystemHealthSnapshot;
      setHealth(data);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load health status');
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  const fetchLogs = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (serviceFilter !== 'all') params.set('service', serviceFilter);
      if (levelFilter !== 'all') params.set('level', levelFilter);
      if (searchText.trim()) params.set('search', searchText.trim());
      params.set('limit', '150');
      const res = await fetch(`/api/logs?${params.toString()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { logs: LogEntry[] };
      setLogs(data.logs ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load logs');
    } finally {
      setLoadingLogs(false);
    }
  }, [serviceFilter, levelFilter, searchText]);

  useEffect(() => {
    void fetchHealth(false);
    const interval = window.setInterval(() => {
      void fetchHealth(false);
    }, 30000);
    return () => window.clearInterval(interval);
  }, [fetchHealth]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchLogs();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [fetchLogs]);

  const handleRecheckService = async (service: ServiceId) => {
    setCheckingService(service);
    try {
      const res = await fetch(`/api/health/check/${encodeURIComponent(service)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { snapshot: SystemHealthSnapshot };
      setHealth(data.snapshot);
      await fetchLogs();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Service re-check failed');
    } finally {
      setCheckingService(null);
    }
  };

  const handleRefreshAll = async () => {
    setRefreshingAll(true);
    try {
      await fetchHealth(true);
      await fetchLogs();
    } finally {
      setRefreshingAll(false);
    }
  };

  const mt5Details = health?.services?.mt5?.details as Mt5HealthDetails | undefined;

  const mt5CombinedSummary = (() => {
    if (!mt5Details) return isAr ? 'غير معروف' : 'Unknown';
    if (mt5Details.connectionStatus === 'down') {
      return isAr ? 'الاتصال متوقف' : 'Connection down';
    }
    if (mt5Details.connectionStatus === 'healthy' && (mt5Details.dataStatus === 'stale' || mt5Details.dataStatus === 'historical')) {
      return isAr ? 'اتصال سليم، بيانات قديمة' : 'Connection healthy, stale data';
    }
    if (mt5Details.connectionStatus === 'healthy' && mt5Details.dataStatus === 'fresh') {
      return isAr ? 'اتصال سليم، بيانات حديثة' : 'Connection healthy, fresh data';
    }
    return isAr ? 'غير معروف' : 'Unknown';
  })();

  const overallBadge = statusBadgeMeta(health?.overallStatus ?? 'unknown', isAr);

  return (
    <div className="space-y-6">
      {/* Header Strip */}
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-white/[0.07] bg-[#11161E] p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-white/[0.08] bg-[#0B0F14]">
            <Activity className="h-5 w-5 text-[#D4A843]" />
          </div>
          <div>
            <h1 className="text-[16px] font-semibold text-[#E6EDF3]">{copy.navMonitor}</h1>
            <p className="text-[13px] text-[#94A3B8]">
              {isAr
                ? `فحص دوري للقراءة فقط كل ${Math.round((health?.intervalMs ?? 45000) / 1000)} ثانية · بدون أي تنفيذ صفقات`
                : `Read-only health checks every ${Math.round((health?.intervalMs ?? 45000) / 1000)}s · Zero trade execution`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[13px] font-medium ${overallBadge.badgeClass}`}
          >
            {overallBadge.icon}
            <span>
              {isAr ? 'الحالة العامة: ' : 'Overall: '}
              {overallBadge.label}
            </span>
          </span>

          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={refreshingAll}
            className="inline-flex items-center gap-2 rounded-md border border-white/[0.12] bg-[#171E29] px-3.5 py-1.5 text-[13px] font-medium text-[#E6EDF3] transition-colors hover:border-white/[0.25] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshingAll ? 'animate-spin' : ''}`} />
            <span>{isAr ? 'فحص الكل' : 'Check All'}</span>
          </button>
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-3 text-[13px] text-[#EF4444]">
          {errorMsg}
        </div>
      )}

      {/* MT5 Connection vs Data Age Dedicated Separation Banner */}
      <section className="rounded-lg border border-white/[0.07] bg-[#11161E] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[#D4A843]" />
            <h2 className="text-[14px] font-semibold text-[#E6EDF3]">
              {isAr ? 'حالة اتصال MT5 مقابل عمر البيانات' : 'MT5 Connection vs. Data Freshness'}
            </h2>
          </div>
          <span
            data-testid="mt5-separation-status"
            className={`rounded-md border px-2.5 py-1 text-[12px] font-medium ${
              mt5Details?.connectionStatus === 'down'
                ? 'border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]'
                : mt5Details?.dataStatus === 'stale' || mt5Details?.dataStatus === 'historical'
                  ? 'border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B]'
                  : 'border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]'
            }`}
          >
            {mt5CombinedSummary}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3.5">
            <div className="text-[12px] text-[#94A3B8]">
              {isAr ? 'حالة الاتصال' : 'Connection Status'}
            </div>
            <div className="mt-1 font-mono text-[14px] font-semibold text-[#E6EDF3]">
              {mt5Details?.connectionStatus === 'healthy'
                ? isAr
                  ? 'سليم'
                  : 'Healthy'
                : mt5Details?.connectionStatus === 'down'
                  ? isAr
                    ? 'متوقف'
                    : 'Down'
                  : isAr
                    ? 'غير معروف'
                    : 'Unknown'}
            </div>
            <div className="mt-1 text-[12px] text-[#64748B]">
              {isAr ? 'آخر استلام:' : 'Last ingest:'} {formatTime(mt5Details?.lastIngestedAt)}
            </div>
          </div>

          <div className="rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3.5">
            <div className="text-[12px] text-[#94A3B8]">
              {isAr ? 'عمر بيانات السوق' : 'Market Data Age'}
            </div>
            <div className="mt-1 font-mono text-[14px] font-semibold text-[#E6EDF3]" dir="ltr">
              {mt5Details?.dataAgeMinutes !== null && mt5Details?.dataAgeMinutes !== undefined
                ? `${mt5Details.dataAgeMinutes} min`
                : '—'}
            </div>
            <div className="mt-1 text-[12px] text-[#64748B]">
              {mt5Details?.dataStatus === 'fresh'
                ? isAr
                  ? 'بيانات حديثة'
                  : 'Fresh data'
                : mt5Details?.dataStatus === 'stale' || mt5Details?.dataStatus === 'historical'
                  ? isAr
                    ? 'بيانات قديمة'
                    : 'Stale data'
                  : isAr
                    ? 'غير معروف'
                    : 'Unknown'}
            </div>
          </div>

          <div className="rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3.5">
            <div className="text-[12px] text-[#94A3B8]">{isAr ? 'المصدر والوضع' : 'Source & Mode'}</div>
            <div className="mt-1 truncate text-[13px] font-medium text-[#E6EDF3]" title={mt5Details?.ingestSource ?? ''}>
              {mt5Details?.ingestSource || '—'}
            </div>
            <div className="mt-1 text-[12px] text-[#64748B]">
              {mt5Details?.treatAsHistoricalSnapshot
                ? isAr
                  ? 'وضع اللقطة التاريخية'
                  : 'Historical Snapshot Mode'
                : isAr
                  ? 'وضع البث المباشر الصارم'
                  : 'Live Strict Mode'}
            </div>
          </div>
        </div>
      </section>

      {/* 6 Service Health Cards */}
      <section aria-label={isAr ? 'بطاقات حالة الخدمات' : 'Service health cards'}>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {SERVICE_ORDER.map((id) => {
            const rec = health?.services?.[id];
            const badge = statusBadgeMeta(rec?.status ?? 'unknown', isAr);
            const isChecking = checkingService === id;
            return (
              <div
                key={id}
                data-testid={`health-card-${id}`}
                className="flex flex-col justify-between rounded-lg border border-white/[0.07] bg-[#11161E] p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-[14px] font-semibold text-[#E6EDF3]">
                        {rec?.label || id.toUpperCase()}
                      </h3>
                      <div className="mt-0.5 font-mono text-[11px] uppercase text-[#64748B]">{id}</div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium ${badge.badgeClass}`}
                    >
                      {badge.icon}
                      <span>{badge.label}</span>
                    </span>
                  </div>

                  <p className="mt-3 text-[13px] leading-relaxed text-[#CBD5E1]">
                    {loadingHealth ? (isAr ? 'جاري التحميل...' : 'Loading...') : rec?.reason || '—'}
                  </p>
                </div>

                <div className="mt-4 flex items-center justify-between gap-2 border-t border-white/[0.06] pt-3 text-[12px] text-[#64748B]">
                  <div className="flex items-center gap-1.5 font-mono" dir="ltr">
                    <Clock className="h-3.5 w-3.5" />
                    <span>{formatTime(rec?.lastCheckedAt)}</span>
                    {typeof rec?.latencyMs === 'number' && <span>· {rec.latencyMs}ms</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRecheckService(id)}
                    disabled={isChecking}
                    className="inline-flex items-center gap-1.5 rounded border border-white/[0.10] bg-[#0B0F14] px-2.5 py-1 text-[12px] font-medium text-[#CBD5E1] transition-colors hover:border-white/[0.25] hover:text-[#E6EDF3] disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${isChecking ? 'animate-spin' : ''}`} />
                    <span>{isAr ? 'إعادة الفحص' : 'Re-check'}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Gemini Primary & Backup API Keys Configuration (Moved from Pop-up) */}
      <GeminiKeysPanel
        language={language}
        serverGeminiHealthy={health?.services?.gemini?.status === 'healthy'}
        serverGeminiReason={health?.services?.gemini?.reason}
      />

      {/* Telegram Alerts Configuration Panel (Phase 4) */}
      <TelegramAlertsPanel language={language} />

      {/* Unified Logs Table with Service / Level / Text Search Filters */}
      <section className="rounded-lg border border-white/[0.07] bg-[#11161E] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#10B981]" />
            <h2 className="text-[15px] font-semibold text-[#E6EDF3]">
              {isAr ? 'السجل الموحد (مع إخفاء تلقائي للأسرار)' : 'Unified System Logs (Auto-Redacted)'}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label={isAr ? 'تصفية حسب الخدمة' : 'Filter by service'}
              value={serviceFilter}
              onChange={(e) => setServiceFilter(e.target.value)}
              className="rounded-md border border-white/[0.10] bg-[#0B0F14] px-3 py-1.5 text-[13px] text-[#E6EDF3] focus:border-[#D4A843] focus:outline-none"
            >
              <option value="all">{isAr ? 'كل الخدمات' : 'All Services'}</option>
              <option value="server">server</option>
              <option value="mt5">mt5</option>
              <option value="gemini">gemini</option>
              <option value="telegram">telegram</option>
              <option value="api1">api1</option>
              <option value="api2">api2</option>
              <option value="storage">storage</option>
              <option value="health">health</option>
              <option value="alerts">alerts</option>
            </select>

            <select
              aria-label={isAr ? 'تصفية حسب الخطورة' : 'Filter by level'}
              value={levelFilter}
              onChange={(e) => setLevelFilter(e.target.value)}
              className="rounded-md border border-white/[0.10] bg-[#0B0F14] px-3 py-1.5 text-[13px] text-[#E6EDF3] focus:border-[#D4A843] focus:outline-none"
            >
              <option value="all">{isAr ? 'كل المستويات' : 'All Levels'}</option>
              <option value="info">INFO</option>
              <option value="warn">WARN</option>
              <option value="error">ERROR</option>
            </select>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 start-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder={isAr ? 'بحث نصي بالسجل...' : 'Search logs...'}
                className="w-52 rounded-md border border-white/[0.10] bg-[#0B0F14] py-1.5 ps-8 pe-3 text-[13px] text-[#E6EDF3] placeholder:text-[#64748B] focus:border-[#D4A843] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => void fetchLogs()}
              className="rounded-md border border-white/[0.10] bg-[#0B0F14] px-3 py-1.5 text-[13px] text-[#CBD5E1] hover:border-white/[0.25] hover:text-[#E6EDF3]"
            >
              {isAr ? 'تحديث' : 'Refresh'}
            </button>
          </div>
        </div>

        <div className="max-h-[420px] overflow-auto rounded-md border border-white/[0.06] bg-[#0B0F14]">
          <table className="w-full border-collapse text-start text-[12.5px]">
            <thead className="sticky top-0 bg-[#11161E] text-[#94A3B8]">
              <tr className="border-b border-white/[0.07]">
                <th className="px-3 py-2.5 text-start font-medium">{isAr ? 'الوقت' : 'Time'}</th>
                <th className="px-3 py-2.5 text-start font-medium">{isAr ? 'الخطورة' : 'Level'}</th>
                <th className="px-3 py-2.5 text-start font-medium">{isAr ? 'الخدمة' : 'Service'}</th>
                <th className="px-3 py-2.5 text-start font-medium">{isAr ? 'العملية' : 'Operation'}</th>
                <th className="px-3 py-2.5 text-start font-medium">{isAr ? 'الرسالة' : 'Message'}</th>
                <th className="px-3 py-2.5 text-start font-medium">{isAr ? 'التتبّع' : 'Trace'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {loadingLogs ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#64748B]">
                    {isAr ? 'جاري تحميل السجلات...' : 'Loading logs...'}
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#64748B]">
                    {isAr ? 'لا توجد سجلات مطابقة للفلاتر الحالية.' : 'No logs match the current filters.'}
                  </td>
                </tr>
              ) : (
                logs.map((entry, idx) => (
                  <tr key={`${entry.traceId}-${idx}`} className="hover:bg-[#171E29]/50">
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[#94A3B8]" dir="ltr">
                      {formatTime(entry.timestamp)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[11px] uppercase ${levelBadgeClass(
                          entry.level,
                        )}`}
                      >
                        {entry.level}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[#E6EDF3]">{entry.service}</td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[#94A3B8]">{entry.operation}</td>
                    <td className="max-w-[420px] break-words px-3 py-2 text-[#CBD5E1]">{entry.message}</td>
                    <td className="whitespace-nowrap px-3 py-2 font-mono text-[11px] text-[#64748B]" dir="ltr">
                      {entry.traceId}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
