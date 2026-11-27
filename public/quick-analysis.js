(() => {
  'use strict';

  const STORE = 'aurum.userGeminiKeys.v1';
  const MODE_STORE = 'aurum.analysisMode.v1';
  const API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
  const CSS = `
    #aurum-quick-root{font-family:"IBM Plex Sans Arabic","Plus Jakarta Sans",system-ui,sans-serif;color:#e6edf3;direction:rtl}
    #aurum-quick-root *{box-sizing:border-box}
    .aq-launch{position:fixed;z-index:60;bottom:22px;left:22px;border:1px solid #e2ba5a;background:#d4a843;color:#0b0f14;border-radius:999px;padding:12px 18px;font-weight:700;cursor:pointer;box-shadow:0 8px 30px #0008}
    .aq-backdrop{position:fixed;inset:0;z-index:100;background:#05080dcc;display:grid;place-items:center;padding:16px;overflow:auto}
    .aq-card{width:min(760px,100%);max-height:92vh;overflow:auto;background:#11161e;border:1px solid #ffffff20;border-radius:16px;padding:22px;box-shadow:0 24px 80px #000a}
    .aq-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;margin-bottom:18px}.aq-title{font-size:20px;font-weight:700;margin:0}.aq-sub{color:#94a3b8;font-size:13px;margin:6px 0 0;line-height:1.6}
    .aq-close{border:0;background:transparent;color:#94a3b8;font-size:24px;cursor:pointer;padding:0 5px}
    .aq-label{display:block;color:#cbd5e1;font-size:13px;font-weight:600;margin:13px 0 6px}.aq-input,.aq-select{width:100%;border:1px solid #ffffff20;background:#0b0f14;color:#e6edf3;border-radius:8px;padding:11px 12px;font:inherit;outline:none}.aq-input{direction:ltr;text-align:left}.aq-input:focus,.aq-select:focus{border-color:#d4a843}
    .aq-actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:16px}.aq-btn{border:1px solid #ffffff20;background:#171e29;color:#e6edf3;border-radius:8px;padding:10px 14px;font:600 13px inherit;cursor:pointer}.aq-btn.primary{background:#d4a843;color:#0b0f14;border-color:#d4a843}.aq-btn:disabled{opacity:.55;cursor:wait}.aq-hint{font-size:12px;color:#94a3b8;line-height:1.7}.aq-report{white-space:pre-wrap;line-height:1.9;background:#0b0f14;border:1px solid #ffffff12;border-radius:10px;padding:16px;margin-top:16px;min-height:110px;font-size:14px;overflow-wrap:anywhere}.aq-error{color:#fca5a5;margin-top:10px;font-size:13px}.aq-disclaimer{border-right:3px solid #f59e0b;padding:8px 10px;background:#f59e0b10;color:#fcd34d;font-size:12px;line-height:1.7;margin-top:14px}
    @media(max-width:520px){.aq-card{padding:16px}.aq-launch{bottom:14px;left:14px}.aq-title{font-size:17px}}
  `;

  function readKeys() {
    try {
      const value = JSON.parse(localStorage.getItem(STORE) || '{}');
      return { primary: typeof value.primary === 'string' ? value.primary : '', backup: typeof value.backup === 'string' ? value.backup : '' };
    } catch { return { primary: '', backup: '' }; }
  }
  function make(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function init() {
    if (document.getElementById('aurum-quick-root')) return;
    const style = make('style'); style.textContent = CSS; document.head.appendChild(style);
    const root = make('div'); root.id = 'aurum-quick-root'; document.body.appendChild(root);
    const launcher = make('button', 'aq-launch', 'تحليل السوق ✦'); launcher.type = 'button'; root.appendChild(launcher);

    function openReport() {
      const keys = readKeys();
      const backdrop = make('div', 'aq-backdrop');
      const card = make('section', 'aq-card');
      card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', 'تحليل السوق');
      const header = make('div', 'aq-head');
      const titleArea = make('div');
      titleArea.appendChild(make('h2', 'aq-title', 'تقرير تحليل السوق'));
      titleArea.appendChild(make('p', 'aq-sub', 'اختر نمط التحليل قبل الإنشاء. أدخل مفاتيح Gemini الخاصة بك؛ تُحفظ محلياً في هذا المتصفح.'));
      const close = make('button', 'aq-close', '×'); close.type = 'button'; close.setAttribute('aria-label', 'إغلاق'); close.onclick = () => backdrop.remove();
      header.append(titleArea, close); card.appendChild(header);

      const modeLabel = make('label', 'aq-label', 'نوع التحليل');
      const modeSelect = make('select', 'aq-select'); modeSelect.setAttribute('aria-label', 'نوع التحليل');
      [
        ['NORMAL', 'عادي — Normal'],
        ['DEEP_ANALYSIS', 'تحليل معمّق — Deep Analysis'],
        ['HIGH_RISK', 'مخاطر مرتفعة — High Risk (حذر/انتظار)'],
      ].forEach(([value, label]) => {
        const option = make('option', '', label); option.value = value; modeSelect.appendChild(option);
      });
      try {
        const savedMode = localStorage.getItem(MODE_STORE);
        if (['NORMAL', 'DEEP_ANALYSIS', 'HIGH_RISK'].includes(savedMode)) modeSelect.value = savedMode;
      } catch { /* local storage may be disabled */ }
      modeSelect.addEventListener('change', () => {
        try { localStorage.setItem(MODE_STORE, modeSelect.value); } catch { /* ignore */ }
      });
      modeLabel.appendChild(modeSelect); card.appendChild(modeLabel);

      const primaryLabel = make('label', 'aq-label', 'مفتاح Google API الأساسي');
      const primaryInput = make('input', 'aq-input'); primaryInput.type = 'password'; primaryInput.autocomplete = 'off'; primaryInput.placeholder = 'AIza…'; primaryInput.value = keys.primary;
      primaryLabel.appendChild(primaryInput); card.appendChild(primaryLabel);
      const backupLabel = make('label', 'aq-label', 'مفتاح احتياطي (اختياري — عند نفاد الحصة)');
      const backupInput = make('input', 'aq-input'); backupInput.type = 'password'; backupInput.autocomplete = 'off'; backupInput.placeholder = 'AIza…'; backupInput.value = keys.backup;
      backupLabel.appendChild(backupInput); card.appendChild(backupLabel);
      card.appendChild(make('p', 'aq-hint', 'أنشئ مفتاحاً من Google AI Studio. لا تستخدم جهازاً مشتركاً، وقيّد المفتاح من إعدادات Google Cloud عند الإمكان.'));
      const error = make('div', 'aq-error'); error.hidden = true; card.appendChild(error);
      const report = make('pre', 'aq-report', 'أدخل مفتاح Google API واحفظه، ثم اختر نوع التحليل وأنشئ التقرير.'); card.appendChild(report);
      const status = make('div', 'aq-hint', ''); card.appendChild(status);
      card.appendChild(make('div', 'aq-disclaimer', 'تنبيه: هذا تحليل آلي تعليمي وليس نصيحة استثمارية. أحداث التقويم في النظام قد تكون يدوية/تجريبية وليست أخباراً مباشرة موثقة.'));

      const actions = make('div', 'aq-actions');
      const run = make('button', 'aq-btn primary', 'إنشاء التقرير');
      const copyFull = make('button', 'aq-btn', 'نسخ التقرير');
      const copyRec = make('button', 'aq-btn', 'نسخ التوصية فقط');
      const save = make('button', 'aq-btn', 'حفظ المفاتيح');
      const clear = make('button', 'aq-btn', 'حذف المفاتيح');
      [run, copyFull, copyRec, save, clear].forEach((button) => { button.type = 'button'; });
      copyFull.disabled = true; copyRec.disabled = true;
      actions.append(run, copyFull, copyRec, save, clear); card.appendChild(actions);
      backdrop.appendChild(card); root.appendChild(backdrop);

      let fullReport = ''; let recommendation = '';
      save.onclick = () => {
        if (!primaryInput.value.trim()) { error.textContent = 'أدخل مفتاح Google API الأساسي أولاً.'; error.hidden = false; return; }
        localStorage.setItem(STORE, JSON.stringify({ primary: primaryInput.value.trim(), backup: backupInput.value.trim() }));
        error.hidden = true; status.textContent = 'تم حفظ المفاتيح محلياً على هذا الجهاز.';
      };
      clear.onclick = () => { localStorage.removeItem(STORE); primaryInput.value = ''; backupInput.value = ''; status.textContent = 'حُذفت المفاتيح المحفوظة من هذا المتصفح.'; };
      async function copy(text, button, label) {
        try { await navigator.clipboard.writeText(text); button.textContent = 'تم النسخ ✓'; setTimeout(() => { button.textContent = label; }, 1500); }
        catch { status.textContent = 'تعذر النسخ تلقائياً؛ حدّد التقرير وانسخه يدوياً.'; }
      }
      copyFull.onclick = () => void copy(fullReport, copyFull, 'نسخ التقرير');
      copyRec.onclick = () => void copy(recommendation, copyRec, 'نسخ التوصية فقط');

      async function askGemini(prompt) {
        const saved = readKeys();
        if (!saved.primary) throw new Error('أدخل المفتاح الأساسي واضغط «حفظ المفاتيح» أولاً.');
        const apiKeys = [saved.primary, saved.backup].filter((key, index, list) => key && list.indexOf(key) === index);
        let lastError;
        for (let i = 0; i < apiKeys.length; i += 1) {
          let response;
          try {
            response = await fetch(API_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKeys[i] },
              // Plain text request; no responseMimeType/schema that conflicts with other Gemini features.
              body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
            });
          } catch { throw new Error('تعذر الاتصال بـ Google Gemini. تحقق من الإنترنت أو إعدادات المتصفح.'); }
          const body = await response.json().catch(() => ({}));
          if (response.ok) {
            const text = body?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim();
            if (text) return text;
            throw new Error('لم يُرجع Gemini نصاً. حاول مرة أخرى.');
          }
          const message = body?.error?.message || `HTTP ${response.status}`;
          lastError = new Error(message);
          const quota = response.status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(message);
          if (quota && i < apiKeys.length - 1) { status.textContent = 'انتهت حصة المفتاح الأساسي؛ تتم تجربة المفتاح الاحتياطي…'; continue; }
          throw new Error(`خطأ Gemini (${response.status}): ${message}`);
        }
        throw lastError || new Error('تعذر الاتصال بـ Google Gemini.');
      }

      run.onclick = async () => {
        run.disabled = true; copyFull.disabled = true; copyRec.disabled = true; fullReport = ''; recommendation = '';
        report.textContent = 'جارٍ تحميل بيانات السوق والتحليل…'; status.textContent = 'يتم الاتصال بـ Google Gemini.';
        try {
          const response = await fetch('/api/state');
          if (!response.ok) throw new Error('تعذر تحميل بيانات السوق من الموقع.');
          const state = await response.json();
          const commodity = state.payload?.commodities?.XAUUSD || Object.values(state.payload?.commodities || {})[0];
          if (!commodity) throw new Error('لا توجد بيانات سوق متاحة للتحليل.');
          const mode = modeSelect.value;
          const modeNames = { NORMAL: 'عادي (Normal)', DEEP_ANALYSIS: 'تحليل معمّق (Deep Analysis)', HIGH_RISK: 'مخاطر مرتفعة (High Risk)' };
          const date = new Intl.DateTimeFormat('ar', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date());
          const technical = {
            symbol: commodity.meta?.symbol, quote: { bid: commodity.meta?.bid, ask: commodity.meta?.ask, spread: commodity.meta?.spread_usd, spreadStatus: commodity.meta?.spread_status, dailyChangePct: commodity.meta?.daily_change_percent },
            timestampUtc: state.payload?.utc_timestamp, ingestSource: state.ingestSource, lastIngestedAt: state.lastIngestedAt, historicalSnapshot: state.treatAsHistoricalSnapshot,
            session: commodity.meta?.market_session, inKillzone: commodity.meta?.in_killzone, regime: commodity.quant_regime,
            trendH1: commodity.smc_structure?.macro, trendM15: commodity.smc_structure?.micro,
            indicators: commodity.indicators, volume: commodity.microstructure_volume, liquidity: commodity.liquidity_pools, basis: commodity.basis,
            intermarket: state.payload?.intermarket,
            recentCandlesM15: commodity.candles_data?.M15?.slice(-20), recentCandlesH1: commodity.candles_data?.H1?.slice(-12),
            calendarEntries: (state.calendar || []).filter((event) => event.active).map((event) => ({ title: event.title, currency: event.currency, impact: event.impact, minutesUntil: event.minutesUntil, forecast: event.forecast, previous: event.previous, sourceStatus: 'application calendar input; not independently verified as live news' })),
          };
          const modeRules = mode === 'DEEP_ANALYSIS'
            ? 'Deep Analysis: deeply compare H1/M15 structure, candle sequences, SMC levels, trend/regime, VWAP/value area, CVD/RVOL/DOM, liquidity sweeps, volatility/ADR, spread and intermarket context. Present bull and bear cases and a reasoned decision. Provide entry/TP/stop only if directly supported by supplied data; otherwise explicitly say not available.'
            : mode === 'HIGH_RISK'
              ? 'High Risk: prioritize capital preservation. Treat stale/uncertain data, spread, low liquidity, volatility, contradictory signals and unverified event calendar as risks. Default to WAIT/NO TRADE unless all required evidence is unusually clear. Never invent a news event.'
              : 'Normal: concise assessment of direction from the supplied trend, indicators, candles, volume and liquidity. Include the most important evidence and risks. Provide entry/TP/stop only if derived from supplied levels; otherwise say unavailable.';
          const prompt = `اكتب تقريراً عربياً بتاريخ ${date} لنمط ${modeNames[mode]}.\n\nقواعد النمط: ${modeRules}\n\nبيانات السوق MT5 (لا تخترع قيماً): ${JSON.stringify(technical)}\n\nالتقويم المرفق ليس مصدراً إخبارياً مباشراً، وقد يحتوي إدخالات تجريبية/يدوية. لا تعرضه كخبر حقيقي أو مؤكد؛ اكتب «أحداث تقويم غير متحقق منها» واذكرها فقط بوضوح على أنها إدخالات داخل التطبيق، أو قل لا توجد أخبار موثقة. لا تدّعِ أنك بحثت على الإنترنت. اذكر توقيت ومصدر السعر وحداثة البيانات، ووضّح إن كانت تاريخية. قيّم اتجاه الذهب من البيانات المرفقة، اشرح أهم العوامل المؤيدة والمعارضة، ثم أعطِ القرار: شراء/بيع/انتظار. أدرج الدخول والأهداف الثلاثة ووقف الخسارة فقط إذا أمكن اشتقاق مستويات موضوعية من المدخلات؛ لا تخترع أرقاماً لإكمال النموذج. اذكر أن التقرير تحليل آلي وليس نصيحة استثمارية. أختم بسطر حرفي «التوصية المختصرة:» ثم التوصية وسببها وشرط إلغائها.`;
          fullReport = (await askGemini(prompt)).trim();
          const marker = 'التوصية المختصرة:'; const markerIndex = fullReport.indexOf(marker);
          recommendation = markerIndex >= 0 ? fullReport.slice(markerIndex + marker.length).trim() : 'راجع التقرير كاملاً للتوصية.';
          report.textContent = fullReport; status.textContent = `اكتمل التقرير بنمط ${modeNames[mode]}. تحقق من حداثة البيانات.`;
          copyFull.disabled = !fullReport; copyRec.disabled = !recommendation;
        } catch (error) {
          report.textContent = 'لم يتم إنشاء التقرير.';
          status.textContent = error instanceof Error ? error.message : 'حدث خطأ غير متوقع.';
        } finally { run.disabled = false; }
      };
    }

    launcher.onclick = openReport;
    // The existing React button calls the shared-server API. Route it to the personal-key report UI.
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest('button');
      if (!button || !button.querySelector('svg.lucide-circle-play, svg.lucide-play-circle')) return;
      event.preventDefault(); event.stopImmediatePropagation(); openReport();
    }, true);

    if (!readKeys().primary) setTimeout(openReport, 350);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
