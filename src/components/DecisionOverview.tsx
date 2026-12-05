import React from 'react';
import { ArrowUpRight, FileText, ShieldAlert, ShieldCheck } from 'lucide-react';
import { fmtNum } from '../engine/quant';
import type {
  AgentReliabilityMetric,
  CommodityData,
  CommitteeRunRecord,
  EconomicEvent,
  LanguageCode,
  Stance,
  TimeframeKey,
} from '../engine/types';
import { t } from '../i18n';
import { GoldChart } from './GoldChart';
import { InlineMarketReportCard } from './InlineMarketReportCard';
import { TelegramSummaryActions } from './TelegramSummaryActions';

interface DecisionOverviewProps {
  run: CommitteeRunRecord;
  commodity: CommodityData;
  timeframe: TimeframeKey;
  onTimeframeChange: (tf: TimeframeKey) => void;
  reliability: AgentReliabilityMetric[];
  history: CommitteeRunRecord[];
  calendar: EconomicEvent[];
  language: LanguageCode;
  onOpenReport: (record: CommitteeRunRecord) => void;
  onJumpToDebate: () => void;
  onJumpToMemory: () => void;
}

function stanceTone(stance: Stance): string {
  switch (stance) {
    case 'BULLISH':
      return 'text-[#10B981]';
    case 'BEARISH':
      return 'text-[#EF4444]';
    case 'HIGH_RISK':
      return 'text-[#F59E0B]';
    default:
      return 'text-[#94A3B8]';
  }
}

function decisionTone(status: CommitteeRunRecord['finalDecision']['status']): string {
  switch (status) {
    case 'BUY':
      return 'text-[#10B981]';
    case 'SELL':
    case 'NO_TRADE':
      return 'text-[#EF4444]';
    default:
      return 'text-[#F59E0B]';
  }
}

