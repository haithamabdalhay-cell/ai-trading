import React, { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, Save } from 'lucide-react';
import type { LanguageCode } from '../engine/types';

interface AlertSettings {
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

interface AlertHistoryEntry {
  id: string;
  timestamp: string;
  symbol: string;
  signal: string;
  dedupKey: string;
  sent: boolean;
  reason: string;
  dataAgeMinutes: number | null;
}

interface TelegramAlertsPanelProps {
  language: LanguageCode;
}

export const TelegramAlertsPanel: React.FC<TelegramAlertsPanelProps> = ({ language }) => {
  const isAr = language === 'ar';
  const [settings, setSettings] = useState<AlertSettings | null>(null);
  const [symbolsInput, setSymbolsInput] = useState('XAUUSD');
  const [history, setHistory] = useState<AlertHistoryEntry[]>([]);
  const [configured, setConfigured] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusNote, setStatusNote] = useState<string | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/alerts/settings');
      if (!res.ok) return;
      const data = (await res.json()) as {
        settings: AlertSettings;
        history: AlertHistoryEntry[];
        telegramConfigured: boolean;
      };
      setSettings(data.settings);
      setSymbolsInput(data.settings.symbols.join(', '));
      setHistory(data.history ?? []);
      setConfigured(Boolean(data.telegramConfigured));
    } catch {
      // Handled gracefully
    }
  }, []);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    setStatusNote(null);
    try {
      const symbols = symbolsInput
        .split(',')
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean);
      const res = await fetch('/api/alerts/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...settings, symbols }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setSettings(data.settings);
      setHistory(data.history ?? []);
      setStatusNote(isAr ? 'تم حفظ إعدادات التنبيهات.' : 'Alert settings saved.');
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  if (!settings) return null;

  return (
    <section className="rounded-lg border border-white/[0.07] bg-[#11161E] p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
        <div className="flex items-center gap-2.5">
          {settings.enabled ? (
            <Bell className="h-4 w-4 text-[#D4A843]" />
          ) : (
            <BellOff className="h-4 w-4 text-[#64748B]" />
          )}
          <div>
            <h2 className="text-[15px] font-semibold text-[#E6EDF3]">
              {isAr ? 'إعدادات تنبيهات تلغرام (من السيرفر فقط)' : 'Telegram Alerts Settings (Server-Side Only)'}
            </h2>
            <p className="text-[12.5px] text-[#94A3B8]">
              {configured
                ? isAr
                  ? 'بيانات البوت مهيأة على السيرفر · لا يتم الإرسال إلا عند تحقق حداثة MT5 وشروطك وحارس المخاطر'
                  : 'Bot credentials configured on server · Fires only when MT5 freshness, numeric rules, and Risk Guardian all pass'
                : isAr
                  ? 'أضف TELEGRAM_BOT_TOKEN وTELEGRAM_CHAT_ID في ملف .env على السيرفر لتفعيل الإرسال'
                  : 'Configure TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in server .env to enable delivery'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={settings.enabled}
            onClick={() => setSettings({ ...settings, enabled: !settings.enabled })}
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[13px] font-medium transition-colors ${
              settings.enabled
                ? 'border-[#10B981]/40 bg-[#10B981]/10 text-[#10B981]'
                : 'border-white/[0.10] bg-[#0B0F14] text-[#94A3B8]'
            }`}
          >
            <span>{settings.enabled ? (isAr ? 'مفعّل' : 'Enabled') : isAr ? 'متوقف' : 'Disabled'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#D4A843] px-3.5 py-1.5 text-[13px] font-semibold text-[#0B0F14] hover:bg-[#E2BA5A] disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{isAr ? 'حفظ' : 'Save'}</span>
          </button>
        </div>
      </div>

      {statusNote && (
        <div className="mb-4 rounded border border-white/[0.08] bg-[#0B0F14] px-3 py-2 text-[12.5px] text-[#CBD5E1]">
          {statusNote}
        </div>
      )}

      {/* Numeric Condition Grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#94A3B8]">{isAr ? 'الرموز (مفصولة بفاصلة)' : 'Symbols (comma-separated)'}</span>
          <input
            type="text"
            value={symbolsInput}
            onChange={(e) => setSymbolsInput(e.target.value)}
            className="mt-1 w-full rounded border border-white/[0.10] bg-[#11161E] px-2.5 py-1.5 font-mono text-[13px] text-[#E6EDF3]"
          />
        </label>

        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#94A3B8]">{isAr ? 'ساعات UTC (من - إلى)' : 'UTC Hours (Start - End)'}</span>
          <div className="mt-1 flex items-center gap-2" dir="ltr">
            <input
              type="number"
              min={0}
              max={23}
              value={settings.allowedUtcHours.start}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  allowedUtcHours: { ...settings.allowedUtcHours, start: Number(e.target.value) },
                })
              }
              className="w-1/2 rounded border border-white/[0.10] bg-[#11161E] px-2 py-1.5 font-mono text-[13px] text-[#E6EDF3]"
            />
            <input
              type="number"
              min={0}
              max={23}
              value={settings.allowedUtcHours.end}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  allowedUtcHours: { ...settings.allowedUtcHours, end: Number(e.target.value) },
                })
              }
              className="w-1/2 rounded border border-white/[0.10] bg-[#11161E] px-2 py-1.5 font-mono text-[13px] text-[#E6EDF3]"
            />
          </div>
        </label>

        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#94A3B8]">{isAr ? 'الحد الأدنى للسيولة RVOL' : 'Min Liquidity (RVOL)'}</span>
          <input
            type="number"
            step="0.1"
            min={0}
            value={settings.minRvol}
            onChange={(e) => setSettings({ ...settings, minRvol: Number(e.target.value) })}
            className="mt-1 w-full rounded border border-white/[0.10] bg-[#11161E] px-2.5 py-1.5 font-mono text-[13px] text-[#E6EDF3]"
          />
        </label>

        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#94A3B8]">{isAr ? 'الحد الأدنى للتذبذب ATR(M15)' : 'Min Volatility ATR(M15)'}</span>
          <input
            type="number"
            step="0.1"
            min={0}
            value={settings.minAtrM15}
            onChange={(e) => setSettings({ ...settings, minAtrM15: Number(e.target.value) })}
            className="mt-1 w-full rounded border border-white/[0.10] bg-[#11161E] px-2.5 py-1.5 font-mono text-[13px] text-[#E6EDF3]"
          />
        </label>

        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#94A3B8]">{isAr ? 'أقصى استهلاك يومي ADR %' : 'Max ADR Exhaustion %'}</span>
          <input
            type="number"
            min={10}
            max={200}
            value={settings.maxAdrExhaustionPct}
            onChange={(e) => setSettings({ ...settings, maxAdrExhaustionPct: Number(e.target.value) })}
            className="mt-1 w-full rounded border border-white/[0.10] bg-[#11161E] px-2.5 py-1.5 font-mono text-[13px] text-[#E6EDF3]"
          />
        </label>

        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#94A3B8]">{isAr ? 'أقصى سبريد (نقطة)' : 'Max Spread (pts)'}</span>
          <input
            type="number"
            min={1}
            value={settings.maxSpreadPoints}
            onChange={(e) => setSettings({ ...settings, maxSpreadPoints: Number(e.target.value) })}
            className="mt-1 w-full rounded border border-white/[0.10] bg-[#11161E] px-2.5 py-1.5 font-mono text-[13px] text-[#E6EDF3]"
          />
        </label>

        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#94A3B8]">{isAr ? 'أقصى عمر لبيانات MT5 (دقيقة)' : 'Max MT5 Data Age (min)'}</span>
          <input
            type="number"
            min={1}
            value={settings.maxDataAgeMinutes}
            onChange={(e) => setSettings({ ...settings, maxDataAgeMinutes: Number(e.target.value) })}
            className="mt-1 w-full rounded border border-white/[0.10] bg-[#11161E] px-2.5 py-1.5 font-mono text-[13px] text-[#E6EDF3]"
          />
        </label>

        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#94A3B8]">{isAr ? 'نافذة التهدئة لمنع التكرار (دقيقة)' : 'Dedup Cooldown (min)'}</span>
          <input
            type="number"
            min={1}
            value={settings.cooldownMinutes}
            onChange={(e) => setSettings({ ...settings, cooldownMinutes: Number(e.target.value) })}
            className="mt-1 w-full rounded border border-white/[0.10] bg-[#11161E] px-2.5 py-1.5 font-mono text-[13px] text-[#E6EDF3]"
          />
        </label>
      </div>

      {/* Recent Alert History */}
      {history.length > 0 && (
        <div className="mt-4 border-t border-white/[0.06] pt-3">
          <div className="mb-2 text-[12.5px] font-medium text-[#94A3B8]">
            {isAr ? 'آخر محاولات التنبيه' : 'Recent Alert Evaluations'}
          </div>
          <div className="max-h-40 space-y-1.5 overflow-auto text-[12px]">
            {history.slice(0, 8).map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded bg-[#0B0F14]/60 px-3 py-1.5"
              >
                <div className="flex items-center gap-2 font-mono">
                  <span className={item.sent ? 'text-[#10B981]' : 'text-[#F59E0B]'}>
                    {item.sent ? (isAr ? 'أُرسل' : 'SENT') : isAr ? 'محجوب' : 'SKIPPED'}
                  </span>
                  <span className="text-[#E6EDF3]">{item.dedupKey}</span>
                </div>
                <span className="text-[#94A3B8]">{item.reason}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
