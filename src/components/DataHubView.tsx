import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Code2,
  Copy,
  FolderSync,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { fmtNum } from '../engine/quant';
import type {
  CommodityData,
  DataQualityAudit,
  EconomicEvent,
  LanguageCode,
  Mt5QuantPayload,
} from '../engine/types';
import { t } from '../i18n';

interface FileHandleLike {
  name: string;
  getFile: () => Promise<File>;
}

type IngestTab = 'link' | 'webhook' | 'url' | 'upload' | 'paste';
type SeverityKey = 'CRITICAL' | 'WARNING' | 'INFO';

interface DataHubViewProps {
  payload: Mt5QuantPayload;
  symbol: string;
  commodity: CommodityData;
  audit: DataQualityAudit;
  ingestSource: string;
  lastIngestedAt: string;
  treatAsHistoricalSnapshot: boolean;
  calendar: EconomicEvent[];
  language: LanguageCode;
  onIngestJson: (jsonText: string, sourceLabel: string) => Promise<void>;
  onFetchUrl: (url: string) => Promise<void>;
  onResetSample: () => Promise<void>;
  onToggleFreshnessMode: (historical: boolean) => Promise<void>;
  onAddCalendarEvent: (evt: {
    title: string;
    currency: EconomicEvent['currency'];
    impact: EconomicEvent['impact'];
    minutesUntil: number;
    forecast: string;
    previous: string;
  }) => Promise<void>;
  onToggleCalendarEvent: (id: string, active: boolean) => Promise<void>;
  onDeleteCalendarEvent: (id: string) => Promise<void>;
}

