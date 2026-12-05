import React, { useMemo, useState } from 'react';
import { AlertTriangle, Calendar, Check, Copy, FileText } from 'lucide-react';
import { extractValidatedAnalysisLevels } from '../engine/chartLevels';
import type { CommitteeRunRecord, EconomicEvent, LanguageCode } from '../engine/types';

interface InlineMarketReportCardProps {
  run: CommitteeRunRecord;
  calendar: EconomicEvent[];
  language: LanguageCode;
}

function buildInlineFullReport(run: CommitteeRunRecord, calendar: EconomicEvent[], lang: LanguageCode): {
  fullReport: string;
  recommendationOnly: string;
} {
  const isAr = lang === 'ar';
  const na = isAr ? 'غير متوفر' : 'Not available';
  const activeEvents = calendar.filter((e) => e.active);
  const levelsEval = extractValidatedAnalysisLevels(run, run.symbol, run.timeframe, {
    maxAgeMinutes: Number.POSITIVE_INFINITY,
  });
  const hasLevels =
    (run.finalDecision.status === 'BUY' || run.finalDecision.status === 'SELL') &&
    levelsEval.status === 'VALID' &&
    levelsEval.levels.length > 0;

  const entry = levelsEval.levels.find((l) => l.kind === 'ENTRY')?.price;
  const sl = levelsEval.levels.find((l) => l.kind === 'SL')?.price;
  const tps = levelsEval.levels.filter((l) => l.kind.startsWith('TP'));

  const modeLabel =
    run.mode === 'DEEP_ANALYSIS'
      ? isAr
        ? 'تحليل معمّق (Deep Analysis)'
        : 'Deep Analysis'
      : run.mode === 'HIGH_RISK'
        ? isAr
          ? 'مخاطر مرتفعة (High Risk)'
          : 'High Risk'
        : isAr
          ? 'عادي (Normal)'
          : 'Normal';

  const calendarSummary =
    activeEvents.length === 0
      ? isAr
        ? 'لا توجد أحداث تقويم نشطة مسجلة داخل التطبيق.'
        : 'No active calendar entries registered in the application.'
      : isAr
        ? `أحداث تقويم غير متحقق منها (إدخالات داخل التطبيق): ${activeEvents
            .map((e) => `${e.title} (${e.currency}/${e.impact} خلال ${e.minutesUntil}د)`)
            .join('، ')}`
        : `Unverified application calendar entries: ${activeEvents
            .map((e) => `${e.title} (${e.currency}/${e.impact} in ${e.minutesUntil}m)`)
            .join(', ')}`;

  const recommendationOnly = isAr
    ? [
        `القرار: ${run.finalDecision.status} · ${run.symbol} (${run.timeframe})`,
        `السبب: ${run.finalDecision.headline}`,
        hasLevels
          ? `الدخول: ${entry ?? na} | وقف الخسارة: ${sl ?? na} | الأهداف: ${tps.map((t) => t.price).join(' / ') || na}`
          : `المستويات: ${na}`,
        `ملاحظة المخاطر: ${run.riskGuardian.statusHeadline}`,
      ].join('\n')
    : [
        `Decision: ${run.finalDecision.status} · ${run.symbol} (${run.timeframe})`,
        `Reason: ${run.finalDecision.headline}`,
        hasLevels
          ? `Entry: ${entry ?? na} | SL: ${sl ?? na} | Targets: ${tps.map((t) => t.price).join(' / ') || na}`
          : `Levels: ${na}`,
        `Risk Note: ${run.riskGuardian.statusHeadline}`,
      ].join('\n');

  const fullReport = isAr
    ? [
        `تقرير تحليل السوق · ${run.symbol} (${run.timeframe})`,
        `النمط: ${modeLabel} | المصدر: ${run.source === 'GEMINI_AI' ? run.modelUsed : 'Quant Pre-Audit'}`,
        `وقت التحليل: ${run.createdAt} | السعر المرجعي: ${run.priceAtAnalysis} | عمر البيانات: ${run.dataAudit.ageMinutes ?? na} دقيقة`,
        '',
        `الخلاصة والقرار: ${run.finalDecision.status} — ${run.finalDecision.headline}`,
        run.finalDecision.explanation,
        '',
        `فرضية الصعود (${run.bullCase.evidenceStrength}/100): ${run.bullCase.thesis}`,
        `فرضية الهبوط (${run.bearCase.evidenceStrength}/100): ${run.bearCase.thesis}`,
        '',
        hasLevels
          ? `المستويات المعتمدة:\n- الدخول: ${entry ?? na}\n- وقف الخسارة: ${sl ?? na}\n- الأهداف: ${tps.map((t, i) => `TP${i + 1}: ${t.price}`).join(' | ') || na}`
          : `المستويات المعتمدة: ${na}`,
        '',
        `حارس المخاطر: ${run.riskGuardian.vetoTriggered ? 'Veto Active' : 'مسموح'} — ${run.riskGuardian.statusHeadline}`,
        `حالة التقويم: ${calendarSummary}`,
        '',
        'التوصية المختصرة:',
        recommendationOnly,
      ].join('\n')
    : [
        `Market Analysis Report · ${run.symbol} (${run.timeframe})`,
        `Mode: ${modeLabel} | Source: ${run.source === 'GEMINI_AI' ? run.modelUsed : 'Quant Pre-Audit'}`,
        `Analyzed At: ${run.createdAt} | Reference Price: ${run.priceAtAnalysis} | Data Age: ${run.dataAudit.ageMinutes ?? na} min`,
        '',
        `Verdict: ${run.finalDecision.status} — ${run.finalDecision.headline}`,
        run.finalDecision.explanation,
        '',
        `Bull Case (${run.bullCase.evidenceStrength}/100): ${run.bullCase.thesis}`,
        `Bear Case (${run.bearCase.evidenceStrength}/100): ${run.bearCase.thesis}`,
        '',
        hasLevels
          ? `Confirmed Levels:\n- Entry: ${entry ?? na}\n- Stop Loss: ${sl ?? na}\n- Targets: ${tps.map((t, i) => `TP${i + 1}: ${t.price}`).join(' | ') || na}`
          : `Confirmed Levels: ${na}`,
        '',
        `Risk Guardian: ${run.riskGuardian.vetoTriggered ? 'Veto Active' : 'Cleared'} — ${run.riskGuardian.statusHeadline}`,
        `Calendar Status: ${calendarSummary}`,
        '',
        'Short Recommendation:',
        recommendationOnly,
      ].join('\n');

  return { fullReport, recommendationOnly };
}

