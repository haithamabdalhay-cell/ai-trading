/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Clock, Globe, Pause, Play, PlayCircle, RefreshCw } from 'lucide-react';
import {
  auditDataQuality,
  buildDeterministicBaselineRun,
  fmtNum,
  safeNum,
} from './engine/quant';
import type {
  AgentId,
  AgentReliabilityMetric,
  CommitteeRunRecord,
  EconomicEvent,
  LanguageCode,
  Mt5QuantPayload,
  OperatingMode,
  OutcomeEvaluation,
  TimeframeKey,
} from './engine/types';
import { t } from './i18n';
import { AgentMemoryView } from './components/AgentMemoryView';
import { DataHubView } from './components/DataHubView';
import { DebateAuditView } from './components/DebateAuditView';
import { DecisionOverview } from './components/DecisionOverview';
import { FullReportDrawer } from './components/FullReportDrawer';
import { readStoredGeminiKeys } from './components/GeminiKeysPanel';
import { SystemMonitorView } from './components/SystemMonitorView';

type NavTab = 'overview' | 'debate' | 'memory' | 'datahub' | 'monitor';

interface ServerStateResponse {
  payload: Mt5QuantPayload;
  ingestSource: string;
  lastIngestedAt: string;
  treatAsHistoricalSnapshot: boolean;
  calendar: EconomicEvent[];
  history: CommitteeRunRecord[];
  reliability: AgentReliabilityMetric[];
  defaultSymbol: string;
}

const RUNNING_STAGES = [
  'Stage 1 · Synchronizing MT5 snapshot & isolating 4 Specialists + Blind Bull/Bear...',
  'Stage 2 · Cross-Challenge Rebuttals, Evidence Review & Consistency Audit...',
  'Stage 3 · Deterministic Risk Guardian Veto & Dual Confidence Arbitration...',
];

