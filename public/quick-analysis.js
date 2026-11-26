(() => {
  'use strict';

  const STORE = 'aurum.userGeminiKeys.v1';
  const API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
  const styles = `
    #aurum-quick-root{font-family:"IBM Plex Sans Arabic","Plus Jakarta Sans",system-ui,sans-serif;color:#e6edf3;direction:rtl}
    #aurum-quick-root *{box-sizing:border-box}
    .aq-launch{position:fixed;z-index:60;bottom:22px;left:22px;border:1px solid #e2ba5a;background:#d4a843;color:#0b0f14;border-radius:999px;padding:12px 18px;font-weight:700;cursor:pointer;box-shadow:0 8px 30px #0008}
    .aq-backdrop{position:fixed;inset:0;z-index:100;background:#05080dcc;display:grid;place-items:center;padding:16px;overflow:auto}
    .aq-card{width:min(720px,100%);max-height:92vh;overflow:auto;background:#11161e;border:1px solid #ffffff20;border-radius:16px;padding:22px;box-shadow:0 24px 80px #000a}
    .aq-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;margin-bottom:18px}.aq-title{font-size:20px;font-weight:700;margin:0}.aq-sub{color:#94a3b8;font-size:13px;margin:6px 0 0;line-height:1.6}
    .aq-close{border:0;background:transparent;color:#94a3b8;font-size:24px;cursor:pointer;padding:0 5px}
    .aq-label{display:block;color:#cbd5e1;font-size:13px;font-weight:600;margin:13px 0 6px}.aq-input{width:100%;border:1px solid #ffffff20;background:#0b0f14;color:#e6edf3;border-radius:8px;padding:11px 12px;font:inherit;direction:ltr;text-align:left;outline:none}.aq-input:focus{border-color:#d4a843}
    .aq-actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:16px}.aq-btn{border:1px solid #ffffff20;background:#171e29;color:#e6edf3;border-radius:8px;padding:10px 14px;font:600 13px inherit;cursor:pointer}.aq-btn.primary{background:#d4a843;color:#0b0f14;border-color:#d4a843}.aq-btn:disabled{opacity:.55;cursor:wait}.aq-hint{font-size:12px;color:#94a3b8;line-height:1.7}.aq-report{white-space:pre-wrap;line-height:1.9;background:#0b0f14;border:1px solid #ffffff12;border-radius:10px;padding:16px;margin-top:16px;min-height:110px;font-size:14px;overflow-wrap:anywhere}.aq-error{color:#fca5a5;margin-top:10px;font-size:13px}.aq-disclaimer{border-right:3px solid #f59e0b;padding:8px 10px;background:#f59e0b10;color:#fcd34d;font-size:12px;line-height:1.7;margin-top:14px}
    @media(max-width:520px){.aq-card{padding:16px}.aq-launch{bottom:14px;left:14px}.aq-title{font-size:17px}}
  `;

  function readKeys() {
    try {
      const value = JSON.parse(localStorage.getItem(STORE) || '{}');
      return {
        primary: typeof value.primary === 'string' ? value.primary : '',
        backup: typeof value.backup === 'string' ? value.backup : '',
      };
    } catch {
      return { primary: '', backup: '' };
    }
  }

  function createElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function init() {
    if (document.getElementById('aurum-quick-root')) return;

    const style = document.createElement('style');
    style.textContent = styles;
    document.head.appendChild(style);

    const root = createElement('div');
    root.id = 'aurum-quick-root';
    document.body.appendChild(root);

    const launcher = createElement('button', 'aq-launch', 'تحليل السوق ✦');
    launcher.type = 'button';
    root.appendChild(launcher);

    function openReport() {
      const keys = readKeys();
      const backdrop = createElement('div', 'aq-backdrop');
      const card = createElement('section', 'aq-card');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.setAttribute('aria-label', 'تحليل السوق');

      const header = createElement('div', 'aq-head');
      const titleArea = createElement('div');
      titleArea.appendChild(createElement('h2', 'aq-title', 'تقرير تحليل السوق'));
      titleArea.appendChild(createElement('p', 'aq-sub', 'أدخل مفتاح Google Gemini الشخصي. يُحفظ محلياً في هذا المتصفح ولا يُرسل إلى خادم الموقع.'));
      const close = createElement('button', 'aq-close', '×');
      close.type = 'button';
      close.setAttribute('aria-label', 'إغلاق');
      close.onclick = () => backdrop.remove();
      header.append(titleArea, close);
      card.appendChild(header);

      const primaryLabel = createElement('label', 'aq-label', 'مفتاح Google API الأساسي');
      const primaryInput = createElement('input', 'aq-input');
      primaryInput.type = 'password';
      primaryInput.autocomplete = 'off';
      primaryInput.placeholder = 'AIza…';
      primaryInput.value = keys.primary;
      primaryLabel.appendChild(primaryInput);
      card.appendChild(primaryLabel);

      const backupLabel = createElement('label', 'aq-label', 'مفتاح احتياطي (اختياري — عند نفاد الحصة)');
      const backupInput = createElement('input', 'aq-input');
      backupInput.type = 'password';
      backupInput.autocomplete = 'off';
      backupInput.placeholder = 'AIza…';
      backupInput.value = keys.backup;
      backupLabel.appendChild(backupInput);
      card.appendChild(backupLabel);
      card.appendChild(createElement('p', 'aq-hint', 'أنشئ مفتاحاً من Google AI Studio. لا تستخدم جهازاً مشتركاً، وقيّد المفتاح من إعدادات Google Cloud عند الإمكان.'));

      const error = createElement('div', 'aq-error');
      error.hidden = true;
      card.appendChild(error);

      const report = createElement('pre', 'aq-report', 'أدخل مفتاح Google API واحفظه، ثم أنشئ التقرير.');
      card.appendChild(report);
      const status = createElement('div', 'aq-hint', 'المفتاح مطلوب لتشغيل التحليل.');
      card.appendChild(status);
      card.appendChild(createElement('div', 'aq-disclaimer', 'تنبيه: هذا تحليل آلي تعليمي وليس نصيحة استثمارية. قد تكون الأسعار والأخبار غير مكتملة أو متأخرة. تحقق من بيانات وسيطك وإدارة المخاطر بنفسك.'));

      const actions = createElement('div', 'aq-actions');
      const runButton = createElement('button', 'aq-btn primary', 'إنشاء التقرير');
      const copyReportButton = createElement('button', 'aq-btn', 'نسخ التقرير');
      const copyRecommendationButton = createElement('button', 'aq-btn', 'نسخ التوصية فقط');
      const saveButton = createElement('button', 'aq-btn', 'حفظ المفاتيح');
      const clearButton = createElement('button', 'aq-btn', 'حذف المفاتيح');
      for (const button of [runButton, copyReportButton, copyRecommendationButton, saveButton, clearButton]) button.type = 'button';
      copyReportButton.disabled = true;
      copyRecommendationButton.disabled = true;
      actions.append(runButton, copyReportButton, copyRecommendationButton, saveButton, clearButton);
      card.appendChild(actions);
      backdrop.appendChild(card);
      root.appendChild(backdrop);

      let fullReport = '';
      let recommendation = '';

      saveButton.onclick = () => {
        if (!primaryInput.value.trim()) {
          error.textContent = 'أدخل مفتاح Google API الأساسي أولاً.';
          error.hidden = false;
          return;
        }
        localStorage.setItem(STORE, JSON.stringify({ primary: primaryInput.value.trim(), backup: backupInput.value.trim() }));
        error.hidden = true;
        status.textContent = 'تم حفظ المفاتيح محلياً على هذا الجهاز.';
      };

      clearButton.onclick = () => {
        localStorage.removeItem(STORE);
        primaryInput.value = '';
        backupInput.value = '';
        status.textContent = 'حُذفت المفاتيح المحفوظة من هذا المتصفح.';
      };

      async function copyText(text, button, defaultLabel) {
        try {
          await navigator.clipboard.writeText(text);
          button.textContent = 'تم النسخ ✓';
          window.setTimeout(() => { button.textContent = defaultLabel; }, 1500);
        } catch {
          status.textContent = 'تعذر النسخ تلقائياً؛ حدّد التقرير وانسخه يدوياً.';
        }
      }
      copyReportButton.onclick = () => void copyText(fullReport, copyReportButton, 'نسخ التقرير');
      copyRecommendationButton.onclick = () => void copyText(recommendation, copyRecommendationButton, 'نسخ التوصية فقط');

      async function generateWithKeys(prompt) {
        const saved = readKeys();
        if (!saved.primary) throw new Error('أدخل المفتاح الأساسي واضغط «حفظ المفاتيح» أولاً.');
        const apiKeys = [saved.primary, saved.backup].filter((key, index, list) => key && list.indexOf(key) === index);
        let lastError;

        for (let index = 0; index < apiKeys.length; index += 1) {
          let response;
          try {
            response = await fetch(API_URL, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKeys[index] },
              // Do not request JSON mode/schema here; plain text avoids the prior unsupported config error.
              body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] }),
            });
          } catch {
            throw new Error('تعذر الاتصال بخدمة Google Gemini. تحقق من الإنترنت أو إعدادات المتصفح.');
          }

          const body = await response.json().catch(() => ({}));
          if (response.ok) {
            const text = body?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('').trim();
            if (!text) throw new Error('لم يُرجع Gemini نصاً. حاول مرة أخرى.');
            return text;
          }

          const message = body?.error?.message || `HTTP ${response.status}`;
          lastError = new Error(message);
          const isQuota = response.status === 429 || /RESOURCE_EXHAUSTED|quota|rate.?limit/i.test(message);
          if (isQuota && index < apiKeys.length - 1) {
            status.textContent = 'انتهت حصة المفتاح الأساسي؛ تتم تجربة المفتاح الاحتياطي…';
            continue;
          }
          if (response.status === 400 || response.status === 403) throw new Error(`رفض Google المفتاح أو الطلب: ${message}`);
          throw lastError;
        }
        throw lastError || new Error('تعذر الاتصال بـ Google Gemini.');
      }

      runButton.onclick = async () => {
        runButton.disabled = true;
        copyReportButton.disabled = true;
        copyRecommendationButton.disabled = true;
        fullReport = '';
        recommendation = '';
        report.textContent = 'جارٍ تحميل بيانات السوق والتحليل…';
        status.textContent = 'يتم الاتصال بـ Google Gemini.';

        try {
          const stateResponse = await fetch('/api/state');
          if (!stateResponse.ok) throw new Error('تعذر تحميل بيانات السوق من الموقع.');
          const state = await stateResponse.json();
          const commodity = state.payload?.commodities?.XAUUSD || Object.values(state.payload?.commodities || {})[0];
          const date = new Intl.DateTimeFormat('ar', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date());
          const marketContext = {
            quote: commodity ? {
              symbol: commodity.meta?.symbol,
              bid: commodity.meta?.bid,
              ask: commodity.meta?.ask,
              digits: commodity.meta?.digits,
              dailyChangePercent: commodity.meta?.daily_change_percent,
              marketSession: commodity.meta?.market_session,
            } : null,
            timestamp: state.payload?.utc_timestamp,
            calendar: state.calendar,
            ingestSource: state.ingestSource,
            lastIngestedAt: state.lastIngestedAt,
            historicalSnapshot: state.treatAsHistoricalSnapshot,
          };
          const prompt = `اكتب تقريراً عربياً موجزاً ومنظماً عن تحليل الذهب | ${date}. بيانات السوق التالية هي المصدر الوحيد للأسعار: ${JSON.stringify(marketContext)}. أخرج النص بتنسيق سطور واضح، ثم أضف سطراً حرفياً «التوصية المختصرة:» يتبعه شراء أو بيع أو انتظار مع السبب وشرط الإلغاء. تضمّن: صفقة اليوم، السبب، أهم الأخبار اليوم، منطقة الدخول المثالية، الأهداف TP1/TP2/TP3، شرط الإلغاء/وقف الخسارة، ومصدر ووقت وسعر البيانات. لا تختلق أي سعر أو مستوى أو خبر. لا يوجد بحث ويب في هذا الطلب، لذلك اذكر أن الأخبار المباشرة غير متاحة أو غير متحقق منها. إذا كانت البيانات تاريخية أو غير كافية، اذكر ذلك واجعل التوصية انتظاراً، ولا تقدم صفقة تنفيذية. هذا محتوى تعليمي وليس نصيحة استثمارية.`;

          fullReport = (await generateWithKeys(prompt)).trim();
          const marker = 'التوصية المختصرة:';
          const markerIndex = fullReport.indexOf(marker);
          recommendation = markerIndex >= 0
            ? fullReport.slice(markerIndex + marker.length).trim()
            : 'تعذر فصل التوصية؛ راجع التقرير كاملاً.';
          report.textContent = fullReport;
          status.textContent = 'اكتمل التحليل. تحقق من حداثة البيانات قبل استخدام التقرير.';
          copyReportButton.disabled = !fullReport;
          copyRecommendationButton.disabled = !recommendation;
        } catch (requestError) {
          report.textContent = 'لم يتم إنشاء التقرير.';
          status.textContent = requestError instanceof Error ? requestError.message : 'حدث خطأ غير متوقع.';
        } finally {
          runButton.disabled = false;
        }
      };
    }

    launcher.onclick = openReport;

    // Intercept the React app's original Run Committee action; that server path requires a
    // shared GEMINI_API_KEY and is unrelated to the user's personal browser-side API key.
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest('button');
      if (!button || !button.querySelector('svg.lucide-circle-play')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      openReport();
    }, true);

    if (!readKeys().primary) window.setTimeout(openReport, 350);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
