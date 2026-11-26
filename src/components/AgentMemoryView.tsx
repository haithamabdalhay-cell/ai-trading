import React, { useMemo, useState } from 'react';
import type {
  AgentId,
  AgentReliabilityMetric,
  CommitteeRunRecord,
  LanguageCode,
  OutcomeEvaluation,
} from '../engine/types';
import { t } from '../i18n';

interface AgentMemoryViewProps {
  history: CommitteeRunRecord[];
  reliability: AgentReliabilityMetric[];
  language: LanguageCode;
  onEvaluateRun: (
    runId: string,
    payload: {
      result: OutcomeEvaluation['result'];
      exitPrice: number;
      errorSource: OutcomeEvaluation['errorSource'];
      notes: string;
      agentCorrectness: Record<AgentId, boolean>;
    },
  ) => Promise<void>;
  onOpenReport: (record: CommitteeRunRecord) => void;
}

type OutcomeFilter = 'ALL' | 'VALIDATED' | 'INVALIDATED' | 'PENDING';

const ALL_AGENTS: Array<{ id: AgentId; label: string }> = [
  { id: 'structure', label: 'Structure' },
  { id: 'volume', label: 'Volume' },
  { id: 'liquidity', label: 'Liquidity' },
  { id: 'macro', label: 'Macro' },
  { id: 'bull', label: 'Bull' },
  { id: 'bear', label: 'Bear' },
];

function overconfidenceTone(gap: number): string {
  if (gap > 15) return 'text-[#EF4444] font-semibold';
  if (gap > 5) return 'text-[#F59E0B] font-medium';
  return 'text-[#94A3B8]';
}

