import React, { useMemo, useState } from 'react';
import { Check, Copy, Send, X } from 'lucide-react';
import { buildTelegramSummary } from '../engine/telegramSummary';
import type { CommitteeRunRecord, LanguageCode } from '../engine/types';

interface TelegramSummaryActionsProps {
  run: CommitteeRunRecord;
  language: LanguageCode;
}

export const TelegramSummaryActions: React.FC<TelegramSummaryActionsProps> = ({ run, language }) => {
  const isAr = language === 'ar';
  const [summaryLang, setSummaryLang] = useState<LanguageCode>(language);
  const [copied, setCopied] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendFeedback, setSendFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  const summaryText = useMemo(
    () => buildTelegramSummary(run, summaryLang),
    [run, summaryLang],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback copy via temporary textarea
      const ta = document.createElement('textarea');
      ta.value = summaryText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleConfirmSend = async () => {
    setSending(true);
    setSendFeedback(null);
    try {
      const res = await fetch('/api/telegram/send-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed: true, text: summaryText }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setSendFeedback({
        ok: true,
        msg: isAr ? 'تم إرسال الملخص إلى تلغرام بنجاح.' : 'Summary sent to Telegram successfully.',
      });
      window.setTimeout(() => {
        setConfirmOpen(false);
        setSendFeedback(null);
      }, 1400);
    } catch (err) {
      setSendFeedback({
        ok: false,
        msg: err instanceof Error ? err.message : 'Failed to send to Telegram',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {/* Language switcher for the summary itself (AR / EN) */}
        <div className="inline-flex rounded-md border border-white/[0.10] bg-[#0B0F14] p-0.5 text-[11.5px] font-mono">
          {(['ar', 'en'] as const).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setSummaryLang(l)}
              className={`rounded px-1.5 py-0.5 uppercase transition-colors ${
                summaryLang === l ? 'bg-[#171E29] text-[#E6EDF3]' : 'text-[#64748B] hover:text-[#CBD5E1]'
              }`}
            >
              {l}
            </button>
          ))}
        </div>

        {/* One-Click Copy Button */}
        <button
          type="button"
          data-testid="copy-telegram-summary-btn"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-[#0B0F14] px-3 py-1.5 text-[12.5px] font-medium text-[#E6EDF3] transition-colors hover:border-white/[0.25] hover:bg-[#171E29] whitespace-nowrap"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[#10B981]" /> : <Copy className="h-3.5 w-3.5 text-[#94A3B8]" />}
          <span>
            {copied
              ? isAr
                ? 'تم النسخ'
                : 'Copied'
              : isAr
                ? 'نسخ ملخص تلغرام'
                : 'Copy Telegram Summary'}
          </span>
        </button>

        {/* Separate Direct Send Button (opens confirmation modal) */}
        <button
          type="button"
          data-testid="send-telegram-summary-btn"
          onClick={() => {
            setSendFeedback(null);
            setConfirmOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-[#D4A843]/35 bg-[#D4A843]/10 px-3 py-1.5 text-[12.5px] font-medium text-[#D4A843] transition-colors hover:bg-[#D4A843]/20 whitespace-nowrap"
        >
          <Send className="h-3.5 w-3.5" />
          <span>{isAr ? 'إرسال لتلغرام' : 'Send to Telegram'}</span>
        </button>
      </div>

      {/* Confirmation Modal for Direct Send */}
      {confirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'تأكيد إرسال ملخص تلغرام' : 'Confirm Telegram Summary Send'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-lg rounded-lg border border-white/[0.12] bg-[#11161E] p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
              <h3 className="text-[15px] font-semibold text-[#E6EDF3]">
                {isAr ? 'تأكيد الإرسال المباشر إلى تلغرام' : 'Confirm Direct Send to Telegram'}
              </h3>
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="rounded p-1 text-[#94A3B8] hover:text-[#E6EDF3]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-[12.5px] text-[#94A3B8]">
              {isAr
                ? 'راجع النص التالي قبل إرساله إلى محادثة تلغرام المربوطة بالسيرفر:'
                : 'Review the exact message below before sending it to your configured Telegram chat:'}
            </p>

            <pre
              dir={summaryLang === 'ar' ? 'rtl' : 'ltr'}
              className="mt-3 max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-white/[0.08] bg-[#0B0F14] p-3.5 font-sans text-[13px] leading-relaxed text-[#E6EDF3]"
            >
              {summaryText}
            </pre>

            {sendFeedback && (
              <div
                className={`mt-3 rounded border px-3 py-2 text-[12.5px] ${
                  sendFeedback.ok
                    ? 'border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]'
                    : 'border-[#EF4444]/35 bg-[#EF4444]/10 text-[#EF4444]'
                }`}
              >
                {sendFeedback.msg}
              </div>
            )}

            <div className="mt-4 flex items-center justify-end gap-2.5 border-t border-white/[0.08] pt-3">
              <button
                type="button"
                onClick={() => setConfirmOpen(false)}
                className="rounded-md border border-white/[0.12] bg-[#0B0F14] px-3.5 py-1.5 text-[13px] text-[#CBD5E1] hover:text-[#E6EDF3]"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmSend()}
                disabled={sending}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#D4A843] px-4 py-1.5 text-[13px] font-semibold text-[#0B0F14] hover:bg-[#E2BA5A] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>{sending ? (isAr ? 'جاري الإرسال...' : 'Sending...') : isAr ? 'تأكيد الإرسال' : 'Confirm Send'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