class ApiRequestError extends Error {
  public readonly status: number;
  public readonly retryAfterSeconds?: number;

  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function parseApiJson<T>(res: Response, language: LanguageCode): Promise<T> {
  const rawText = await res.text();
  const trimmed = rawText.trimStart();
  if (trimmed.startsWith('<') || trimmed.startsWith('<!DOCTYPE')) {
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new ApiRequestError(
        language === 'ar'
          ? `السيرفر استغرق وقتاً أطول من المعتاد (HTTP ${res.status}). أعد المحاولة خلال لحظات.`
          : `Gateway timeout or temporary server overload (HTTP ${res.status}). Please retry in a few seconds.`,
        res.status,
        10,
      );
    }
    throw new ApiRequestError(
      language === 'ar'
        ? 'أعاد السيرفر صفحة HTML بدلاً من JSON (قد تكون جلسة المتصفح انتهت أو السيرفر يُعاد تشغيله). حدّث الصفحة (F5) وأعد المحاولة.'
        : 'Server returned HTML instead of JSON (browser session redirect or server restart). Please refresh the page and retry.',
      res.status,
    );
  }
  let parsed: unknown;
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    throw new ApiRequestError(
      language === 'ar'
        ? `استجابة غير صالحة من السيرفر (HTTP ${res.status}).`
        : `Invalid non-JSON response from server (HTTP ${res.status}).`,
      res.status,
    );
  }
  if (!res.ok) {
    const errObj = parsed as { error?: string; retryAfterSeconds?: number };
    throw new ApiRequestError(
      errObj?.error || `Request failed (HTTP ${res.status})`,
      res.status,
      typeof errObj?.retryAfterSeconds === 'number' ? errObj.retryAfterSeconds : undefined,
    );
  }
  return parsed as T;
}

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [language, setLanguage] = useState<LanguageCode>('en');
  const [symbol, setSymbol] = useState<string>('XAUUSD');
  const [timeframe, setTimeframe] = useState<TimeframeKey>('M15');
  const [mode, setMode] = useState<OperatingMode>('NORMAL');
  const [isPaused, setIsPaused] = useState<boolean>(false);

  const [payload, setPayload] = useState<Mt5QuantPayload | null>(null);
  const [ingestSource, setIngestSource] = useState<string>('');
  const [lastIngestedAt, setLastIngestedAt] = useState<string>('');
  const [treatAsHistoricalSnapshot, setTreatAsHistoricalSnapshot] = useState<boolean>(true);
  const [calendar, setCalendar] = useState<EconomicEvent[]>([]);
  const [history, setHistory] = useState<CommitteeRunRecord[]>([]);
  const [reliability, setReliability] = useState<AgentReliabilityMetric[]>([]);
  const [activeRun, setActiveRun] = useState<CommitteeRunRecord | null>(null);

  const [loadingInitial, setLoadingInitial] = useState<boolean>(true);
  const [runningAi, setRunningAi] = useState<boolean>(false);
  const [runningStageIdx, setRunningStageIdx] = useState<number>(0);
  const [cooldownSeconds, setCooldownSeconds] = useState<number>(0);
  const [cacheNotice, setCacheNotice] = useState<{ snapshotId: string; cachedAt: string } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [drawerRun, setDrawerRun] = useState<CommitteeRunRecord | null>(null);

  const copy = t(language);

  const loadState = useCallback(async () => {
    setLoadingInitial(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/state');
      const data = await parseApiJson<ServerStateResponse>(res, 'en');
      setPayload(data.payload);
      setIngestSource(data.ingestSource);
      setLastIngestedAt(data.lastIngestedAt);
      setTreatAsHistoricalSnapshot(data.treatAsHistoricalSnapshot);
      setCalendar(data.calendar);
      setHistory(data.history);
      setReliability(data.reliability);
      setSymbol((prev) => (data.payload.commodities[prev] ? prev : data.defaultSymbol));
      if (data.history.length > 0) {
        setActiveRun(data.history[0]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to connect to local server.');
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  // Auto-sync live pushes from MT5 EA every 5 seconds (silent background check)
  useEffect(() => {
    if (isPaused) return;
    const poll = window.setInterval(async () => {
      try {
        const res = await fetch('/api/state');
        if (!res.ok) return;
        const ct = res.headers.get('content-type') ?? '';
        if (!ct.includes('application/json')) return;
        const data = (await res.json()) as ServerStateResponse;
        if (data.lastIngestedAt && data.lastIngestedAt !== lastIngestedAt) {
          setPayload(data.payload);
          setIngestSource(data.ingestSource);
          setLastIngestedAt(data.lastIngestedAt);
          setTreatAsHistoricalSnapshot(data.treatAsHistoricalSnapshot);
          setCalendar(data.calendar);
          setHistory(data.history);
          setReliability(data.reliability);
          setCacheNotice(null);
        }
      } catch (err) {
        console.warn('[App] Background state sync failed:', err instanceof Error ? err.message : String(err));
      }
    }, 5000);
    return () => window.clearInterval(poll);
  }, [isPaused, lastIngestedAt]);

  // Animate real stage progression messages while awaiting multi-agent Gemini response
  useEffect(() => {
    if (!runningAi) {
      setRunningStageIdx(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRunningStageIdx((idx) => (idx < RUNNING_STAGES.length - 1 ? idx + 1 : idx));
    }, 2400);
    return () => window.clearInterval(timer);
  }, [runningAi]);

  // Automatic 1-second cooldown countdown when Gemini rate-limit retry window is active
  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const availableSymbols = useMemo(
    () => (payload ? Object.keys(payload.commodities) : ['XAUUSD']),
    [payload],
  );

  const activeCommodity = useMemo(() => {
    if (!payload) return null;
    return payload.commodities[symbol] ?? Object.values(payload.commodities)[0] ?? null;
  }, [payload, symbol]);

  const currentAudit = useMemo(() => {
    if (!payload || !activeCommodity) return null;
    return auditDataQuality(payload, activeCommodity.meta.symbol, calendar, {
      treatAsHistoricalSnapshot,
    });
  }, [payload, activeCommodity, calendar, treatAsHistoricalSnapshot]);

  // Keep quant pre-audit responsive when user toggles symbol/mode/calendar/language before live AI run
  const syncQuantPreview = useCallback(
    (
      nextPayload: Mt5QuantPayload,
      nextSymbol: string,
      nextMode: OperatingMode,
      nextCalendar: EconomicEvent[],
      nextHistory: CommitteeRunRecord[],
      nextLang: LanguageCode,
      nextHistorical: boolean,
    ) => {
      const baseline = buildDeterministicBaselineRun(
        nextPayload,
        nextSymbol,
        nextMode,
        nextCalendar,
        nextHistory,
        nextLang,
      );
      if (!nextHistorical) {
        baseline.dataAudit = auditDataQuality(nextPayload, nextSymbol, nextCalendar, {
          treatAsHistoricalSnapshot: false,
        });
        if (baseline.dataAudit.syncStatus === 'STALE') {
          baseline.riskGuardian.vetoTriggered = true;
          baseline.riskGuardian.riskLevel = 'CRITICAL';
          baseline.riskGuardian.recommendedCap = 'NO_TRADE';
          baseline.riskGuardian.statusHeadline = 'Stale live feed — protection lock active';
          baseline.riskGuardian.blockers = [
            `Live market data is stale (${baseline.dataAudit.ageMinutes}m old) — decision execution blocked.`,
            ...baseline.riskGuardian.blockers,
          ];
          baseline.finalDecision.status = 'NO_TRADE';
          baseline.finalDecision.rejectionReason = baseline.riskGuardian.blockers[0];
        }
      }
      setActiveRun(baseline);
    },
    [],
  );

  const handleSymbolChange = (nextSymbol: string) => {
    setSymbol(nextSymbol);
    setCacheNotice(null);
    if (payload) {
      syncQuantPreview(
        payload,
        nextSymbol,
        mode,
        calendar,
        history,
        language,
        treatAsHistoricalSnapshot,
      );
    }
  };

  const handleModeChange = (nextMode: OperatingMode) => {
    setMode(nextMode);
    setCacheNotice(null);
    if (payload) {
      syncQuantPreview(
        payload,
        symbol,
        nextMode,
        calendar,
        history,
        language,
        treatAsHistoricalSnapshot,
      );
    }
  };

  const handleLanguageToggle = () => {
    const nextLang: LanguageCode = language === 'en' ? 'ar' : 'en';
    setLanguage(nextLang);
    setCacheNotice(null);
    if (payload && activeRun?.source === 'QUANT_BASELINE') {
      syncQuantPreview(
        payload,
        symbol,
        mode,
        calendar,
        history,
        nextLang,
        treatAsHistoricalSnapshot,
      );
    }
  };

  const handleRunLiveCommittee = async (force = false) => {
    if (isPaused || runningAi || !payload || cooldownSeconds > 0) return;
    setRunningAi(true);
    setErrorMsg(null);
    setCacheNotice(null);
    try {
      const storedKeys = readStoredGeminiKeys();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (storedKeys.primary) headers['X-Gemini-Key'] = storedKeys.primary;
      if (storedKeys.backup) headers['X-Gemini-Backup-Key'] = storedKeys.backup;

      const res = await fetch('/api/committee/run', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          symbol,
          timeframe,
          mode,
          language,
          treatAsHistoricalSnapshot,
          force,
        }),
      });
      const data = await parseApiJson<{
        run: CommitteeRunRecord;
        history: CommitteeRunRecord[];
        reliability: AgentReliabilityMetric[];
        fromCache?: boolean;
        cachedAt?: string;
      }>(res, language);
      setActiveRun(data.run);
      setHistory(data.history);
      setReliability(data.reliability);
      if (data.fromCache) {
        setCacheNotice({
          snapshotId: data.run.dataAudit.snapshotId,
          cachedAt: data.cachedAt ?? data.run.createdAt,
        });
      }
    } catch (err) {
      if (err instanceof ApiRequestError && err.retryAfterSeconds && err.retryAfterSeconds > 0) {
        setCooldownSeconds(err.retryAfterSeconds);
      }
      setErrorMsg(err instanceof Error ? err.message : 'Live committee request failed.');
    } finally {
      setRunningAi(false);
    }
  };

  const handleIngestJson = async (jsonText: string, sourceLabel: string) => {
    const trimmed = jsonText.trimStart();
    if (trimmed.startsWith('<')) {
      throw new Error(
        language === 'ar'
          ? 'الملف المختار هو صفحة HTML وليس ملف JSON الخاص بـ MT5.'
          : 'Selected input is HTML rather than an MT5 JSON file.',
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      throw new Error('Could not parse JSON. Verify valid MT5 JSON syntax.');
    }
    const res = await fetch('/api/mt5/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: parsed, source: sourceLabel }),
    });
    const data = await parseApiJson<{
      payload: Mt5QuantPayload;
      ingestSource: string;
      lastIngestedAt: string;
      treatAsHistoricalSnapshot: boolean;
      symbol: string;
    }>(res, language);
    setPayload(data.payload);
    setIngestSource(data.ingestSource);
    setLastIngestedAt(data.lastIngestedAt);
    setTreatAsHistoricalSnapshot(data.treatAsHistoricalSnapshot);
    setCacheNotice(null);
    const nextSym = data.payload.commodities[symbol] ? symbol : data.symbol;
    setSymbol(nextSym);
    syncQuantPreview(
      data.payload,
      nextSym,
      mode,
      calendar,
      history,
      language,
      data.treatAsHistoricalSnapshot,
    );
  };

  const handleFetchUrl = async (url: string) => {
    const res = await fetch('/api/mt5/fetch-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await parseApiJson<{
      payload: Mt5QuantPayload;
      ingestSource: string;
      lastIngestedAt: string;
      treatAsHistoricalSnapshot: boolean;
    }>(res, language);
    setPayload(data.payload);
    setIngestSource(data.ingestSource);
    setCacheNotice(null);
    setLastIngestedAt(data.lastIngestedAt);
    setTreatAsHistoricalSnapshot(data.treatAsHistoricalSnapshot);
    syncQuantPreview(
      data.payload,
      symbol,
      mode,
      calendar,
      history,
      language,
      data.treatAsHistoricalSnapshot,
    );
  };

  const handleResetSample = async () => {
    const res = await fetch('/api/mt5/reset', { method: 'POST' });
    if (res.ok) {
      await loadState();
    }
  };

  const handleToggleFreshnessMode = async (historical: boolean) => {
    const res = await fetch('/api/mt5/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ treatAsHistoricalSnapshot: historical }),
    });
    if (res.ok && payload) {
      setTreatAsHistoricalSnapshot(historical);
      syncQuantPreview(payload, symbol, mode, calendar, history, language, historical);
    }
  };

  const handleAddCalendarEvent = async (evt: {
    title: string;
    currency: EconomicEvent['currency'];
    impact: EconomicEvent['impact'];
    minutesUntil: number;
    forecast: string;
    previous: string;
  }) => {
    const res = await fetch('/api/calendar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(evt),
    });
    const data = await parseApiJson<{ calendar: EconomicEvent[] }>(res, language);
    setCalendar(data.calendar);
    if (payload) {
      syncQuantPreview(payload, symbol, mode, data.calendar, history, language, treatAsHistoricalSnapshot);
    }
  };

  const handleToggleCalendarEvent = async (id: string, active: boolean) => {
    const res = await fetch(`/api/calendar/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active }),
    });
    const data = await parseApiJson<{ calendar: EconomicEvent[] }>(res, language);
    setCalendar(data.calendar);
    if (payload) {
      syncQuantPreview(payload, symbol, mode, data.calendar, history, language, treatAsHistoricalSnapshot);
    }
  };

  const handleDeleteCalendarEvent = async (id: string) => {
    const res = await fetch(`/api/calendar/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await parseApiJson<{ calendar: EconomicEvent[] }>(res, language);
    setCalendar(data.calendar);
    if (payload) {
      syncQuantPreview(payload, symbol, mode, data.calendar, history, language, treatAsHistoricalSnapshot);
    }
  };

  const handleEvaluateRun = async (
    runId: string,
    evaluation: {
      result: OutcomeEvaluation['result'];
      exitPrice: number;
      errorSource: OutcomeEvaluation['errorSource'];
      notes: string;
      agentCorrectness: Record<AgentId, boolean>;
    },
  ) => {
    const res = await fetch(`/api/memory/${encodeURIComponent(runId)}/evaluate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(evaluation),
    });
    const data = await parseApiJson<{
      history: CommitteeRunRecord[];
      reliability: AgentReliabilityMetric[];
    }>(res, language);
    setHistory(data.history);
    setReliability(data.reliability);
  };

  const dailyPct = safeNum(activeCommodity?.meta?.daily_change_percent, 0);
  const dailyPos = dailyPct >= 0;
  const digits = activeCommodity?.meta?.digits ?? 2;

  const qualityDotClass =
    !currentAudit
      ? 'bg-[#64748B]'
      : currentAudit.syncStatus === 'STALE' || currentAudit.qualityScore < 50
        ? 'bg-[#EF4444]'
        : currentAudit.qualityScore < 80 || currentAudit.syncStatus === 'DEGRADED'
          ? 'bg-[#F59E0B]'
          : 'bg-[#10B981]';

  const lastSyncFormatted = lastIngestedAt
    ? new Date(lastIngestedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : '--:--';

  return (
    <div dir={language === 'ar' ? 'rtl' : 'ltr'} className="min-h-screen bg-[#0B0F14] text-[#E6EDF3]">
      {/* Sticky Header + Global Persistent Status Bar (Visible across all 4 pages) */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#0B0F14]/95 backdrop-blur-sm">
        {/* Row 1: Brand | 4 Nav Links | Single Filled Gold Primary CTA */}
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-6 px-6 py-3.5">
          {/* Brand Wordmark */}
          <a
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            className="text-[15px] font-bold tracking-tight text-[#E6EDF3] whitespace-nowrap shrink-0"
          >
            {copy.brand}
          </a>

          {/* 4 Single-Line Navigation Tabs */}
          <nav aria-label="Primary navigation" className="flex items-center gap-6 overflow-x-auto">
            {(
              [
                { id: 'overview', label: copy.navOverview },
                { id: 'debate', label: copy.navDebate },
                { id: 'memory', label: copy.navMemory },
                { id: 'datahub', label: copy.navDataHub },
                { id: 'monitor', label: copy.navMonitor },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`border-b-2 py-1 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === item.id
                    ? 'border-[#E6EDF3] text-[#E6EDF3]'
                    : 'border-transparent text-[#94A3B8] hover:text-[#E6EDF3]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          {/* Single Primary Filled Gold CTA (with automatic cooldown countdown) */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => void handleRunLiveCommittee(false)}
              disabled={runningAi || isPaused || loadingInitial || cooldownSeconds > 0}
              className={`inline-flex items-center gap-2 rounded-md px-4 py-2 text-[13px] font-semibold transition-colors disabled:cursor-not-allowed whitespace-nowrap shrink-0 ${
                cooldownSeconds > 0
                  ? 'border border-[#F59E0B]/45 bg-[#F59E0B]/10 font-mono text-[#F59E0B] tabular-nums'
                  : 'bg-[#D4A843] text-[#0B0F14] hover:bg-[#E2BA5A] disabled:opacity-50'
              }`}
            >
              {cooldownSeconds > 0 ? (
                <Clock className="h-4 w-4" />
              ) : (
                <PlayCircle className="h-4 w-4" />
              )}
              <span>
                {cooldownSeconds > 0
                  ? `${copy.retryIn} ${cooldownSeconds}${language === 'ar' ? 'ث' : 's'}`
                  : runningAi
                    ? copy.runningCommittee
                    : copy.runCommittee}
              </span>
            </button>
          </div>
        </div>

        {/* Row 2: Global Persistent Market Status Bar + Grouped Asset/Mode Controls + Quiet Utility Icons */}
        <div className="border-t border-white/[0.06] bg-[#11161E]/95">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-2.5 text-[13px]">
            {/* Start: 5-Second Live Telemetry Strip */}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {activeCommodity && currentAudit ? (
                <>
                  {/* Asset + Price + % Change */}
                  <div className="flex items-baseline gap-2.5">
                    <span className="font-mono font-semibold text-[#E6EDF3]">
                      {activeCommodity.meta.symbol}
                    </span>
                    <span dir="ltr" className="font-mono font-semibold text-[#E6EDF3] tabular-nums">
                      {fmtNum(activeCommodity.meta?.bid, digits)}
                    </span>
                    <span
                      dir="ltr"
                      className={`font-mono font-medium tabular-nums ${
                        dailyPos ? 'text-[#10B981]' : 'text-[#EF4444]'
                      }`}
                    >
                      {dailyPos ? '+' : ''}
                      {fmtNum(dailyPct, 2)}%
                    </span>
                  </div>

                  <span aria-hidden="true" className="hidden h-3.5 w-px bg-white/[0.10] sm:inline-block" />

                  {/* Regime + Session */}
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#94A3B8]">
                    <span>{activeCommodity.quant_regime?.detected_regime ?? 'N/A'}</span>
                    <span aria-hidden="true" className="text-white/20">·</span>
                    <span>{(activeCommodity.meta?.market_session ?? 'Session').replace(/_/g, ' ')}</span>
                  </div>

                  <span aria-hidden="true" className="hidden h-3.5 w-px bg-white/[0.10] sm:inline-block" />

                  {/* Data Quality Dot + Score + Last Sync */}
                  <button
                    type="button"
                    onClick={() => setActiveTab('datahub')}
                    title={copy.qualityLabel}
                    className="inline-flex items-center gap-2 text-[#CBD5E1] transition-colors hover:text-[#E6EDF3]"
                  >
                    <span className={`h-2 w-2 rounded-full ${qualityDotClass}`} />
                    <span dir="ltr" className="font-mono tabular-nums">
                      {currentAudit.qualityScore}/100
                    </span>
                    <span aria-hidden="true" className="text-white/20">·</span>
                    <span dir="ltr" className="font-mono text-[#94A3B8] tabular-nums">
                      {lastSyncFormatted}
                    </span>
                  </button>
                </>
              ) : (
                <span className="font-mono text-[#64748B]">Loading MT5 snapshot...</span>
              )}
            </div>

            {/* End: Grouped Asset + Mode Control Strip + Quiet Pause & Language Icons */}
            <div className="flex flex-wrap items-center gap-2.5">
              {/* Grouped Asset Selector + Operating Mode in one cohesive control strip */}
              <div className="flex items-center gap-1 rounded-md bg-[#0B0F14] p-0.5">
                {availableSymbols.length > 1 && (
                  <>
                    <div className="flex items-center" role="group" aria-label="Select commodity symbol">
                      {availableSymbols.map((sym) => (
                        <button
                          key={sym}
                          type="button"
                          onClick={() => handleSymbolChange(sym)}
                          className={`rounded px-2.5 py-1 font-mono text-[13px] transition-colors whitespace-nowrap shrink-0 ${
                            symbol === sym
                              ? 'bg-[#171E29] font-semibold text-[#E6EDF3]'
                              : 'text-[#64748B] hover:text-[#CBD5E1]'
                          }`}
                        >
                          {sym}
                        </button>
                      ))}
                    </div>
                    <span aria-hidden="true" className="mx-1 h-4 w-px bg-white/[0.08]" />
                  </>
                )}

                <div className="flex items-center" role="group" aria-label="Operating mode">
                  {(
                    [
                      { id: 'NORMAL', label: copy.modeNormal },
                      { id: 'DEEP_ANALYSIS', label: copy.modeDeep },
                      { id: 'HIGH_RISK', label: copy.modeHighRisk },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleModeChange(m.id)}
                      className={`rounded px-2.5 py-1 text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        mode === m.id
                          ? m.id === 'HIGH_RISK'
                            ? 'bg-[#EF4444]/15 text-[#EF4444]'
                            : 'bg-[#171E29] text-[#E6EDF3]'
                          : 'text-[#64748B] hover:text-[#CBD5E1]'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Quiet Utility Icons: Pause/Resume & Language */}
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsPaused((p) => !p)}
                  aria-pressed={isPaused}
                  aria-label={isPaused ? copy.resumeAnalysis : copy.pauseAnalysis}
                  title={isPaused ? copy.resumeAnalysis : copy.pauseAnalysis}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                    isPaused
                      ? 'border-[#F59E0B]/45 bg-[#F59E0B]/10 text-[#F59E0B]'
                      : 'border-white/[0.08] bg-[#0B0F14] text-[#94A3B8] hover:border-white/[0.18] hover:text-[#E6EDF3]'
                  }`}
                >
                  {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                </button>

                <button
                  type="button"
                  onClick={handleLanguageToggle}
                  aria-label="Toggle interface language"
                  title={language === 'en' ? 'التبديل للعربية' : 'Switch to English'}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0B0F14] px-2.5 text-[13px] font-medium text-[#94A3B8] transition-colors hover:border-white/[0.18] hover:text-[#E6EDF3] whitespace-nowrap shrink-0"
                >
                  <Globe className="h-3.5 w-3.5" />
                  <span className="font-mono">{language === 'en' ? 'AR' : 'EN'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-[1440px] px-6 py-6">
        {/* Alert Level 1 (Caution - Amber): Paused Banner */}
        {isPaused && (
          <div className="mb-5 rounded-lg border border-[#F59E0B]/35 bg-[#F59E0B]/10 px-4 py-3 text-[13px] text-[#F59E0B]">
            {copy.pausedBanner}
          </div>
        )}

        {/* Alert Level 2 (Critical - Red): Stale Live Feed State */}
        {currentAudit && currentAudit.syncStatus === 'STALE' && (
          <div className="mb-5 rounded-lg border border-[#EF4444]/35 bg-[#EF4444]/10 px-4 py-3 text-[13px] text-[#EF4444]">
            {copy.staleBanner}
          </div>
        )}

        {/* Live Multi-Agent Execution Progress */}
        {runningAi && (
          <div
            role="status"
            aria-live="polite"
            className="mb-5 rounded-lg border border-white/[0.10] bg-[#11161E] px-4 py-3.5 text-[13px] text-[#E6EDF3]"
          >
            <div className="font-mono">{RUNNING_STAGES[runningStageIdx]}</div>
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F14]">
              <div
                className="h-full rounded-full bg-[#D4A843] transition-all duration-300"
                style={{ width: `${((runningStageIdx + 1) / RUNNING_STAGES.length) * 100}%` }}
              />
            </div>
          </div>
        )}

        {/* Smart Snapshot Cache Notice (0 API calls spent) */}
        {cacheNotice && !runningAi && (
          <div
            role="status"
            className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.08] bg-[#11161E] px-4 py-3 text-[13px] text-[#CBD5E1]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span>{copy.cachedResultPrefix}</span>
              <span dir="ltr" className="font-mono font-medium text-[#E6EDF3] tabular-nums">
                {cacheNotice.snapshotId}
              </span>
              <span aria-hidden="true" className="text-white/20">·</span>
              <span className="text-[#94A3B8]">{copy.zeroCallsNote}</span>
            </div>
            <button
              type="button"
              onClick={() => void handleRunLiveCommittee(true)}
              disabled={runningAi || isPaused || cooldownSeconds > 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.14] bg-[#171E29] px-3 py-1.5 text-[13px] font-medium text-[#E6EDF3] transition-colors hover:border-white/[0.28] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5 text-[#94A3B8]" />
              <span>{copy.forceRerun}</span>
            </button>
          </div>
        )}

        {/* Alert Level 2 (Critical - Red): Real Error Banner */}
        {errorMsg && (
          <div
            role="alert"
            className="mb-5 flex items-center justify-between gap-4 rounded-lg border border-[#EF4444]/40 bg-[#EF4444]/10 px-4 py-3 text-[13px] text-[#EF4444]"
          >
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-[13px] font-medium text-[#E6EDF3] underline whitespace-nowrap shrink-0"
            >
              {copy.dismiss}
            </button>
          </div>
        )}

        {/* Main Active View with Clean Loading Skeleton State */}
        {loadingInitial || !payload || !activeCommodity || !activeRun || !currentAudit ? (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="h-[460px] animate-pulse rounded-lg border border-white/[0.07] bg-[#11161E] lg:col-span-5" />
            <div className="h-[460px] animate-pulse rounded-lg border border-white/[0.07] bg-[#11161E] lg:col-span-7" />
          </div>
        ) : (
          <>
            {activeTab === 'overview' && (
              <DecisionOverview
                run={activeRun}
                commodity={activeCommodity}
                timeframe={timeframe}
                onTimeframeChange={setTimeframe}
                reliability={reliability}
                history={history}
                calendar={calendar}
                language={language}
                onOpenReport={(record) => setDrawerRun(record)}
                onJumpToDebate={() => setActiveTab('debate')}
                onJumpToMemory={() => setActiveTab('memory')}
              />
            )}

            {activeTab === 'debate' && (
              <DebateAuditView run={activeRun} language={language} />
            )}

            {activeTab === 'memory' && (
              <AgentMemoryView
                history={history}
                reliability={reliability}
                language={language}
                onEvaluateRun={handleEvaluateRun}
                onOpenReport={(record) => setDrawerRun(record)}
              />
            )}

            {activeTab === 'monitor' && (
              <SystemMonitorView language={language} />
            )}

            {activeTab === 'datahub' && (
              <DataHubView
                payload={payload}
                symbol={activeCommodity.meta.symbol}
                commodity={activeCommodity}
                audit={currentAudit}
                ingestSource={ingestSource}
                lastIngestedAt={lastIngestedAt}
                treatAsHistoricalSnapshot={treatAsHistoricalSnapshot}
                calendar={calendar}
                language={language}
                onIngestJson={handleIngestJson}
                onFetchUrl={handleFetchUrl}
                onResetSample={handleResetSample}
                onToggleFreshnessMode={handleToggleFreshnessMode}
                onAddCalendarEvent={handleAddCalendarEvent}
                onToggleCalendarEvent={handleToggleCalendarEvent}
                onDeleteCalendarEvent={handleDeleteCalendarEvent}
              />
            )}
          </>
        )}
      </main>

      {/* Full Report Slide-Over Drawer */}
      <FullReportDrawer
        run={drawerRun}
        open={drawerRun !== null}
        onClose={() => setDrawerRun(null)}
        language={language}
      />
    </div>
  );
}