export const AgentMemoryView: React.FC<AgentMemoryViewProps> = ({
  history,
  reliability,
  language,
  onEvaluateRun,
  onOpenReport,
}) => {
  const isAr = language === 'ar';
  const copy = t(language);
  const [outcomeFilter, setOutcomeFilter] = useState<OutcomeFilter>('ALL');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [result, setResult] = useState<OutcomeEvaluation['result']>('VALIDATED');
  const [exitPrice, setExitPrice] = useState<string>('');
  const [errorSource, setErrorSource] = useState<OutcomeEvaluation['errorSource']>('NONE');
  const [notes, setNotes] = useState<string>('');
  const [agentCorrectness, setAgentCorrectness] = useState<Record<AgentId, boolean>>({
    structure: true,
    volume: true,
    liquidity: true,
    macro: true,
    bull: false,
    bear: true,
  });
  const [submitting, setSubmitting] = useState(false);

  const filteredHistory = useMemo(() => {
    if (outcomeFilter === 'ALL') return history;
    if (outcomeFilter === 'PENDING') return history.filter((item) => !item.outcome);
    return history.filter((item) => item.outcome?.result === outcomeFilter);
  }, [history, outcomeFilter]);

  const openEditor = (run: CommitteeRunRecord) => {
    setEditingId(run.id);
    setResult(run.outcome?.result ?? 'VALIDATED');
    setExitPrice(String(run.outcome?.exitPrice ?? run.priceAtAnalysis));
    setErrorSource(run.outcome?.errorSource ?? 'NONE');
    setNotes(run.outcome?.notes ?? '');
    setAgentCorrectness(
      run.outcome?.agentCorrectness ?? {
        structure: true,
        volume: true,
        liquidity: true,
        macro: true,
        bull: run.finalDecision.status === 'BUY',
        bear:
          run.finalDecision.status === 'SELL' ||
          run.bearCase.evidenceStrength > run.bullCase.evidenceStrength,
      },
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId) return;
    setSubmitting(true);
    try {
      await onEvaluateRun(editingId, {
        result,
        exitPrice: Number(exitPrice) || 0,
        errorSource,
        notes,
        agentCorrectness,
      });
      setEditingId(null);
    } finally {
      setSubmitting(false);
    }
  };

  const filterOptions: Array<{ id: OutcomeFilter; label: string }> = [
    { id: 'ALL', label: copy.filterAll },
    { id: 'VALIDATED', label: copy.filterValidated },
    { id: 'INVALIDATED', label: copy.filterInvalidated },
    { id: 'PENDING', label: copy.filterPending },
  ];

  return (
    <div className="space-y-6">
      {/* 1. Historical Reliability Table (4 Core Columns: Agent, Reliability + wins/evaluated, Avg Score, Overconfidence) */}
      <section className="rounded-lg border border-white/[0.07] bg-[#11161E] p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4">
          <div>
            <h2 className="text-[15px] font-semibold text-[#E6EDF3]">
              {isAr ? 'الدقة التاريخية للوكلاء ومعايرة الثقة' : 'Agent Historical Reliability & Calibration'}
            </h2>
            <p className="mt-1 text-[13px] text-[#94A3B8]">
              {isAr
                ? 'تتحدث الموثوقية فقط من الدورات المُقيّمة لكشف المبالغة في الثقة دون تعديل عشوائي للقواعد.'
                : 'Historical reliability updates only from graded post-cycle outcomes to expose overconfident agents.'}
            </p>
          </div>
          <span dir="ltr" className="font-mono text-[13px] text-[#94A3B8] tabular-nums">
            {history.filter((h) => h.outcome).length} / {history.length}{' '}
            {isAr ? 'مُقيّم' : 'evaluated'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-start text-[13px]">
            <thead>
              <tr className="border-y border-white/[0.07] text-[#94A3B8]">
                <th className="py-2.5 pe-3 text-start font-medium">
                  {isAr ? 'الوكيل' : 'Agent'}
                </th>
                <th className="px-3 py-2.5 text-end font-medium">
                  {isAr ? 'الموثوقية' : 'Reliability'}
                </th>
                <th className="px-3 py-2.5 text-end font-medium">
                  {isAr ? 'متوسط النتيجة' : 'Avg Score'}
                </th>
                <th className="py-2.5 ps-3 text-end font-medium">
                  {isAr ? 'الثقة الزائدة' : 'Overconfidence'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {reliability.map((m) => (
                <tr key={m.agentId} className="transition-colors hover:bg-[#171E29]/60">
                  <td className="py-3 pe-3">
                    <div className="font-medium text-[#E6EDF3]">{m.label}</div>
                    <div className="text-[13px] text-[#64748B]">{m.role}</div>
                  </td>
                  <td className="px-3 py-3 text-end font-mono tabular-nums">
                    <span dir="ltr" className="inline-flex items-baseline gap-2">
                      <span className="font-semibold text-[#E6EDF3]">
                        {m.historicalReliability}%
                      </span>
                      <span className="text-[#94A3B8]">
                        {m.wins}/{m.evaluatedCount}
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-3 text-end font-mono tabular-nums text-[#CBD5E1]">
                    <span dir="ltr">{m.avgAnalyticalConfidence}/100</span>
                  </td>
                  <td
                    className={`py-3 ps-3 text-end font-mono tabular-nums ${overconfidenceTone(
                      m.calibrationGap,
                    )}`}
                  >
                    <span dir="ltr">
                      {m.calibrationGap > 0 ? `+${m.calibrationGap}` : m.calibrationGap} pts
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Inline Outcome Evaluation Editor (opened on demand via Grade button) */}
      {editingId && (
        <section
          aria-label="Evaluate cycle outcome"
          className="rounded-lg border border-white/[0.14] bg-[#171E29] p-6"
        >
          <form onSubmit={handleSave} className="space-y-4 text-[13px]">
            <div className="flex items-center justify-between">
              <h3 className="text-[15px] font-semibold text-[#E6EDF3]">
                {isAr ? 'تقييم الدورة' : 'Evaluate Outcome'} ·{' '}
                <span dir="ltr" className="font-mono text-[#94A3B8]">
                  {editingId}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="text-[13px] text-[#94A3B8] hover:text-[#E6EDF3]"
              >
                {copy.hideForm}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <label className="block text-[13px] text-[#94A3B8]">
                Outcome Result
                <select
                  value={result}
                  onChange={(e) => setResult(e.target.value as OutcomeEvaluation['result'])}
                  className="mt-1.5 block w-full rounded-md border border-white/[0.12] bg-[#0B0F14] px-3 py-2 text-[13px] text-[#E6EDF3]"
                >
                  <option value="VALIDATED">VALIDATED (Hypothesis/Filter Correct)</option>
                  <option value="INVALIDATED">INVALIDATED (Stopped / Wrong Call)</option>
                  <option value="EXPIRED_FLAT">EXPIRED_FLAT (No Follow-Through)</option>
                </select>
              </label>

              <label className="block text-[13px] text-[#94A3B8]">
                Price at Resolution
                <input
                  type="number"
                  step="0.01"
                  value={exitPrice}
                  onChange={(e) => setExitPrice(e.target.value)}
                  className="mt-1.5 block w-full rounded-md border border-white/[0.12] bg-[#0B0F14] px-3 py-2 font-mono text-[13px] text-[#E6EDF3] tabular-nums"
                  required
                />
              </label>

              <label className="block text-[13px] text-[#94A3B8]">
                Error Attribution
                <select
                  value={errorSource}
                  onChange={(e) =>
                    setErrorSource(e.target.value as OutcomeEvaluation['errorSource'])
                  }
                  className="mt-1.5 block w-full rounded-md border border-white/[0.12] bg-[#0B0F14] px-3 py-2 text-[13px] text-[#E6EDF3]"
                >
                  <option value="NONE">NONE (Clean Call)</option>
                  <option value="ANALYSIS">ANALYSIS (Thesis Flaw)</option>
                  <option value="TIMING">TIMING (Early/Late Entry)</option>
                  <option value="MARKET_DATA">MARKET_DATA (Feed/Spread Anomaly)</option>
                </select>
              </label>
            </div>

            <div>
              <div className="mb-2 text-[13px] text-[#94A3B8]">
                Mark Which Agents Were Accurate on This Cycle:
              </div>
              <div className="flex flex-wrap gap-2.5">
                {ALL_AGENTS.map((a) => (
                  <label
                    key={a.id}
                    className="flex cursor-pointer items-center gap-2 rounded-md border border-white/[0.08] bg-[#0B0F14] px-3 py-1.5 text-[13px] text-[#E6EDF3]"
                  >
                    <input
                      type="checkbox"
                      checked={agentCorrectness[a.id]}
                      onChange={(e) =>
                        setAgentCorrectness((prev) => ({ ...prev, [a.id]: e.target.checked }))
                      }
                      className="accent-[#10B981]"
                    />
                    <span>{a.label}</span>
                  </label>
                ))}
              </div>
            </div>

            <label className="block text-[13px] text-[#94A3B8]">
              Post-Mortem Notes
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Record whether scenario hit target, invalidated, or why Risk Guardian saved capital..."
                className="mt-1.5 block w-full rounded-md border border-white/[0.12] bg-[#0B0F14] px-3 py-2 text-[13px] text-[#E6EDF3]"
              />
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingId(null)}
                className="rounded-md border border-white/[0.10] bg-[#11161E] px-4 py-2 text-[13px] text-[#94A3B8] hover:text-[#E6EDF3]"
              >
                {copy.hideForm}
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-md border border-white/[0.20] bg-[#E6EDF3] px-4 py-2 text-[13px] font-semibold text-[#0B0F14] transition-colors hover:bg-white disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Evaluation'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* 2. Compact Persistent Audit Trail with Outcome Filter Tabs */}
      <section className="rounded-lg border border-white/[0.07] bg-[#11161E] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
          <h3 className="text-[15px] font-semibold text-[#E6EDF3]">
            {isAr ? 'سجل دورات التحليل المحفوظة' : 'Persistent Committee Audit Trail'}
          </h3>

          {/* Simple Outcome Filter Tabs */}
          <div
            className="inline-flex items-center rounded-md bg-[#0B0F14] p-0.5"
            role="tablist"
            aria-label={isAr ? 'فلتر النتيجة' : 'Filter by outcome'}
          >
            {filterOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={outcomeFilter === opt.id}
                onClick={() => setOutcomeFilter(opt.id)}
                className={`rounded px-3 py-1 text-[13px] transition-colors whitespace-nowrap shrink-0 ${
                  outcomeFilter === opt.id
                    ? 'bg-[#171E29] font-medium text-[#E6EDF3]'
                    : 'text-[#64748B] hover:text-[#CBD5E1]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="rounded-md bg-[#0B0F14]/60 p-8 text-center text-[13px] text-[#94A3B8]">
            {history.length === 0 ? copy.emptyHistory : copy.emptyFilteredHistory}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-start text-[13px]">
              <thead>
                <tr className="border-y border-white/[0.07] text-[#94A3B8]">
                  <th className="py-2.5 pe-3 text-start font-medium">
                    {isAr ? 'الدورة / الوقت' : 'Cycle / Time'}
                  </th>
                  <th className="px-3 py-2.5 text-start font-medium">
                    {isAr ? 'الأصل والسعر' : 'Market'}
                  </th>
                  <th className="px-3 py-2.5 text-start font-medium">
                    {isAr ? 'القرار' : 'Decision'}
                  </th>
                  <th className="px-3 py-2.5 text-end font-medium">Bull / Bear</th>
                  <th className="px-3 py-2.5 text-start font-medium">
                    {isAr ? 'النتيجة' : 'Outcome'}
                  </th>
                  <th className="py-2.5 ps-3 text-end font-medium">
                    {isAr ? 'إجراءات' : 'Actions'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredHistory.map((item) => (
                  <tr
                    key={item.id}
                    onClick={() => onOpenReport(item)}
                    className="cursor-pointer transition-colors hover:bg-[#171E29]/60"
                  >
                    <td className="py-3 pe-3 font-mono tabular-nums whitespace-nowrap">
                      <span className="text-[#E6EDF3]">{item.id}</span>
                      <span className="ms-2 text-[#64748B]">
                        {new Date(item.createdAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums whitespace-nowrap text-[#CBD5E1]">
                      <span dir="ltr">
                        {item.symbol} @ {item.priceAtAnalysis}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono font-semibold whitespace-nowrap">
                      <span
                        className={
                          item.finalDecision.status === 'BUY'
                            ? 'text-[#10B981]'
                            : item.finalDecision.status === 'SELL' ||
                                item.finalDecision.status === 'NO_TRADE'
                              ? 'text-[#EF4444]'
                              : 'text-[#F59E0B]'
                        }
                      >
                        {item.finalDecision.status.replace('_', ' ')}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-end font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap">
                      <span dir="ltr">
                        {item.bullCase.evidenceStrength}/{item.bearCase.evidenceStrength}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono whitespace-nowrap">
                      {item.outcome ? (
                        <span
                          className={
                            item.outcome.result === 'VALIDATED'
                              ? 'text-[#10B981]'
                              : item.outcome.result === 'INVALIDATED'
                                ? 'text-[#EF4444]'
                                : 'text-[#94A3B8]'
                          }
                        >
                          {item.outcome.result}
                        </span>
                      ) : (
                        <span className="text-[#64748B]">PENDING</span>
                      )}
                    </td>
                    <td
                      className="py-3 ps-3 text-end whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openEditor(item)}
                          className="rounded border border-white/[0.12] bg-[#171E29] px-2.5 py-1 text-[13px] text-[#E6EDF3] transition-colors hover:border-white/[0.25]"
                        >
                          {item.outcome ? (isAr ? 'تعديل' : 'Edit') : isAr ? 'تقييم' : 'Grade'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenReport(item)}
                          className="px-2 py-1 text-[13px] text-[#94A3B8] transition-colors hover:text-[#E6EDF3]"
                        >
                          {isAr ? 'التقرير' : 'Report'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
