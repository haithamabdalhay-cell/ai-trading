import { extractValidatedAnalysisLevels } from './chartLevels';
import type { CommitteeRunRecord, LanguageCode } from './types';

function collectTopReasons(run: CommitteeRunRecord): string[] {
  const reasons: string[] = [];
  const pushUnique = (val: string | null | undefined) => {
    const clean = (val || '').trim();
    if (clean && !reasons.includes(clean)) {
      reasons.push(clean);
    }
  };

  if (run.finalDecision.status === 'BUY') {
    for (const item of run.bullCase?.supportingEvidence ?? []) {
      pushUnique(item);
      if (reasons.length >= 2) return reasons;
    }
  } else if (run.finalDecision.status === 'SELL') {
    for (const item of run.bearCase?.supportingEvidence ?? []) {
      pushUnique(item);
      if (reasons.length >= 2) return reasons;
    }
  } else if (run.finalDecision.rejectionReason) {
    pushUnique(run.finalDecision.rejectionReason);
  }

  if (reasons.length < 2 && run.finalDecision.headline) {
    pushUnique(run.finalDecision.headline);
  }
  if (reasons.length < 2 && run.technicalJudge?.rationale) {
    pushUnique(run.technicalJudge.rationale);
  }

  return reasons.slice(0, 2);
}

/**
 * Formats a clean, Telegram-ready plain-text summary strictly from a CommitteeRunRecord.
 * Never fabricates missing prices, levels, or reasons.
 */
export function buildTelegramSummary(run: CommitteeRunRecord, lang: LanguageCode): string {
  const isAr = lang === 'ar';
  const na = isAr ? 'غير متوفر' : 'Not available';

  const symbol = run.symbol?.trim() || na;
  const timeframe = run.timeframe?.trim() || na;
  const timestamp = run.createdAt?.trim() || na;
  const decision = run.finalDecision?.status || 'WAIT';

  const levelsEval = extractValidatedAnalysisLevels(run, run.symbol, run.timeframe, {
    maxAgeMinutes: Number.POSITIVE_INFINITY,
  });

  const hasConfirmedLevels =
    (decision === 'BUY' || decision === 'SELL') &&
    levelsEval.status === 'VALID' &&
    levelsEval.levels.length > 0;

  const entryLvl = levelsEval.levels.find((l) => l.kind === 'ENTRY');
  const slLvl = levelsEval.levels.find((l) => l.kind === 'SL');
  const tpLvls = levelsEval.levels.filter((l) => l.kind === 'TP1' || l.kind === 'TP2' || l.kind === 'TP3');

  const reasons = collectTopReasons(run);

  const riskNote = run.riskGuardian?.vetoTriggered
    ? `${run.riskGuardian.statusHeadline}${run.riskGuardian.blockers?.[0] ? ` — ${run.riskGuardian.blockers[0]}` : ''}`
    : run.riskGuardian?.statusHeadline?.trim() || na;

  const dataAgeText =
    typeof run.dataAudit?.ageMinutes === 'number' && Number.isFinite(run.dataAudit.ageMinutes)
      ? isAr
        ? `${run.dataAudit.ageMinutes} دقيقة`
        : `${run.dataAudit.ageMinutes} min`
      : na;

  const lines: string[] = [];

  if (isAr) {
    lines.push(`📊 ملخص التحليل · ${symbol} (${timeframe})`);
    lines.push(`الوقت: ${timestamp}`);
    lines.push(`القرار: ${decision}`);
    lines.push('');

    if (hasConfirmedLevels) {
      lines.push(`الدخول: ${entryLvl ? entryLvl.price : na}`);
      lines.push(`وقف الخسارة: ${slLvl ? slLvl.price : na}`);
      if (tpLvls.length > 0) {
        tpLvls.forEach((tp, idx) => {
          lines.push(`الهدف ${idx + 1}: ${tp.price}`);
        });
      } else {
        lines.push(`الأهداف: ${na}`);
      }
    } else {
      lines.push(`المستويات: ${na}`);
    }

    lines.push('');
    lines.push('الأسباب الرئيسية:');
    if (reasons.length > 0) {
      reasons.forEach((r, idx) => lines.push(`${idx + 1}. ${r}`));
    } else {
      lines.push(`- ${na}`);
    }

    lines.push('');
    lines.push(`ملاحظة المخاطر: ${riskNote}`);
    lines.push(`عمر البيانات: ${dataAgeText}`);
    lines.push('');
    lines.push('⚠️ تنبيه: هذا الملخص آلي وتعليمي فقط وليس توصية دخول أو استشارة مالية.');
  } else {
    lines.push(`📊 Analysis Summary · ${symbol} (${timeframe})`);
    lines.push(`Time: ${timestamp}`);
    lines.push(`Decision: ${decision}`);
    lines.push('');

    if (hasConfirmedLevels) {
      lines.push(`Entry: ${entryLvl ? entryLvl.price : na}`);
      lines.push(`Stop Loss: ${slLvl ? slLvl.price : na}`);
      if (tpLvls.length > 0) {
        tpLvls.forEach((tp, idx) => {
          lines.push(`Target ${idx + 1}: ${tp.price}`);
        });
      } else {
        lines.push(`Targets: ${na}`);
      }
    } else {
      lines.push(`Levels: ${na}`);
    }

    lines.push('');
    lines.push('Key Reasons:');
    if (reasons.length > 0) {
      reasons.forEach((r, idx) => lines.push(`${idx + 1}. ${r}`));
    } else {
      lines.push(`- ${na}`);
    }

    lines.push('');
    lines.push(`Risk Note: ${riskNote}`);
    lines.push(`Data Age: ${dataAgeText}`);
    lines.push('');
    lines.push('⚠️ Notice: Automated & educational summary only — not financial advice or a trade signal.');
  }

  return lines.join('\n');
}
