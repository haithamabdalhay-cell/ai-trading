import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { CommitteeRunRecord, LanguageCode } from '../engine/types';
import { t } from '../i18n';

interface DebateAuditViewProps {
  run: CommitteeRunRecord;
  language: LanguageCode;
}

type RoundKey = 'r1' | 'r2' | 'r3';

export const DebateAuditView: React.FC<DebateAuditViewProps> = ({ run, language }) => {
  const isAr = language === 'ar';
  const copy = t(language);
  const { bullCase, bearCase, debate, contradictions, technicalJudge, riskGuardian, finalDecision } =
    run;

  // All detailed rounds closed by default for progressive disclosure
  const [openRounds, setOpenRounds] = useState<Record<RoundKey, boolean>>({
    r1: false,
    r2: false,
    r3: false,
  });
  const [auditorOpen, setAuditorOpen] = useState(false);

  const toggleRound = (key: RoundKey) => {
    setOpenRounds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const jumpToRound = (key: RoundKey) => {
    setOpenRounds((prev) => ({ ...prev, [key]: true }));
    const el = document.getElementById(`debate-${key}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const steps = [
    {
      id: 'r1' as const,
      num: '1',
      label: isAr ? 'التحليل المستقل' : 'Locked Cases',
      done: true,
      current: false,
    },
    {
      id: 'r2' as const,
      num: '2',
      label: isAr ? 'الاعتراض المباشر' : 'Cross-Challenge',
      done: debate.round2Challenges.length > 0,
      current: false,
    },
    {
      id: 'r3' as const,
      num: '3',
      label: isAr ? 'مراجعة الأدلة' : 'Evidence Review',
      done: debate.round3Reviews.length > 0,
      current: false,
    },
    {
      id: 'r4' as const,
      num: '4',
      label: isAr ? 'الحكم الثلاثي' : '3-Level Decision',
      done: true,
      current: true,
    },
  ];

  const finalStatusTone =
    finalDecision.status === 'BUY'
      ? 'text-[#10B981]'
      : finalDecision.status === 'SELL' || finalDecision.status === 'NO_TRADE'
        ? 'text-[#EF4444]'
        : 'text-[#F59E0B]';

  const StepArrow = isAr ? ArrowLeft : ArrowRight;

  return (
    <div className="space-y-6">
      {/* 1. Simple Horizontal 4-Round Stepper */}
      <section
        aria-label={isAr ? 'مراحل المناقشة الأربع' : 'Four-round debate progress'}
        className="rounded-lg border border-white/[0.07] bg-[#11161E] px-5 py-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ol className="flex flex-wrap items-center gap-2 sm:gap-3">
            {steps.map((step, idx) => {
              const clickable = step.id !== 'r4';
              return (
                <li key={step.id} className="flex items-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    disabled={!clickable}
                    onClick={() => clickable && jumpToRound(step.id)}
                    className={`inline-flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] transition-colors ${
                      step.current
                        ? 'bg-[#171E29] font-semibold text-[#E6EDF3] ring-1 ring-white/[0.14]'
                        : step.done
                          ? 'text-[#CBD5E1] hover:bg-[#171E29]/60'
                          : 'text-[#64748B] hover:bg-[#171E29]/40'
                    } ${!clickable ? 'cursor-default' : 'cursor-pointer'}`}
                  >
                    <span
                      className={`inline-flex h-5 w-5 items-center justify-center rounded-full font-mono text-[13px] ${
                        step.current
                          ? 'bg-[#E6EDF3] font-bold text-[#0B0F14]'
                          : step.done
                            ? 'bg-[#10B981]/20 text-[#10B981]'
                            : 'bg-white/[0.06] text-[#64748B]'
                      }`}
                    >
                      {step.num}
                    </span>
                    <span className="whitespace-nowrap">{step.label}</span>
                  </button>
                  {idx < steps.length - 1 && (
                    <span aria-hidden="true" className="hidden h-px w-5 bg-white/[0.12] sm:inline-block" />
                  )}
                </li>
              );
            })}
          </ol>

          <div dir="ltr" className="font-mono text-[13px] text-[#64748B] tabular-nums">
            {run.dataAudit.snapshotId} · {run.mode.replace('_', ' ')} ·{' '}
            {new Date(debate.round1LockedAt).toLocaleTimeString()}
          </div>
        </div>
      </section>

      {/* 2. Horizontal 3-Step Decision Path (Level 1 -> Level 2 -> Level 3) at Top of Page */}
      <section aria-label={copy.decisionPathTitle} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-semibold text-[#E6EDF3]">{copy.decisionPathTitle}</h2>

          {/* Compact Clickable Consistency Auditor Chip (Expands inline on click) */}
          <button
            type="button"
            aria-expanded={auditorOpen}
            onClick={() => setAuditorOpen((v) => !v)}
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[13px] font-medium transition-colors ${
              contradictions.length > 0
                ? 'border-[#F59E0B]/35 bg-[#F59E0B]/10 text-[#F59E0B] hover:bg-[#F59E0B]/15'
                : 'border-white/[0.08] bg-[#11161E] text-[#10B981] hover:border-white/[0.16]'
            }`}
          >
            {contradictions.length > 0 ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{copy.consistencyAuditor}:</span>
            <span dir="ltr" className="font-mono tabular-nums">
              {contradictions.length === 0
                ? '0 flags'
                : `${contradictions.length} ${copy.contradictionsFound}`}
            </span>
            <ChevronDown
              className={`h-4 w-4 transition-transform ${auditorOpen ? 'rotate-180' : ''}`}
            />
          </button>
        </div>

        {/* Expandable Consistency Auditor Drawer Panel */}
        {auditorOpen && (
          <div className="rounded-lg border border-white/[0.08] bg-[#11161E] p-4 text-[13px]">
            {contradictions.length === 0 ? (
              <div className="text-[#10B981]">{copy.noContradictions}</div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {contradictions.map((c) => (
                  <div
                    key={c.id}
                    className="flex flex-col justify-between gap-2 py-3 first:pt-0 last:pb-0 md:flex-row md:items-center"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[13px]">
                        <span
                          className={
                            c.severity === 'HIGH'
                              ? 'font-semibold text-[#EF4444]'
                              : 'font-semibold text-[#F59E0B]'
                          }
                        >
                          {c.severity === 'HIGH' ? copy.severityCritical : copy.severityWarning}
                        </span>
                        <span aria-hidden="true" className="text-white/20">·</span>
                        <span className="text-[#CBD5E1]">{c.agentsInvolved.join(' vs ')}</span>
                      </div>
                      <p className="text-[#E6EDF3]">{c.description}</p>
                    </div>
                    <div dir="ltr" className="shrink-0 font-mono text-[13px] text-[#94A3B8] tabular-nums">
                      {c.dataReference}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Horizontal 3-Step Pipeline Cards */}
        <div className="grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
          {/* Level 1: Technical Judge */}
          <div className="relative flex flex-col justify-between rounded-lg border border-white/[0.07] bg-[#11161E] p-5">
            <div>
              <div className="flex items-center justify-between gap-2 text-[13px] text-[#94A3B8]">
                <span className="font-mono">Level 1 · Technical Judge</span>
                <span dir="ltr" className="font-mono text-[#E6EDF3] tabular-nums">
                  {technicalJudge.technicalScore}/100
                </span>
              </div>
              <div className="mt-2 font-mono text-2xl font-bold text-[#E6EDF3]">
                {technicalJudge.leaning}
              </div>
              <p className="mt-2.5 text-[13px] leading-relaxed text-[#CBD5E1]">
                {technicalJudge.rationale}
              </p>
            </div>
            <div className="mt-4 border-t border-white/[0.06] pt-3 text-[13px] text-[#94A3B8]">
              <span className="text-[#64748B]">{isAr ? 'التعارض الرئيسي: ' : 'Key Conflict: '}</span>
              {technicalJudge.keyConflict}
            </div>
            <span
              aria-hidden="true"
              className="pointer-events-none hidden lg:flex absolute top-1/2 -end-3 z-10 h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.12] bg-[#171E29] text-[#94A3B8]"
            >
              <StepArrow className="h-3.5 w-3.5" />
            </span>
          </div>

          {/* Level 2: Risk Guardian */}
          <div className="relative flex flex-col justify-between rounded-lg border border-white/[0.07] bg-[#11161E] p-5">
            <div>
              <div className="flex items-center justify-between gap-2 text-[13px] text-[#94A3B8]">
                <span className="inline-flex items-center gap-1.5 font-mono">
                  {riskGuardian.vetoTriggered ? (
                    <ShieldAlert className="h-4 w-4 text-[#F59E0B]" />
                  ) : (
                    <ShieldCheck className="h-4 w-4 text-[#10B981]" />
                  )}
                  <span>Level 2 · Risk Guardian</span>
                </span>
                <span className="font-mono text-[#94A3B8]">Risk {riskGuardian.riskLevel}</span>
              </div>
              <div
                className={`mt-2 font-mono text-2xl font-bold ${
                  riskGuardian.vetoTriggered ? 'text-[#F59E0B]' : 'text-[#10B981]'
                }`}
              >
                {riskGuardian.vetoTriggered ? 'VETO ACTIVE' : 'CLEARED'}
              </div>
              <p className="mt-2.5 text-[13px] leading-relaxed text-[#CBD5E1]">
                {riskGuardian.statusHeadline}
              </p>
            </div>
            {(riskGuardian.blockers.length > 0 || riskGuardian.warnings.length > 0) && (
              <ul className="mt-4 space-y-1 border-t border-white/[0.06] pt-3 text-[13px]">
                {riskGuardian.blockers.map((b, i) => (
                  <li key={`b-${i}`} className="text-[#EF4444]">
                    • {b}
                  </li>
                ))}
                {riskGuardian.blockers.length === 0 &&
                  riskGuardian.warnings.map((w, i) => (
                    <li key={`w-${i}`} className="text-[#F59E0B]">
                      • {w}
                    </li>
                  ))}
              </ul>
            )}
            <span
              aria-hidden="true"
              className="pointer-events-none hidden lg:flex absolute top-1/2 -end-3 z-10 h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border border-white/[0.12] bg-[#171E29] text-[#94A3B8]"
            >
              <StepArrow className="h-3.5 w-3.5" />
            </span>
          </div>

          {/* Level 3: Final Decision Engine */}
          <div className="flex flex-col justify-between rounded-lg border border-white/[0.12] bg-[#171E29] p-5">
            <div>
              <div className="flex items-center justify-between gap-2 text-[13px] text-[#94A3B8]">
                <span className="font-mono text-[#E6EDF3]">Level 3 · Final Decision</span>
                <span dir="ltr" className="font-mono text-[#94A3B8] tabular-nums">
                  Spread {finalDecision.consensusSpread} pts
                </span>
              </div>
              <div className={`mt-2 font-mono text-2xl font-bold ${finalStatusTone}`}>
                {finalDecision.status.replace('_', ' ')}
              </div>
              <p className="mt-2.5 text-[13px] leading-relaxed text-[#E6EDF3]">
                {finalDecision.headline}
              </p>
            </div>
            <div className="mt-4 border-t border-white/[0.08] pt-3 text-[13px] text-[#94A3B8]">
              {finalDecision.rejectionReason
                ? finalDecision.rejectionReason
                : finalDecision.actionablePlan.positionNote}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Progressive Disclosure Accordions for Detailed Rounds (All Closed by Default) */}
      <section aria-label={isAr ? 'تفاصيل جولات المناقشة' : 'Detailed debate rounds'} className="space-y-3">
        {/* Round 1 Accordion: Bull vs Bear Side-by-Side when opened */}
        <div id="debate-r1" className="overflow-hidden rounded-lg border border-white/[0.07] bg-[#11161E]">
          <button
            type="button"
            aria-expanded={openRounds.r1}
            onClick={() => toggleRound('r1')}
            className="flex w-full items-center justify-between gap-4 px-5 py-4 text-start transition-colors hover:bg-[#171E29]/60"
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[15px] font-semibold text-[#E6EDF3]">{copy.round1Title}</span>
              <span dir="ltr" className="font-mono text-[13px] tabular-nums text-[#94A3B8]">
                <span className="text-[#10B981]">Bull {bullCase.evidenceStrength}</span>
                {' · '}
                <span className="text-[#EF4444]">Bear {bearCase.evidenceStrength}</span>
              </span>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-[#94A3B8] transition-transform ${
                openRounds.r1 ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openRounds.r1 && (
            <div className="grid grid-cols-1 gap-5 border-t border-white/[0.07] p-5 lg:grid-cols-2">
              {[bullCase, bearCase].map((side) => {
                const isBull = side.agentId === 'bull';
                return (
                  <div
                    key={side.agentId}
                    className="rounded-lg border border-white/[0.06] bg-[#0B0F14]/70 p-5"
                  >
                    <div className="flex items-baseline justify-between gap-2 border-b border-white/[0.06] pb-3">
                      <div>
                        <h3
                          className={`text-[15px] font-semibold ${
                            isBull ? 'text-[#10B981]' : 'text-[#EF4444]'
                          }`}
                        >
                          {side.name}
                        </h3>
                        <div dir="ltr" className="mt-1 font-mono text-[13px] text-[#94A3B8] tabular-nums">
                          Bid {side.referencedPrice} · Target {side.targetPrice} · Inv {side.invalidationPrice}
                        </div>
                      </div>
                      <span dir="ltr" className="font-mono text-[15px] font-bold tabular-nums text-[#E6EDF3]">
                        {side.evidenceStrength}/100
                      </span>
                    </div>

                    <p className="mt-3 text-[13px] leading-relaxed text-[#CBD5E1]">{side.thesis}</p>

                    <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <div className="text-[13px] font-medium text-[#94A3B8]">
                          {isAr ? 'الأدلة الداعمة' : 'Supporting Data'}
                        </div>
                        <ul className="mt-1.5 space-y-1.5 text-[13px] text-[#CBD5E1]">
                          {side.supportingEvidence.map((item, i) => (
                            <li key={i}>• {item}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-[#F59E0B]">
                          {isAr ? 'نقاط الضعف المعترف بها' : 'Admitted Weaknesses'}
                        </div>
                        <ul className="mt-1.5 space-y-1.5 text-[13px] text-[#94A3B8]">
                          {side.weaknesses.map((item, i) => (
                            <li key={i}>• {item}</li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <div className="mt-4 border-t border-white/[0.06] pt-3 text-[13px] text-[#94A3B8]">
                      <span className="font-medium text-[#CBD5E1]">
                        {isAr ? 'شرط الإبطال: ' : 'Invalidation Rule: '}
                      </span>
                      {side.invalidationCondition}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Round 2 Accordion: Cross-Challenge Rebuttals */}
        <div id="debate-r2" className="overflow-hidden rounded-lg border border-white/[0.07] bg-[#11161E]">
          <button
            type="button"
            aria-expanded={openRounds.r2}
            onClick={() => toggleRound('r2')}
            className="flex w-full items-center justify-between gap-4 px-5 py-4 text-start transition-colors hover:bg-[#171E29]/60"
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[15px] font-semibold text-[#E6EDF3]">{copy.round2Title}</span>
              <span dir="ltr" className="font-mono text-[13px] text-[#94A3B8] tabular-nums">
                {debate.round2Challenges.length > 0
                  ? `${debate.round2Challenges.length} rebuttals`
                  : 'Suspended'}
              </span>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-[#94A3B8] transition-transform ${
                openRounds.r2 ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openRounds.r2 && (
            <div className="border-t border-white/[0.07] p-5">
              {debate.round2Challenges.length === 0 ? (
                <p className="text-[13px] text-[#F59E0B]">
                  {debate.skippedReason ?? 'Debate challenges suspended under current protection mode.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {debate.round2Challenges.map((ch, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg border border-white/[0.06] bg-[#0B0F14]/70 p-4 text-[13px]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`font-semibold ${
                            ch.speaker === 'bull' ? 'text-[#10B981]' : 'text-[#EF4444]'
                          }`}
                        >
                          {ch.speaker === 'bull' ? 'Bull Challenges Bear' : 'Bear Challenges Bull'}
                        </span>
                        <span dir="ltr" className="font-mono text-[13px] text-[#64748B]">
                          {ch.citedMetrics.join(' · ')}
                        </span>
                      </div>
                      <div className="mt-1.5 text-[#94A3B8]">Target: {ch.targetPoint}</div>
                      <p className="mt-2 leading-relaxed text-[#CBD5E1]">{ch.rebuttal}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Round 3 Accordion: Specialist Evidence Review */}
        <div id="debate-r3" className="overflow-hidden rounded-lg border border-white/[0.07] bg-[#11161E]">
          <button
            type="button"
            aria-expanded={openRounds.r3}
            onClick={() => toggleRound('r3')}
            className="flex w-full items-center justify-between gap-4 px-5 py-4 text-start transition-colors hover:bg-[#171E29]/60"
          >
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-[15px] font-semibold text-[#E6EDF3]">{copy.round3Title}</span>
              <span dir="ltr" className="font-mono text-[13px] text-[#94A3B8] tabular-nums">
                {debate.round3Reviews.length > 0
                  ? `${debate.round3Reviews.length} specialists`
                  : 'Suspended'}
              </span>
            </div>
            <ChevronDown
              className={`h-4 w-4 shrink-0 text-[#94A3B8] transition-transform ${
                openRounds.r3 ? 'rotate-180' : ''
              }`}
            />
          </button>

          {openRounds.r3 && (
            <div className="border-t border-white/[0.07] p-5">
              {debate.round3Reviews.length === 0 ? (
                <p className="text-[13px] text-[#F59E0B]">
                  {debate.skippedReason ??
                    'Specialist rebuttal scoring skipped in High Risk protection mode.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-start text-[13px]">
                    <thead>
                      <tr className="border-b border-white/[0.07] text-[#94A3B8]">
                        <th className="py-2.5 pe-3 text-start font-medium">Specialist</th>
                        <th className="px-3 py-2.5 text-start font-medium">Bull Rebuttal</th>
                        <th className="py-2.5 ps-3 text-start font-medium">Bear Rebuttal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {debate.round3Reviews.map((rev) => (
                        <tr key={rev.reviewer}>
                          <td className="py-3 pe-3 align-top">
                            <div className="font-medium capitalize text-[#E6EDF3]">{rev.reviewer}</div>
                            <div className="mt-1 leading-relaxed text-[#94A3B8]">{rev.note}</div>
                          </td>
                          <td className="px-3 py-3 align-top font-mono text-[#CBD5E1] whitespace-nowrap">
                            {rev.bullRebuttalVerdict.replace('_', ' ')}
                          </td>
                          <td className="py-3 ps-3 align-top font-mono text-[#CBD5E1] whitespace-nowrap">
                            {rev.bearRebuttalVerdict.replace('_', ' ')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