export const DecisionOverview: React.FC<DecisionOverviewProps> = ({
  run,
  commodity,
  timeframe,
  onTimeframeChange,
  reliability,
  history,
  calendar,
  language,
  onOpenReport,
  onJumpToDebate,
  onJumpToMemory,
}) => {
  const copy = t(language);
  const isAr = language === 'ar';
  const { finalDecision, bullCase, bearCase, specialists, riskGuardian, contradictions } = run;
  const digits = commodity.meta.digits;

  const reliabilityById = new Map(reliability.map((m) => [m.agentId, m]));

  const dualConfidenceRows = [
    ...specialists.map((sp) => ({
      agentId: sp.agentId,
      name: sp.name,
      role: sp.role,
      stance: sp.stance,
      analytical: sp.analyticalConfidence,
      historical: reliabilityById.get(sp.agentId)?.historicalReliability ?? 70,
      evaluated: reliabilityById.get(sp.agentId)?.evaluatedCount ?? 0,
    })),
    {
      agentId: 'bull' as const,
      name: bullCase.name,
      role: 'Bullish Thesis Builder',
      stance: bullCase.stance,
      analytical: bullCase.evidenceStrength,
      historical: reliabilityById.get('bull')?.historicalReliability ?? 64,
      evaluated: reliabilityById.get('bull')?.evaluatedCount ?? 0,
    },
    {
      agentId: 'bear' as const,
      name: bearCase.name,
      role: 'Bearish Thesis Builder',
      stance: bearCase.stance,
      analytical: bearCase.evidenceStrength,
      historical: reliabilityById.get('bear')?.historicalReliability ?? 76,
      evaluated: reliabilityById.get('bear')?.evaluatedCount ?? 0,
    },
  ];

  return (
    <div className="space-y-6">
      {/* PRIMARY HERO SPLIT: Dominant Verdict Card + Interactive Chart */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-12">
        {/* Hero Decision Card (Largest Focal Element) */}
        <section
          aria-label={copy.finalStatus}
          className="flex flex-col justify-between rounded-lg border border-white/[0.07] bg-gradient-to-b from-[#171E29]/80 to-[#11161E] p-6 lg:col-span-5"
        >
          <div className="space-y-6">
            {/* Subtle Source & Snapshot Meta */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13px] text-[#94A3B8]">
              <span>{copy.finalStatus}</span>
              <span dir="ltr" className="font-mono text-[13px] text-[#64748B] tabular-nums">
                {run.source === 'GEMINI_AI' ? run.modelUsed : 'Quant Pre-Audit'} · {run.dataAudit.snapshotId}
              </span>
            </div>

            {/* Dominant 5-Second Focal Anchor: Decision + Single-Sentence Reason */}
            <div>
              <div
                data-testid="final-decision-status"
                className={`font-mono text-4xl font-bold tracking-tight ${decisionTone(
                  finalDecision.status,
                )}`}
              >
                {finalDecision.status.replace('_', ' ')}
              </div>
              <p className="mt-2.5 text-[15px] leading-relaxed text-[#E6EDF3]">
                {finalDecision.headline}
              </p>
            </div>

            {/* Side-by-Side Bull vs Bear Comparison Bars */}
            <div className="grid grid-cols-2 gap-5 border-y border-white/[0.07] py-5">
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] text-[#94A3B8]">{copy.bullCase}</span>
                  <span dir="ltr" className="font-mono text-[15px] font-semibold text-[#10B981] tabular-nums">
                    {bullCase.evidenceStrength}/100
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#0B0F14]">
                  <div
                    className="h-full rounded-full bg-[#10B981] transition-all duration-300"
                    style={{ width: `${bullCase.evidenceStrength}%` }}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-[13px] text-[#64748B]">
                  <span>{copy.calibrated}</span>
                  <span dir="ltr" className="font-mono tabular-nums text-[#94A3B8]">
                    {finalDecision.bullCalibratedScore}/100
                  </span>
                </div>
              </div>

              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-[13px] text-[#94A3B8]">{copy.bearCase}</span>
                  <span dir="ltr" className="font-mono text-[15px] font-semibold text-[#EF4444] tabular-nums">
                    {bearCase.evidenceStrength}/100
                  </span>
                </div>
                <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#0B0F14]">
                  <div
                    className="h-full rounded-full bg-[#EF4444] transition-all duration-300"
                    style={{ width: `${bearCase.evidenceStrength}%` }}
                  />
                </div>
                <div className="mt-2 flex items-center justify-between text-[13px] text-[#64748B]">
                  <span>{copy.calibrated}</span>
                  <span dir="ltr" className="font-mono tabular-nums text-[#94A3B8]">
                    {finalDecision.bearCalibratedScore}/100
                  </span>
                </div>
              </div>
            </div>

            {/* Single-Line Risk Guardian Gate + Quiet Audit Pointer */}
            <div className="space-y-3 text-[13px]">
              <div className="flex items-center justify-between gap-3 rounded-md bg-[#0B0F14]/70 px-3.5 py-2.5">
                <div className="flex items-center gap-2 min-w-0">
                  {riskGuardian.vetoTriggered ? (
                    <ShieldAlert className="h-4 w-4 shrink-0 text-[#F59E0B]" />
                  ) : (
                    <ShieldCheck className="h-4 w-4 shrink-0 text-[#10B981]" />
                  )}
                  <span className="font-medium text-[#E6EDF3] shrink-0">{copy.riskGuardian}</span>
                  <span
                    className={`truncate font-mono text-[13px] ${
                      riskGuardian.vetoTriggered ? 'text-[#F59E0B]' : 'text-[#10B981]'
                    }`}
                  >
                    {riskGuardian.vetoTriggered ? copy.vetoActive : copy.cleared}
                  </span>
                </div>
                <span className="truncate text-end text-[#94A3B8]" title={riskGuardian.statusHeadline}>
                  {riskGuardian.statusHeadline}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 px-1">
                <span className="text-[#94A3B8]">{copy.consistencyAuditor}</span>
                <button
                  type="button"
                  onClick={onJumpToDebate}
                  className="inline-flex items-center gap-1 font-mono text-[13px] text-[#CBD5E1] transition-colors hover:text-[#E6EDF3]"
                >
                  <span className={contradictions.length > 0 ? 'text-[#F59E0B]' : 'text-[#10B981]'}>
                    {contradictions.length === 0
                      ? '0 flags'
                      : `${contradictions.length} ${copy.contradictionsFound}`}
                  </span>
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#64748B]" />
                </button>
              </div>
            </div>
          </div>

          {/* One-Click Telegram Summary (AR/EN Copy + Confirmed Direct Send) */}
          <div className="mt-5 border-t border-white/[0.07] pt-4">
            <TelegramSummaryActions run={run} language={language} />
          </div>

          {/* Card Footer Actions (Neutral Elevated — Gold Reserved Strictly for Run Committee) */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
            <button
              type="button"
              onClick={onJumpToDebate}
              className="inline-flex items-center gap-1 text-[13px] font-medium text-[#94A3B8] transition-colors hover:text-[#E6EDF3] whitespace-nowrap shrink-0"
            >
              <span>{copy.navDebate}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onOpenReport(run)}
              className="inline-flex items-center gap-2 rounded-md border border-white/[0.12] bg-[#171E29] px-4 py-2 text-[13px] font-medium text-[#E6EDF3] transition-colors hover:border-white/[0.25] hover:bg-[#1E2736] whitespace-nowrap shrink-0"
            >
              <FileText className="h-4 w-4 text-[#94A3B8]" />
              <span>{copy.fullReport}</span>
            </button>
          </div>
        </section>

        {/* Right: Interactive Chart */}
        <div className="lg:col-span-7">
          <GoldChart
            commodity={commodity}
            timeframe={timeframe}
            onTimeframeChange={onTimeframeChange}
            language={language}
            activeRun={run}
            bullInvalidation={bullCase.invalidationPrice}
            bearInvalidation={bearCase.invalidationPrice}
          />
        </div>
      </div>

      {/* EMBEDDED MARKET ANALYSIS REPORT CARD (Replaces Pop-up Modal) */}
      <InlineMarketReportCard run={run} calendar={calendar} language={language} />

      {/* SECONDARY ROW: Compact Dual Confidence Matrix + Compact Recent Decisions */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Compact Dual Confidence Matrix (4 columns only — Gap tucked into accessible tooltip) */}
        <section
          aria-label={copy.dualConfidenceTitle}
          className="rounded-lg border border-white/[0.07] bg-[#11161E] p-6 lg:col-span-7"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4">
            <div>
              <h2 className="text-[15px] font-semibold text-[#E6EDF3]">{copy.dualConfidenceTitle}</h2>
              <p className="mt-0.5 text-[13px] text-[#94A3B8]">{copy.dualConfidenceSub}</p>
            </div>
            <button
              type="button"
              onClick={onJumpToMemory}
              className="inline-flex items-center gap-1 text-[13px] text-[#94A3B8] transition-colors hover:text-[#E6EDF3] whitespace-nowrap shrink-0"
            >
              <span>{copy.navMemory}</span>
              <ArrowUpRight className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-start text-[13px]">
              <thead>
                <tr className="border-y border-white/[0.07] text-[#94A3B8]">
                  <th className="py-2.5 pe-3 text-start font-medium">
                    {isAr ? 'الوكيل' : 'Agent'}
                  </th>
                  <th className="px-3 py-2.5 text-start font-medium">
                    {isAr ? 'الموقف' : 'Stance'}
                  </th>
                  <th className="px-3 py-2.5 text-end font-medium">{copy.evidenceStrength}</th>
                  <th className="py-2.5 ps-3 text-end font-medium">
                    {isAr ? 'الموثوقية' : 'Reliability'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {dualConfidenceRows.map((row) => {
                  const gap = row.analytical - row.historical;
                  const gapFormatted = gap > 0 ? `+${gap}` : `${gap}`;
                  const gapTone =
                    gap > 15
                      ? 'text-[#EF4444]'
                      : gap > 5
                        ? 'text-[#F59E0B]'
                        : 'text-[#94A3B8]';
                  return (
                    <tr key={row.agentId} className="transition-colors hover:bg-[#171E29]/60">
                      <td className="py-3 pe-3">
                        <div className="font-medium text-[#E6EDF3]">{row.name}</div>
                      </td>
                      <td className={`px-3 py-3 font-mono font-medium ${stanceTone(row.stance)}`}>
                        {row.stance.replace('_', ' ')}
                      </td>
                      <td className="px-3 py-3 text-end font-mono tabular-nums text-[#E6EDF3]">
                        <span dir="ltr">{row.analytical}/100</span>
                      </td>
                      <td className="py-3 ps-3 text-end">
                        <span
                          tabIndex={0}
                          title={`${copy.gapTooltipLabel}: ${gapFormatted} pts (${row.evaluated} evaluated)`}
                          className="group relative inline-flex cursor-help items-center gap-1.5 font-mono tabular-nums text-[#E6EDF3] underline decoration-white/20 decoration-dotted underline-offset-4 focus:outline-none"
                        >
                          <span dir="ltr">{row.historical}%</span>
                          <span
                            role="tooltip"
                            className="pointer-events-none invisible absolute bottom-full end-0 z-20 mb-2 w-max rounded-md border border-white/[0.12] bg-[#171E29] px-3 py-1.5 text-[13px] opacity-0 shadow-lg transition-opacity group-hover:visible group-hover:opacity-100 group-focus:visible group-focus:opacity-100"
                          >
                            <span className="font-sans text-[#94A3B8]">{copy.gapTooltipLabel}: </span>
                            <span dir="ltr" className={`font-mono font-semibold ${gapTone}`}>
                              {gapFormatted} pts
                            </span>
                          </span>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right: Compact Recent Decisions (1 line per decision, zero duplicate Veto rejection block) */}
        <section
          aria-label={copy.recentDecisions}
          className="flex flex-col rounded-lg border border-white/[0.07] bg-[#11161E] p-6 lg:col-span-5"
        >
          <div className="flex items-baseline justify-between gap-2 pb-4">
            <h2 className="text-[15px] font-semibold text-[#E6EDF3]">{copy.recentDecisions}</h2>
            <span dir="ltr" className="font-mono text-[13px] text-[#64748B] tabular-nums">
              {Math.min(history.length, 10)} / 10
            </span>
          </div>

          {history.length === 0 ? (
            <div className="flex flex-1 items-center justify-center rounded-md bg-[#0B0F14]/60 p-6 text-center text-[13px] text-[#94A3B8]">
              {copy.emptyHistory}
            </div>
          ) : (
            <div className="flex-1 divide-y divide-white/[0.06] overflow-y-auto">
              {history.slice(0, 10).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onOpenReport(item)}
                  className="flex w-full items-center justify-between gap-3 py-3 text-start text-[13px] transition-colors hover:bg-[#171E29]/60"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span
                      className={`w-[74px] shrink-0 font-mono font-semibold ${decisionTone(
                        item.finalDecision.status,
                      )}`}
                    >
                      {item.finalDecision.status.replace('_', ' ')}
                    </span>
                    <span dir="ltr" className="truncate font-mono text-[#E6EDF3] tabular-nums">
                      {fmtNum(item.priceAtAnalysis, digits)}
                    </span>
                  </div>

                  <span
                    className={`shrink-0 font-mono text-[13px] ${
                      item.outcome?.result === 'VALIDATED'
                        ? 'text-[#10B981]'
                        : item.outcome?.result === 'INVALIDATED'
                          ? 'text-[#EF4444]'
                          : 'text-[#64748B]'
                    }`}
                  >
                    {item.outcome ? item.outcome.result : 'PENDING'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
