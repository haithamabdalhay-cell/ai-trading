import React from 'react';
import { X } from 'lucide-react';
import type { CommitteeRunRecord, LanguageCode } from '../engine/types';

interface FullReportDrawerProps {
  run: CommitteeRunRecord | null;
  open: boolean;
  onClose: () => void;
  language: LanguageCode;
}

export const FullReportDrawer: React.FC<FullReportDrawerProps> = ({
  run,
  open,
  onClose,
  language,
}) => {
  if (!open || !run) return null;

  const isAr = language === 'ar';

  const statusTone =
    run.finalDecision.status === 'BUY'
      ? 'text-[#10B981]'
      : run.finalDecision.status === 'SELL' || run.finalDecision.status === 'NO_TRADE'
        ? 'text-[#EF4444]'
        : 'text-[#F59E0B]';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'التقرير الكامل للجنة التداول' : 'Full Committee Report'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col border-s border-white/[0.08] bg-[#0B0F14] text-[#E6EDF3]">
        {/* Drawer Header */}
        <div className="flex items-center justify-between gap-4 border-b border-white/[0.07] bg-[#11161E] px-6 py-4">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[#E6EDF3]">
              {isAr ? 'التقرير الكامل للجنة الذكاء التداولي' : 'Full Committee Intelligence Dossier'}
            </h2>
            <p dir="ltr" className="mt-1 truncate font-mono text-[13px] text-[#94A3B8] tabular-nums">
              {run.id} · {run.symbol} · {run.timeframe} · {run.dataAudit.snapshotId} · {run.modelUsed}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق التقرير' : 'Close report drawer'}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.12] bg-[#171E29] text-[#94A3B8] transition-colors hover:border-white/[0.25] hover:text-[#E6EDF3]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-6 text-[13px]">
          {/* Final Verdict Summary */}
          <section className="rounded-lg border border-white/[0.07] bg-[#11161E] p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-[13px] font-medium text-[#94A3B8]">
                {isAr ? 'القرار النهائي المعتمد' : 'Final System Verdict'}
              </span>
              <span dir="ltr" className="font-mono text-[13px] text-[#94A3B8] tabular-nums">
                Price {run.priceAtAnalysis} · Mode {run.mode}
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-3">
              <span className={`font-mono text-4xl font-bold tracking-tight ${statusTone}`}>
                {run.finalDecision.status.replace('_', ' ')}
              </span>
              <span className="text-[15px] font-medium text-[#E6EDF3]">{run.finalDecision.headline}</span>
            </div>
            <p className="mt-3 leading-relaxed text-[#CBD5E1]">{run.finalDecision.explanation}</p>
            {run.finalDecision.actionablePlan.entryZone ? (
              <div className="mt-4 grid grid-cols-1 gap-3 border-t border-white/[0.07] pt-4 sm:grid-cols-3">
                <div>
                  <div className="text-[13px] text-[#94A3B8]">Reference Entry</div>
                  <div dir="ltr" className="mt-1 font-mono text-[13px] font-semibold text-[#E6EDF3] tabular-nums">
                    {run.finalDecision.actionablePlan.entryZone}
                  </div>
                </div>
                <div>
                  <div className="text-[13px] text-[#94A3B8]">Invalidation</div>
                  <div dir="ltr" className="mt-1 font-mono text-[13px] font-semibold text-[#EF4444] tabular-nums">
                    {run.finalDecision.actionablePlan.invalidation}
                  </div>
                </div>
                <div>
                  <div className="text-[13px] text-[#94A3B8]">Target Zone</div>
                  <div dir="ltr" className="mt-1 font-mono text-[13px] font-semibold text-[#10B981] tabular-nums">
                    {run.finalDecision.actionablePlan.targetZone}
                  </div>
                </div>
              </div>
            ) : (
              <p className="mt-4 border-t border-white/[0.07] pt-3 text-[13px] text-[#F59E0B]">
                {run.finalDecision.actionablePlan.positionNote}
              </p>
            )}
          </section>

          {/* 4 Independent Specialist Reports */}
          <section>
            <h3 className="mb-3 text-[15px] font-semibold text-[#E6EDF3]">
              {isAr ? 'تقارير المتخصصين المستقلين (01 – 04)' : 'Independent Specialist Reports (01 – 04)'}
            </h3>
            <div className="space-y-3">
              {run.specialists.map((sp, idx) => (
                <div key={sp.agentId} className="rounded-lg border border-white/[0.07] bg-[#11161E] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="font-medium text-[#E6EDF3]">
                      0{idx + 1}. {sp.name}{' '}
                      <span className="font-normal text-[#94A3B8]">· {sp.role}</span>
                    </div>
                    <div dir="ltr" className="font-mono text-[13px] tabular-nums">
                      <span
                        className={
                          sp.stance === 'BULLISH'
                            ? 'text-[#10B981]'
                            : sp.stance === 'BEARISH'
                              ? 'text-[#EF4444]'
                              : sp.stance === 'HIGH_RISK'
                                ? 'text-[#F59E0B]'
                                : 'text-[#94A3B8]'
                        }
                      >
                        {sp.stance.replace('_', ' ')}
                      </span>
                      <span className="mx-1.5 text-white/20">·</span>
                      <span className="text-[#CBD5E1]">{sp.analyticalConfidence}/100</span>
                    </div>
                  </div>
                  <p className="mt-2 leading-relaxed text-[#CBD5E1]">{sp.summary}</p>
                  <ul className="mt-2.5 space-y-1 text-[#94A3B8]">
                    {sp.keyEvidence.map((ev, i) => (
                      <li key={i}>• {ev}</li>
                    ))}
                  </ul>
                  {sp.riskFlags.length > 0 && (
                    <div className="mt-3 border-t border-white/[0.07] pt-2.5 text-[#F59E0B]">
                      {sp.riskFlags.map((flag, i) => (
                        <div key={i}>Caution: {flag}</div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Bull & Bear Locked Cases */}
          <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {[run.bullCase, run.bearCase].map((side) => {
              const isBull = side.agentId === 'bull';
              return (
                <div key={side.agentId} className="rounded-lg border border-white/[0.07] bg-[#11161E] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[15px] font-semibold ${
                        isBull ? 'text-[#10B981]' : 'text-[#EF4444]'
                      }`}
                    >
                      {side.name}
                    </span>
                    <span dir="ltr" className="font-mono text-[13px] font-semibold tabular-nums text-[#E6EDF3]">
                      {side.evidenceStrength} / 100
                    </span>
                  </div>
                  <p className="mt-2 leading-relaxed text-[#CBD5E1]">{side.thesis}</p>
                  <div className="mt-3 space-y-1 text-[#94A3B8]">
                    <div className="font-medium text-[#E6EDF3]">Supporting Evidence</div>
                    {side.supportingEvidence.map((e, i) => (
                      <div key={i}>• {e}</div>
                    ))}
                  </div>
                  <div className="mt-3 space-y-1 text-[#94A3B8]">
                    <div className="font-medium text-[#F59E0B]">Weaknesses</div>
                    {side.weaknesses.map((w, i) => (
                      <div key={i}>• {w}</div>
                    ))}
                  </div>
                  <div className="mt-3 border-t border-white/[0.07] pt-2.5 font-mono text-[13px] tabular-nums text-[#94A3B8]">
                    <div dir="ltr">Invalidation: {side.invalidationPrice}</div>
                    <div className="mt-0.5 font-sans text-[#94A3B8]">{side.invalidationCondition}</div>
                    <div dir="ltr" className="mt-1">Target: {side.targetPrice}</div>
                  </div>
                </div>
              );
            })}
          </section>

          {/* Data Quality & Risk Guardian Audit */}
          <section className="rounded-lg border border-white/[0.07] bg-[#11161E] p-4">
            <h3 className="text-[15px] font-semibold text-[#E6EDF3]">
              {isAr ? 'حارس المخاطر وجودة البيانات' : 'Risk Guardian & Data Quality Audit'}
            </h3>
            <p
              className={`mt-1.5 ${
                run.riskGuardian.vetoTriggered ? 'text-[#F59E0B]' : 'text-[#10B981]'
              }`}
            >
              {run.riskGuardian.statusHeadline}
            </p>
            {run.riskGuardian.blockers.length > 0 && (
              <div className="mt-3 space-y-1 text-[#EF4444]">
                {run.riskGuardian.blockers.map((b, i) => (
                  <div key={i}>Critical Blocker: {b}</div>
                ))}
              </div>
            )}
            {run.riskGuardian.warnings.length > 0 && (
              <div className="mt-2.5 space-y-1 text-[#CBD5E1]">
                {run.riskGuardian.warnings.map((w, i) => (
                  <div key={i}>Caution: {w}</div>
                ))}
              </div>
            )}
            <div dir="ltr" className="mt-3 border-t border-white/[0.07] pt-2.5 font-mono text-[13px] text-[#94A3B8] tabular-nums">
              Quality {run.dataAudit.qualityScore}/100 · Sync {run.dataAudit.syncStatus} · Missing:{' '}
              {run.dataAudit.missingFields.length > 0 ? run.dataAudit.missingFields.join(', ') : 'None'}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
