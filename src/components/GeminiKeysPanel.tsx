import React, { useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Save, Trash2 } from 'lucide-react';
import type { LanguageCode } from '../engine/types';

export const USER_GEMINI_KEYS_STORAGE = 'aurum.userGeminiKeys.v1';

export interface StoredGeminiKeys {
  primary: string;
  backup: string;
}

export function readStoredGeminiKeys(): StoredGeminiKeys {
  try {
    const raw = window.localStorage.getItem(USER_GEMINI_KEYS_STORAGE);
    if (!raw) return { primary: '', backup: '' };
    const parsed = JSON.parse(raw) as Partial<StoredGeminiKeys>;
    return {
      primary: typeof parsed.primary === 'string' ? parsed.primary.trim() : '',
      backup: typeof parsed.backup === 'string' ? parsed.backup.trim() : '',
    };
  } catch {
    return { primary: '', backup: '' };
  }
}

interface GeminiKeysPanelProps {
  language: LanguageCode;
  serverGeminiHealthy?: boolean;
  serverGeminiReason?: string;
}

export const GeminiKeysPanel: React.FC<GeminiKeysPanelProps> = ({
  language,
  serverGeminiHealthy,
  serverGeminiReason,
}) => {
  const isAr = language === 'ar';
  const [primary, setPrimary] = useState('');
  const [backup, setBackup] = useState('');
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    const existing = readStoredGeminiKeys();
    setPrimary(existing.primary);
    setBackup(existing.backup);
  }, []);

  const handleSave = () => {
    const p = primary.trim();
    const b = backup.trim();
    if (!p && !b) {
      setFeedback({
        ok: false,
        msg: isAr
          ? 'أدخل مفتاح Google API الأساسي أولاً (أو اترك الحقول فارغة لاستخدام مفتاح Railway على السيرفر).'
          : 'Enter a primary Google API key first (or leave blank to use the Railway server key).',
      });
      return;
    }
    try {
      window.localStorage.setItem(USER_GEMINI_KEYS_STORAGE, JSON.stringify({ primary: p, backup: b }));
      setFeedback({
        ok: true,
        msg: isAr
          ? 'تم حفظ المفاتيح محلياً في هذا المتصفح. ستُستخدم مع التبديل التلقائي للاحتياطي عند نفاد الحصة.'
          : 'Keys saved locally in this browser with automatic backup failover on quota limits.',
      });
    } catch {
      setFeedback({
        ok: false,
        msg: isAr ? 'تعذر الحفظ في المتصفح.' : 'Could not save to browser storage.',
      });
    }
  };

  const handleClear = () => {
    try {
      window.localStorage.removeItem(USER_GEMINI_KEYS_STORAGE);
    } catch {
      // Ignore storage error
    }
    setPrimary('');
    setBackup('');
    setFeedback({
      ok: true,
      msg: isAr
        ? 'تم حذف المفاتيح المحلية — سيعتمد النظام تلقائياً على مفتاح Gemini المهيأ في Railway.'
        : 'Local keys cleared — system will automatically use the Gemini key configured on Railway.',
    });
  };

  return (
    <section className="rounded-lg border border-white/[0.07] bg-[#11161E] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4">
        <div className="flex items-center gap-2.5">
          <KeyRound className="h-4 w-4 text-[#D4A843]" />
          <div>
            <h2 className="text-[15px] font-semibold text-[#E6EDF3]">
              {isAr ? 'إعدادات مفاتيح Google Gemini API (الأساسي والاحتياطي)' : 'Google Gemini API Keys (Primary & Backup)'}
            </h2>
            <p className="text-[12.5px] text-[#94A3B8]">
              {isAr
                ? 'إذا كان GEMINI_API_KEY مضافاً في Railway سيعمل التحليل تلقائياً من السيرفر. يمكنك اختيارياً حفظ مفاتيح بديلة محلياً هنا.'
                : 'When GEMINI_API_KEY is configured in Railway, analysis runs from the server automatically. Optional local override keys can be saved below.'}
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[12px] font-medium ${
            serverGeminiHealthy
              ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]'
              : 'border-white/[0.12] bg-[#0B0F14] text-[#94A3B8]'
          }`}
        >
          <CheckCircle2 className="h-3.5 w-3.5" />
          <span>
            {serverGeminiHealthy
              ? isAr
                ? 'مفتاح السيرفر (Railway) مفعّل'
                : 'Railway Server Key Active'
              : serverGeminiReason || (isAr ? 'مفتاح السيرفر غير مهيأ' : 'Server Key Not Configured')}
          </span>
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#CBD5E1]">
            {isAr ? 'مفتاح Google API الأساسي (اختياري للتجاوز المحلي)' : 'Primary Google API Key (Optional Local Override)'}
          </span>
          <input
            type="password"
            autoComplete="off"
            dir="ltr"
            placeholder="AIza…"
            value={primary}
            onChange={(e) => setPrimary(e.target.value)}
            className="mt-1.5 w-full rounded border border-white/[0.12] bg-[#11161E] px-3 py-2 font-mono text-[13px] text-[#E6EDF3] placeholder:text-[#64748B] focus:border-[#D4A843] focus:outline-none"
          />
        </label>

        <label className="block rounded-md border border-white/[0.06] bg-[#0B0F14]/70 p-3">
          <span className="text-[12px] text-[#CBD5E1]">
            {isAr ? 'مفتاح احتياطي (اختياري — عند نفاد الحصة)' : 'Backup Key (Optional — Quota Failover)'}
          </span>
          <input
            type="password"
            autoComplete="off"
            dir="ltr"
            placeholder="AIza…"
            value={backup}
            onChange={(e) => setBackup(e.target.value)}
            className="mt-1.5 w-full rounded border border-white/[0.12] bg-[#11161E] px-3 py-2 font-mono text-[13px] text-[#E6EDF3] placeholder:text-[#64748B] focus:border-[#D4A843] focus:outline-none"
          />
        </label>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[12px] text-[#64748B]">
          {isAr
            ? 'لا تستخدم جهازاً مشتركاً لحفظ المفاتيح محلياً، ويُفضّل ضبط GEMINI_API_KEY وAPI2_API_KEY في Railway.'
            : 'Avoid saving keys on shared devices; configuring GEMINI_API_KEY and API2_API_KEY in Railway is recommended.'}
        </p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#D4A843] px-3.5 py-1.5 text-[12.5px] font-semibold text-[#0B0F14] hover:bg-[#E2BA5A]"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{isAr ? 'حفظ المفاتيح' : 'Save Keys'}</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-[#0B0F14] px-3.5 py-1.5 text-[12.5px] font-medium text-[#CBD5E1] hover:border-[#EF4444]/40 hover:text-[#EF4444]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            <span>{isAr ? 'حذف المفاتيح' : 'Delete Keys'}</span>
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`mt-3 rounded border px-3 py-2 text-[12.5px] ${
            feedback.ok
              ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]'
              : 'border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]'
          }`}
        >
          {feedback.msg}
        </div>
      )}
    </section>
  );
};