export const DataHubView: React.FC<DataHubViewProps> = ({
  payload,
  symbol,
  commodity,
  audit,
  ingestSource,
  lastIngestedAt,
  treatAsHistoricalSnapshot,
  calendar,
  language,
  onIngestJson,
  onFetchUrl,
  onResetSample,
  onToggleFreshnessMode,
  onAddCalendarEvent,
  onToggleCalendarEvent,
  onDeleteCalendarEvent,
}) => {
  const isAr = language === 'ar';
  const copy = t(language);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastFileModifiedRef = useRef<number>(0);

  const [activeIngestTab, setActiveIngestTab] = useState<IngestTab>('link');
  const [eaDrawerOpen, setEaDrawerOpen] = useState(false);
  const [showAddEventForm, setShowAddEventForm] = useState(false);
  const [openSeverities, setOpenSeverities] = useState<Record<SeverityKey, boolean>>({
    CRITICAL: true,
    WARNING: false,
    INFO: false,
  });

  const [linkedFileHandle, setLinkedFileHandle] = useState<FileHandleLike | null>(null);
  const [feedUrl, setFeedUrl] = useState('');
  const [pasteJson, setPasteJson] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Calendar form state
  const [evtTitle, setEvtTitle] = useState('');
  const [evtImpact, setEvtImpact] = useState<EconomicEvent['impact']>('HIGH');
  const [evtMinutes, setEvtMinutes] = useState('20');
  const [evtForecast, setEvtForecast] = useState('2.8%');

  // Auto-read linked local MT5 file every 5s when connected from laptop MQL5\Files
  useEffect(() => {
    if (!linkedFileHandle) return;
    const interval = window.setInterval(async () => {
      try {
        const file = await linkedFileHandle.getFile();
        if (file.lastModified !== lastFileModifiedRef.current) {
          lastFileModifiedRef.current = file.lastModified;
          const text = await file.text();
          await onIngestJson(text, `Live MT5 File (${file.name})`);
        }
      } catch {
        // File might be mid-write by MT5; retry next tick
      }
    }, 5000);
    return () => window.clearInterval(interval);
  }, [linkedFileHandle, onIngestJson]);

  const handleLinkLocalMt5File = async () => {
    setFeedback(null);
    const picker = (window as unknown as {
      showOpenFilePicker?: (opts: unknown) => Promise<FileHandleLike[]>;
    }).showOpenFilePicker;
    if (!picker) {
      fileInputRef.current?.click();
      return;
    }
    try {
      const [handle] = await picker({
        multiple: false,
        types: [
          {
            description: 'MT5 Quant JSON',
            accept: { 'application/json': ['.json'] },
          },
        ],
      });
      if (!handle) return;
      const file = await handle.getFile();
      lastFileModifiedRef.current = file.lastModified;
      const text = await file.text();
      await onIngestJson(text, `Live MT5 File (${file.name})`);
      setLinkedFileHandle(handle);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم ربط الملف المحلي ${file.name} — سيتم التحديث تلقائياً كل 5 ثوانٍ فور كتابة MT5 له.`
          : `Linked ${file.name} — auto-syncing every 5 seconds whenever MT5 updates the file.`,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      if (err instanceof Error && err.name === 'SecurityError') {
        setFeedback({
          type: 'err',
          text: isAr
            ? 'المتصفح يمنع المزامنة المستمرة داخل الإطار المدمج. افتح التطبيق في تبويب مستقل للربط التلقائي كل 5 ثوانٍ، أو استخدم تبويب رفع ملف.'
            : 'Browser blocks live file watching inside an embedded iframe. Open the app in a standalone browser tab for 5s auto-sync, or use the Upload tab.',
        });
        return;
      }
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not link local MT5 file.',
      });
    }
  };

  const ingestEndpoint =
    typeof window !== 'undefined' ? `${window.location.origin}/api/mt5/ingest` : '/api/mt5/ingest';

  const mql5Snippet = `// In Commodities_Quant_Exporter.mq5 — set Inputs:
// Inp_EnableWebhook = true;
// Inp_WebhookURL    = "${ingestEndpoint}";
// Inp_WebhookSecret = ""; // optional
// Allow host in MT5: Tools -> Options -> Expert Advisors -> Allow WebRequest

bool PostWebhookPayload(const string &json_payload)
{
   if(!Inp_EnableWebhook) return false;
   string endpoint = Inp_WebhookURL;
   string secret   = Inp_WebhookSecret;
   StringTrimLeft(endpoint); StringTrimRight(endpoint);
   StringTrimLeft(secret);   StringTrimRight(secret);
   if(endpoint == "") return false;

   char post[], result[];
   StringToCharArray(json_payload, post, 0, WHOLE_ARRAY, CP_UTF8);
   if(ArraySize(post) > 0) ArrayResize(post, ArraySize(post) - 1);

   string req_headers = "Content-Type: application/json\\r\\n";
   if(secret != "") req_headers += "Authorization: Bearer " + secret + "\\r\\n";

   string res_headers = "";
   ResetLastError();
   int res = WebRequest("POST", endpoint, req_headers, 5000, post, result, res_headers);
   return (res >= 200 && res < 300);
}`;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setFeedback({ type: 'err', text: 'Clipboard copy unavailable in this browser context.' });
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setFeedback(null);
    try {
      const text = await file.text();
      await onIngestJson(text, `Uploaded (${file.name})`);
      setFeedback({ type: 'ok', text: `Loaded ${file.name} and synchronized snapshot.` });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Upload failed' });
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const handlePasteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pasteJson.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await onIngestJson(pasteJson, 'Manual JSON Paste');
      setPasteJson('');
      setFeedback({ type: 'ok', text: 'MT5 JSON synchronized across all agents.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'Invalid JSON' });
    } finally {
      setBusy(false);
    }
  };

  const handleUrlPull = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedUrl.trim()) return;
    setBusy(true);
    setFeedback(null);
    try {
      await onFetchUrl(feedUrl.trim());
      setFeedback({ type: 'ok', text: 'Remote MT5 JSON feed synchronized.' });
    } catch (err) {
      setFeedback({ type: 'err', text: err instanceof Error ? err.message : 'URL pull failed' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!evtTitle.trim()) return;
    await onAddCalendarEvent({
      title: evtTitle.trim(),
      currency: 'USD',
      impact: evtImpact,
      minutesUntil: Math.max(0, Number(evtMinutes) || 15),
      forecast: evtForecast || 'TBD',
      previous: 'Prev',
    });
    setEvtTitle('');
    setShowAddEventForm(false);
  };

  const digits = commodity.meta.digits;

  // Connection state: Connected / Stale / Disconnected
  const connectionState = !lastIngestedAt
    ? { label: copy.disconnected, dot: 'bg-[#EF4444]', text: 'text-[#EF4444]' }
    : audit.syncStatus === 'STALE'
      ? { label: copy.stale, dot: 'bg-[#F59E0B]', text: 'text-[#F59E0B]' }
      : { label: copy.connected, dot: 'bg-[#10B981]', text: 'text-[#10B981]' };

  const qualityScoreTone =
    audit.qualityScore >= 80
      ? 'text-[#10B981]'
      : audit.qualityScore >= 50
        ? 'text-[#F59E0B]'
        : 'text-[#EF4444]';

  // Group Data Quality warnings by severity (Critical / Caution / Info)
  const groupedWarnings = useMemo(() => {
    const groups: Record<SeverityKey, typeof audit.warnings> = {
      CRITICAL: [],
      WARNING: [],
      INFO: [],
    };
    for (const w of audit.warnings) {
      groups[w.severity].push(w);
    }
    return groups;
  }, [audit.warnings]);

  // Sort Economic Calendar ascending by soonest event
  const sortedCalendar = useMemo(
    () => [...calendar].sort((a, b) => a.minutesUntil - b.minutesUntil),
    [calendar],
  );

  const ingestTabs: Array<{ id: IngestTab; label: string }> = [
    { id: 'link', label: copy.tabLinkFile },
    { id: 'webhook', label: copy.tabWebhook },
    { id: 'url', label: copy.tabPullUrl },
    { id: 'upload', label: copy.tabUpload },
    { id: 'paste', label: copy.tabPaste },
  ];

  return (
    <div className="space-y-6">
      {/* Hidden shared file input for Upload & fallback picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={handleFileUpload}
        className="hidden"
      />

      {/* 1. CONNECTION SECTION ALONE AT TOP (with 5 Method Tabs + EA Setup Side Drawer Trigger) */}
      <section
        aria-label={isAr ? 'اتصال بيانات MT5' : 'MT5 Connection'}
        className="rounded-lg border border-white/[0.07] bg-[#11161E] p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-[15px] font-semibold text-[#E6EDF3]">
                {isAr ? 'اتصال MetaTrader 5 EA' : 'MT5 Expert Advisor Connection'}
              </h2>
              <span className="inline-flex items-center gap-2 rounded-md bg-[#0B0F14] px-2.5 py-1 text-[13px]">
                <span className={`h-2 w-2 rounded-full ${connectionState.dot}`} />
                <span className={`font-medium ${connectionState.text}`}>{connectionState.label}</span>
              </span>
            </div>
            <p className="text-[13px] text-[#94A3B8]">
              <span>{ingestSource}</span>
              <span aria-hidden="true" className="mx-2 text-white/20">·</span>
              <span>{payload.broker}</span>
              <span aria-hidden="true" className="mx-2 text-white/20">·</span>
              <span dir="ltr" className="font-mono tabular-nums">
                {payload.utc_timestamp}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => onResetSample()}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#0B0F14] px-3 py-2 text-[13px] text-[#94A3B8] transition-colors hover:border-white/[0.18] hover:text-[#E6EDF3] whitespace-nowrap shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{isAr ? 'استعادة العينة' : 'Reset Sample'}</span>
            </button>
            <button
              type="button"
              onClick={() => setEaDrawerOpen(true)}
              className="inline-flex items-center gap-2 rounded-md border border-white/[0.14] bg-[#171E29] px-3.5 py-2 text-[13px] font-medium text-[#E6EDF3] transition-colors hover:border-white/[0.28] whitespace-nowrap shrink-0"
            >
              <Code2 className="h-4 w-4 text-[#94A3B8]" />
              <span>{copy.eaSetup}</span>
            </button>
          </div>
        </div>

        {/* Method Tabs (Only ONE active method shown at a time) */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex flex-wrap items-center rounded-md bg-[#0B0F14] p-0.5"
            role="tablist"
            aria-label={isAr ? 'طرق الربط' : 'Connection methods'}
          >
            {ingestTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={activeIngestTab === tab.id}
                onClick={() => setActiveIngestTab(tab.id)}
                className={`rounded px-3.5 py-1.5 text-[13px] transition-colors whitespace-nowrap shrink-0 ${
                  activeIngestTab === tab.id
                    ? 'bg-[#171E29] font-medium text-[#E6EDF3]'
                    : 'text-[#64748B] hover:text-[#CBD5E1]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <span dir="ltr" className="font-mono text-[13px] text-[#64748B] tabular-nums">
            {audit.snapshotId}
          </span>
        </div>

        {/* Feedback Alert (2-level semantic) */}
        {feedback && (
          <div
            className={`mt-4 rounded-md border px-3.5 py-2.5 text-[13px] ${
              feedback.type === 'ok'
                ? 'border-[#10B981]/30 bg-[#10B981]/10 text-[#10B981]'
                : 'border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Active Method Panel */}
        <div className="mt-4 rounded-md bg-[#0B0F14]/70 p-4 text-[13px]">
          {activeIngestTab === 'link' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-[#E6EDF3]">
                    {isAr
                      ? 'ربط ملف MT5 المحلي (تحديث تلقائي كل 5 ثوانٍ)'
                      : 'Link Live MT5 File from Laptop (5s Auto-Sync)'}
                  </div>
                  <p className="mt-1 leading-relaxed text-[#94A3B8]">
                    {isAr
                      ? 'اختر COMMODITIES_QUANT_DATA.json من مجلد MQL5\\Files واضبط Inp_DriveSyncSec = 5 في الإكسبرت.'
                      : 'Select COMMODITIES_QUANT_DATA.json from MQL5\\Files and set Inp_DriveSyncSec = 5 in your EA.'}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleLinkLocalMt5File}
                    className="inline-flex items-center gap-2 rounded-md border border-white/[0.16] bg-[#171E29] px-4 py-2 text-[13px] font-medium text-[#E6EDF3] transition-colors hover:border-white/[0.3] whitespace-nowrap shrink-0"
                  >
                    <FolderSync className="h-4 w-4 text-[#94A3B8]" />
                    <span>
                      {linkedFileHandle
                        ? isAr
                          ? 'تغيير الملف المربوط'
                          : 'Change Linked File'
                        : isAr
                          ? 'ربط ملف MT5 المحلي'
                          : 'Link Live MT5 File'}
                    </span>
                  </button>
                  {linkedFileHandle && (
                    <button
                      type="button"
                      onClick={() => {
                        setLinkedFileHandle(null);
                        setFeedback({
                          type: 'ok',
                          text: isAr
                            ? 'تم إيقاف المزامنة التلقائية للملف.'
                            : 'Stopped local file auto-sync.',
                        });
                      }}
                      className="rounded-md border border-white/[0.10] bg-[#11161E] px-3 py-2 text-[13px] text-[#94A3B8] hover:border-[#EF4444]/50 hover:text-[#EF4444] whitespace-nowrap shrink-0"
                    >
                      {isAr ? 'فصل' : 'Disconnect'}
                    </button>
                  )}
                </div>
              </div>
              {linkedFileHandle && (
                <div className="flex items-center justify-between border-t border-white/[0.06] pt-2.5 font-mono text-[13px] text-[#10B981]">
                  <span dir="ltr">SYNC ACTIVE · {linkedFileHandle.name}</span>
                  <span dir="ltr">5S POLLING</span>
                </div>
              )}
            </div>
          )}

          {activeIngestTab === 'webhook' && (
            <div className="space-y-2.5">
              <div className="text-[#94A3B8]">
                {isAr
                  ? 'نقطة استقبال POST مباشرة من الإكسبرت (للتشغيل المحلي أو الاستضافة العامة):'
                  : 'Direct MT5 POST endpoint (best on localhost or public deployment):'}
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <code
                  dir="ltr"
                  className="flex-1 overflow-x-auto rounded-md border border-white/[0.08] bg-[#11161E] px-3.5 py-2 font-mono text-[13px] text-[#E6EDF3]"
                >
                  POST {ingestEndpoint}
                </code>
                <button
                  type="button"
                  onClick={() => copyText('url', ingestEndpoint)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.14] bg-[#171E29] px-3.5 py-2 text-[13px] text-[#E6EDF3] hover:border-white/[0.28] whitespace-nowrap shrink-0"
                >
                  {copiedKey === 'url' ? (
                    <Check className="h-4 w-4 text-[#10B981]" />
                  ) : (
                    <Copy className="h-4 w-4 text-[#94A3B8]" />
                  )}
                  <span>{copiedKey === 'url' ? 'Copied' : 'Copy URL'}</span>
                </button>
              </div>
            </div>
          )}

          {activeIngestTab === 'url' && (
            <form onSubmit={handleUrlPull} className="flex flex-wrap items-center gap-2.5">
              <label htmlFor="mt5-url-input" className="sr-only">
                MT5 JSON Feed URL
              </label>
              <input
                id="mt5-url-input"
                type="url"
                dir="ltr"
                value={feedUrl}
                onChange={(e) => setFeedUrl(e.target.value)}
                placeholder="https://your-mt5-feed-host/COMMODITIES_QUANT_DATA.json"
                className="min-w-[240px] flex-1 rounded-md border border-white/[0.10] bg-[#11161E] px-3.5 py-2 text-[13px] text-[#E6EDF3] placeholder:text-[#64748B]"
              />
              <button
                type="submit"
                disabled={busy}
                className="rounded-md border border-white/[0.14] bg-[#171E29] px-4 py-2 text-[13px] font-medium text-[#E6EDF3] hover:border-white/[0.28] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {copy.tabPullUrl}
              </button>
            </form>
          )}

          {activeIngestTab === 'upload' && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[#94A3B8]">
                {isAr
                  ? 'ارفع ملف لقطة MT5 بصيغة JSON لمزامنة اللجنة فوراً.'
                  : 'Upload a single MT5 JSON snapshot file to synchronize all committee agents.'}
              </p>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-md border border-white/[0.14] bg-[#171E29] px-4 py-2 text-[13px] font-medium text-[#E6EDF3] hover:border-white/[0.28] whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4 text-[#94A3B8]" />
                <span>{isAr ? 'اختيار ملف JSON' : 'Upload JSON File'}</span>
              </button>
            </div>
          )}

          {activeIngestTab === 'paste' && (
            <form onSubmit={handlePasteSubmit} className="space-y-3">
              <textarea
                rows={4}
                dir="ltr"
                value={pasteJson}
                onChange={(e) => setPasteJson(e.target.value)}
                placeholder='Paste full MT5 JSON payload starting with {"schema_version":"2.1",...}'
                className="w-full rounded-md border border-white/[0.10] bg-[#11161E] p-3 font-mono text-[13px] text-[#E6EDF3] placeholder:text-[#64748B]"
              />
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md border border-white/[0.16] bg-[#171E29] px-4 py-2 text-[13px] font-medium text-[#E6EDF3] hover:border-white/[0.3] disabled:opacity-50"
                >
                  {isAr ? 'مزامنة اللقطة' : 'Ingest Pasted Snapshot'}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* 2. MIDDLE ROW: Data Quality Gate + Economic Calendar */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Data Quality Gate (Big Score + Collapsible Severity Groups) */}
        <div className="rounded-lg border border-white/[0.07] bg-[#11161E] p-6 lg:col-span-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
            <div>
              <h3 className="text-[15px] font-semibold text-[#E6EDF3]">
                {isAr ? 'بوابة جودة البيانات والحداثة' : 'Data Quality & Freshness Gate'}
              </h3>
              <p className="mt-1 text-[13px] text-[#94A3B8]">
                {isAr
                  ? 'في الوضع المباشر الصارم، البيانات الأقدم من 15 دقيقة تفعّل حظر حارس المخاطر.'
                  : 'In Live Strict mode, snapshots older than 15m trigger a Risk Guardian Veto.'}
              </p>
            </div>

            <div className="text-end">
              <div dir="ltr" className={`font-mono text-4xl font-bold tabular-nums ${qualityScoreTone}`}>
                {audit.qualityScore}
                <span className="text-[15px] font-normal text-[#64748B]">/100</span>
              </div>
            </div>
          </div>

          {/* Freshness Mode Switch */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-[13px]">
            <span className="text-[#94A3B8]">
              {isAr ? 'وضع فحص التوقيت' : 'Freshness Enforcement'}
            </span>
            <div className="inline-flex items-center rounded-md bg-[#0B0F14] p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => onToggleFreshnessMode(true)}
                className={`rounded px-3 py-1 text-[13px] transition-colors whitespace-nowrap ${
                  treatAsHistoricalSnapshot
                    ? 'bg-[#171E29] font-medium text-[#E6EDF3]'
                    : 'text-[#64748B] hover:text-[#CBD5E1]'
                }`}
              >
                {copy.historicalMode}
              </button>
              <button
                type="button"
                onClick={() => onToggleFreshnessMode(false)}
                className={`rounded px-3 py-1 text-[13px] transition-colors whitespace-nowrap ${
                  !treatAsHistoricalSnapshot
                    ? 'bg-[#171E29] font-medium text-[#E6EDF3]'
                    : 'text-[#64748B] hover:text-[#CBD5E1]'
                }`}
              >
                {copy.liveMode}
              </button>
            </div>
          </div>

          {/* Collapsible Warning Groups (Critical / Warning / Info) */}
          <div className="mt-5 space-y-2.5">
            {audit.warnings.length === 0 ? (
              <div className="rounded-md bg-[#0B0F14]/60 px-4 py-3 text-[13px] text-[#10B981]">
                {copy.noQualityIssues}
              </div>
            ) : (
              (
                [
                  {
                    key: 'CRITICAL' as const,
                    label: copy.severityCritical,
                    tone: 'text-[#EF4444]',
                    dot: 'bg-[#EF4444]',
                  },
                  {
                    key: 'WARNING' as const,
                    label: copy.severityWarning,
                    tone: 'text-[#F59E0B]',
                    dot: 'bg-[#F59E0B]',
                  },
                  {
                    key: 'INFO' as const,
                    label: copy.severityInfo,
                    tone: 'text-[#94A3B8]',
                    dot: 'bg-[#64748B]',
                  },
                ] as const
              )
                .filter((g) => groupedWarnings[g.key].length > 0)
                .map((group) => {
                  const items = groupedWarnings[group.key];
                  const isOpen = openSeverities[group.key];
                  return (
                    <div
                      key={group.key}
                      className="overflow-hidden rounded-md border border-white/[0.06] bg-[#0B0F14]/60"
                    >
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setOpenSeverities((prev) => ({ ...prev, [group.key]: !prev[group.key] }))
                        }
                        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-[13px] transition-colors hover:bg-[#171E29]/50"
                      >
                        <span className="inline-flex items-center gap-2 font-medium">
                          <span className={`h-2 w-2 rounded-full ${group.dot}`} />
                          <span className={group.tone}>{group.label}</span>
                          <span dir="ltr" className="font-mono text-[#64748B] tabular-nums">
                            ({items.length})
                          </span>
                        </span>
                        <ChevronDown
                          className={`h-4 w-4 text-[#64748B] transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <ul className="space-y-1.5 border-t border-white/[0.06] px-3.5 py-2.5 text-[13px] text-[#CBD5E1]">
                          {items.map((w, idx) => (
                            <li key={`${w.code}-${idx}`}>• {w.message}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })
            )}
          </div>

          <div dir="ltr" className="mt-4 font-mono text-[13px] text-[#64748B] tabular-nums">
            Last Synced: {new Date(lastIngestedAt).toLocaleString()}
          </div>
        </div>

        {/* Economic Calendar (Sorted soonest-first, Add form hidden behind + Add Event) */}
        <div className="rounded-lg border border-white/[0.07] bg-[#11161E] p-6 lg:col-span-6">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.07] pb-4">
            <div>
              <h3 className="text-[15px] font-semibold text-[#E6EDF3]">
                {isAr ? 'الأجندة الاقتصادية' : 'Economic Calendar & Macro Catalysts'}
              </h3>
              <p className="mt-1 text-[13px] text-[#94A3B8]">
                {isAr
                  ? 'الأحداث عالية التأثير خلال 45 دقيقة تفعّل حماية حارس المخاطر تلقائياً.'
                  : 'Active HIGH-impact events within 45m automatically activate Risk Guardian protection.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowAddEventForm((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-[#171E29] px-3 py-1.5 text-[13px] font-medium text-[#E6EDF3] transition-colors hover:border-white/[0.25] whitespace-nowrap shrink-0"
            >
              {showAddEventForm ? (
                <span>{copy.hideForm}</span>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5 text-[#94A3B8]" />
                  <span>{copy.addEventBtn.replace(/^\+\s*/, '')}</span>
                </>
              )}
            </button>
          </div>

          {/* Collapsible Add Event Form */}
          {showAddEventForm && (
            <form
              onSubmit={handleAddEvent}
              className="mt-4 grid grid-cols-1 gap-2.5 rounded-md bg-[#0B0F14]/70 p-3.5 sm:grid-cols-12"
            >
              <input
                type="text"
                value={evtTitle}
                onChange={(e) => setEvtTitle(e.target.value)}
                placeholder={isAr ? 'اسم الحدث (مثل: US NFP)' : 'Event (e.g. US NFP Payrolls)'}
                aria-label="Economic event title"
                className="rounded-md border border-white/[0.10] bg-[#11161E] px-3 py-2 text-[13px] text-[#E6EDF3] placeholder:text-[#64748B] sm:col-span-6"
                required
              />
              <select
                value={evtImpact}
                onChange={(e) => setEvtImpact(e.target.value as EconomicEvent['impact'])}
                aria-label="Event impact"
                className="rounded-md border border-white/[0.10] bg-[#11161E] px-2.5 py-2 text-[13px] text-[#E6EDF3] sm:col-span-2"
              >
                <option value="HIGH">HIGH</option>
                <option value="MEDIUM">MED</option>
                <option value="LOW">LOW</option>
              </select>
              <input
                type="number"
                min={0}
                value={evtMinutes}
                onChange={(e) => setEvtMinutes(e.target.value)}
                aria-label="Minutes until event"
                title="Minutes until event"
                className="rounded-md border border-white/[0.10] bg-[#11161E] px-2.5 py-2 font-mono text-[13px] text-[#E6EDF3] tabular-nums sm:col-span-2"
              />
              <button
                type="submit"
                className="rounded-md border border-white/[0.20] bg-[#E6EDF3] px-3 py-2 text-[13px] font-semibold text-[#0B0F14] transition-colors hover:bg-white sm:col-span-2"
              >
                {isAr ? 'حفظ' : 'Add'}
              </button>
            </form>
          )}

          {/* Compact Sorted Event List */}
          {sortedCalendar.length === 0 ? (
            <div className="mt-4 rounded-md bg-[#0B0F14]/60 p-6 text-center text-[13px] text-[#94A3B8]">
              {copy.emptyCalendar}
            </div>
          ) : (
            <div className="mt-4 divide-y divide-white/[0.06]">
              {sortedCalendar.map((evt) => (
                <div
                  key={evt.id}
                  className="flex items-center justify-between gap-3 py-2.5 text-[13px]"
                >
                  <label className="flex min-w-0 cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={evt.active}
                      onChange={(e) => onToggleCalendarEvent(evt.id, e.target.checked)}
                      className="accent-[#10B981]"
                    />
                    <span
                      className={`truncate ${
                        evt.active ? 'text-[#E6EDF3]' : 'text-[#64748B] line-through'
                      }`}
                    >
                      {evt.title}
                    </span>
                  </label>
                  <div className="flex shrink-0 items-center gap-3 font-mono text-[13px] tabular-nums">
                    <span
                      className={
                        evt.impact === 'HIGH'
                          ? 'text-[#EF4444]'
                          : evt.impact === 'MEDIUM'
                            ? 'text-[#F59E0B]'
                            : 'text-[#94A3B8]'
                      }
                    >
                      {evt.impact}
                    </span>
                    <span dir="ltr" className="text-[#94A3B8]">
                      T-{evt.minutesUntil}m
                    </span>
                    <button
                      type="button"
                      onClick={() => onDeleteCalendarEvent(evt.id)}
                      aria-label={`Delete ${evt.title}`}
                      className="text-[#64748B] transition-colors hover:text-[#EF4444]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* 3. BOTTOM ROW: Clean 4-Card Market Snapshot (Gray Labels, Prominent Mono Values, No Heavy Borders) */}
      <section className="rounded-lg border border-white/[0.07] bg-[#11161E] p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4">
          <h3 className="text-[15px] font-semibold text-[#E6EDF3]">
            {isAr ? `لقطة السوق المتزامنة · ${symbol}` : `Synchronized Market Snapshot · ${symbol}`}
          </h3>
          <span dir="ltr" className="font-mono text-[13px] text-[#94A3B8] tabular-nums">
            DXY {payload.intermarket.dxy_price} ({payload.intermarket.dxy_change_pct}%) · XAU/XAG{' '}
            {payload.intermarket.xau_xag_ratio}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4 text-[13px]">
          {/* Card 1 */}
          <div className="space-y-2 rounded-lg bg-[#171E29]/65 p-4">
            <div className="text-[13px] font-semibold text-[#E6EDF3]">Quant Regime & ATR</div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">Regime</span>
              <span className="font-mono text-[#E6EDF3]">{commodity.quant_regime?.detected_regime ?? 'N/A'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">Hurst M15 / H1</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {commodity.quant_regime?.hurst_m15 ?? 'N/A'} / {commodity.quant_regime?.hurst_h1 ?? 'N/A'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">ATR M5 / M15</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.quant_regime?.atr_14?.M5, digits)} / {fmtNum(commodity.quant_regime?.atr_14?.M15, digits)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">ATR H1 / D1</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.quant_regime?.atr_14?.H1, digits)} / {fmtNum(commodity.quant_regime?.atr_14?.D1, digits)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">ADR Exhaustion</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#F59E0B]">
                {fmtNum(commodity.quant_regime?.daily_range_exhaustion_pct, 1)}%
              </span>
            </div>
          </div>

          {/* Card 2 */}
          <div className="space-y-2 rounded-lg bg-[#171E29]/65 p-4">
            <div className="text-[13px] font-semibold text-[#E6EDF3]">Volume Profile & Flow</div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">POC Level</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.microstructure_volume?.poc_level, digits)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">VA Low / High</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.microstructure_volume?.va_low, digits)} / {fmtNum(commodity.microstructure_volume?.va_high, digits)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">Daily VWAP</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.microstructure_volume?.daily_vwap, digits)} ({commodity.microstructure_volume?.vwap_slope ?? 'N/A'})
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">Session CVD</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {commodity.microstructure_volume?.synthetic_cvd_session ?? 'N/A'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">RVOL M15 / DOM</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {commodity.microstructure_volume?.rvol_m15 ?? 'N/A'}x / {commodity.microstructure_volume?.dom_buy_pressure_pct ?? 'null'}
              </span>
            </div>
          </div>

          {/* Card 3 */}
          <div className="space-y-2 rounded-lg bg-[#171E29]/65 p-4">
            <div className="text-[13px] font-semibold text-[#E6EDF3]">SMC Structure (H1 / M15)</div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">H1 Bias</span>
              <span className="font-mono text-[#E6EDF3]">{commodity.smc_structure?.macro?.trend_bias ?? 'N/A'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">H1 BOS / CHoCH</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.smc_structure?.macro?.bos_level, digits)} / {fmtNum(commodity.smc_structure?.macro?.choch_level, digits)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">M15 Bias</span>
              <span className="font-mono text-[#E6EDF3]">{commodity.smc_structure?.micro?.trend_bias ?? 'N/A'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">M15 BOS / CHoCH</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.smc_structure?.micro?.bos_level, digits)} / {fmtNum(commodity.smc_structure?.micro?.choch_level, digits)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">RSI M15 / H1</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {commodity.indicators?.rsi14_m15 ?? 'N/A'} / {commodity.indicators?.rsi14_h1 ?? 'N/A'}
              </span>
            </div>
          </div>

          {/* Card 4 */}
          <div className="space-y-2 rounded-lg bg-[#171E29]/65 p-4">
            <div className="text-[13px] font-semibold text-[#E6EDF3]">Liquidity Pools</div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">PDH / PDL</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.liquidity_pools?.pdh?.price, digits)} / {fmtNum(commodity.liquidity_pools?.pdl?.price, digits)}
                {commodity.liquidity_pools?.pdl?.swept ? '*' : ''}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">PWH / PWL</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.liquidity_pools?.pwh?.price, digits)} / {fmtNum(commodity.liquidity_pools?.pwl?.price, digits)}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">London H / L</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.liquidity_pools?.london_high?.price, digits)} / {fmtNum(commodity.liquidity_pools?.london_low?.price, digits)}
                {commodity.liquidity_pools?.london_low?.swept ? '*' : ''}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">Asian H / L</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {fmtNum(commodity.liquidity_pools?.asian_high?.price, digits)} / {fmtNum(commodity.liquidity_pools?.asian_low?.price, digits)}
                {commodity.liquidity_pools?.asian_low?.swept ? '*' : ''}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[#94A3B8]">Futures Basis</span>
              <span dir="ltr" className="font-mono tabular-nums text-[#E6EDF3]">
                {typeof commodity.basis?.basis_spread_usd === 'number'
                  ? `$${fmtNum(commodity.basis.basis_spread_usd, 2)}`
                  : 'N/A'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* MQL5 EA Setup Side Drawer (Hidden from main page by default) */}
      {eaDrawerOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label={copy.eaDrawerTitle}
          onClick={(e) => {
            if (e.target === e.currentTarget) setEaDrawerOpen(false);
          }}
        >
          <div className="flex h-full w-full max-w-2xl flex-col border-s border-white/[0.08] bg-[#0B0F14] text-[#E6EDF3]">
            <div className="flex items-center justify-between gap-4 border-b border-white/[0.07] bg-[#11161E] px-6 py-4">
              <div>
                <h2 className="text-[15px] font-semibold text-[#E6EDF3]">{copy.eaDrawerTitle}</h2>
                <p className="mt-0.5 text-[13px] text-[#94A3B8]">{copy.eaDrawerSub}</p>
              </div>
              <button
                type="button"
                onClick={() => setEaDrawerOpen(false)}
                aria-label={copy.close}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.12] bg-[#171E29] text-[#94A3B8] hover:border-white/[0.25] hover:text-[#E6EDF3]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-6 text-[13px]">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#11161E] p-4">
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium text-[#E6EDF3]">
                    {isAr ? 'رابط Webhook' : 'Webhook Endpoint'}
                  </div>
                  <code dir="ltr" className="mt-1 block truncate font-mono text-[13px] text-[#94A3B8]">
                    {ingestEndpoint}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => copyText('drawer-url', ingestEndpoint)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.14] bg-[#171E29] px-3 py-1.5 text-[13px] text-[#E6EDF3] hover:border-white/[0.28] shrink-0"
                >
                  {copiedKey === 'drawer-url' ? (
                    <Check className="h-4 w-4 text-[#10B981]" />
                  ) : (
                    <Copy className="h-4 w-4 text-[#94A3B8]" />
                  )}
                  <span>{copiedKey === 'drawer-url' ? 'Copied' : 'Copy URL'}</span>
                </button>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#E6EDF3]">MQL5 WebRequest Snippet</span>
                  <button
                    type="button"
                    onClick={() => copyText('mql5', mql5Snippet)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.14] bg-[#171E29] px-3.5 py-1.5 text-[13px] font-medium text-[#E6EDF3] hover:border-white/[0.28]"
                  >
                    {copiedKey === 'mql5' ? (
                      <Check className="h-4 w-4 text-[#10B981]" />
                    ) : (
                      <Copy className="h-4 w-4 text-[#94A3B8]" />
                    )}
                    <span>{copiedKey === 'mql5' ? 'Copied MQL5' : 'Copy MQL5'}</span>
                  </button>
                </div>

                <pre
                  dir="ltr"
                  className="overflow-x-auto rounded-lg border border-white/[0.07] bg-[#11161E] p-4 font-mono text-[13px] leading-relaxed text-[#CBD5E1]"
                >
                  {mql5Snippet}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