export const InlineMarketReportCard: React.FC<InlineMarketReportCardProps> = ({
  run,
  calendar,
  language,
}) => {
  const isAr = language === 'ar';
  const [copiedKey, setCopiedKey] = useState<'full' | 'rec' | null>(null);

  const { fullReport, recommendationOnly } = useMemo(
    () => buildInlineFullReport(run, calendar, language),
    [run, calendar, language],
  );

  const activeCalendarCount = calendar.filter((e) => e.active).length;

  const handleCopy = async (text: string, key: 'full' | 'rec') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <section
      aria-label={isAr ? 'تقرير تحليل السوق المدمج' : 'Embedded Market Analysis Report'}
      className="rounded-lg border border-white/[0.07] bg-[#11161E] p-6"
    >
      {/* Header + Copy Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div className="flex items-center gap-2.5">
          <FileText className="h-4 w-4 text-[#D4A843]" />
          <div>
            <h2 className="text-[15px] font-semibold text-[#E6EDF3]">
              {isAr ? 'تقرير تحليل السوق' : 'Market Analysis Report'}
            </h2>
            <p className="text-[12.5px] text-[#94A3B8]">
              {isAr
                ? 'يتحدّث تلقائياً عند تشغيل اللجنة من الشريط العلوي · بدون نوافذ منبثقة'
                : 'Updates automatically when running the committee from the top bar · No pop-ups'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCopy(fullReport, 'full')}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-[#0B0F14] px-3 py-1.5 text-[12.5px] font-medium text-[#E6EDF3] transition-colors hover:border-white/[0.25] hover:bg-[#171E29]"
          >
            {copiedKey === 'full' ? (
              <Check className="h-3.5 w-3.5 text-[#10B981]" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-[#94A3B8]" />
            )}
            <span>
              {copiedKey === 'full'
                ? isAr
                  ? 'تم نسخ التقرير'
                  : 'Report Copied'
                : isAr
                  ? 'نسخ التقرير'
                  : 'Copy Report'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy(recommendationOnly, 'rec')}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-[#0B0F14] px-3 py-1.5 text-[12.5px] font-medium text-[#CBD5E1] transition-colors hover:border-white/[0.25] hover:text-[#E6EDF3]"
          >
            {copiedKey === 'rec' ? (
              <Check className="h-3.5 w-3.5 text-[#10B981]" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-[#94A3B8]" />
            )}
            <span>
              {copiedKey === 'rec'
                ? isAr
                  ? 'تم نسخ التوصية'
                  : 'Signal Copied'
                : isAr
                  ? 'نسخ التوصية فقط'
                  : 'Copy Recommendation Only'}
            </span>
          </button>
        </div>
      </div>

      {/* Report Body */}
      <pre
        dir={isAr ? 'rtl' : 'ltr'}
        className="mt-4 max-h-72 overflow-auto whitespace-pre-wrap rounded-md border border-white/[0.06] bg-[#0B0F14] p-4 font-sans text-[13px] leading-relaxed text-[#E6EDF3]"
      >
        {fullReport}
      </pre>

      {/* Educational Disclaimer & Calendar Status Strip */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-4 py-2.5 text-[12px] text-[#FCD34D]">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
          <span>
            {isAr
              ? 'تنبيه: هذا تحليل آلي تعليمي وليس نصيحة استثمارية. أحداث التقويم في النظام قد تكون يدوية/تجريبية وليست أخباراً مباشرة موثقة.'
              : 'Notice: Automated educational analysis only — not investment advice. Application calendar events may be manual/unverified rather than live news.'}
          </span>
        </div>

        <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded border border-[#F59E0B]/30 bg-[#0B0F14]/50 px-2.5 py-1 font-mono text-[11.5px] text-[#E6EDF3]">
          <Calendar className="h-3.5 w-3.5 text-[#F59E0B]" />
          <span>
            {activeCalendarCount === 0
              ? isAr
                ? 'التقويم: 0 أحداث نشطة'
                : 'Calendar: 0 active events'
              : isAr
                ? `التقويم: ${activeCalendarCount} حدث نشط`
                : `Calendar: ${activeCalendarCount} active`}
          </span>
        </span>
      </div>
    </section>
  );
};
