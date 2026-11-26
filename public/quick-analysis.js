(() => {
  'use strict';

  const STORE = 'aurum.userGeminiKeys.v1';
  const API_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';
  const style = `
    #aurum-quick-root{font-family:"IBM Plex Sans Arabic","Plus Jakarta Sans",system-ui,sans-serif;color:#e6edf3;direction:rtl}
    #aurum-quick-root *{box-sizing:border-box}
    .aq-launch{position:fixed;z-index:60;bottom:22px;left:22px;border:1px solid #e2ba5a;background:#d4a843;color:#0b0f14;border-radius:999px;padding:12px 18px;font:700 14px inherit;box-shadow:0 8px 30px #0008;cursor:pointer}
    .aq-backdrop{position:fixed;inset:0;z-index:100;background:#05080dcc;display:grid;place-items:center;padding:16px;overflow:auto}
    .aq-card{width:min(720px,100%);max-height:92vh;overflow:auto;background:#11161e;border:1px solid #ffffff20;border-radius:16px;padding:22px;box-shadow:0 24px 80px #000a}
    .aq-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;margin-bottom:18px}.aq-title{font-size:20px;font-weight:700;margin:0}.aq-sub{color:#94a3b8;font-size:13px;margin:6px 0 0;line-height:1.6}
    .aq-close{border:0;background:transparent;color:#94a3b8;font-size:24px;cursor:pointer;padding:0 5px}
    .aq-label{display:block;color:#cbd5e1;font-size:13px;font-weight:600;margin:13px 0 6px}.aq-input{width:100%;border:1px solid #ffffff20;background:#0b0f14;color:#e6edf3;border-radius:8px;padding:11px 12px;font:14px inherit;direction:ltr;text-align:left;outline:none}.aq-input:focus{border-color:#d4a843}
    .aq-actions{display:flex;flex-wrap:wrap;gap:9px;margin-top:16px}.aq-btn{border:1px solid #ffffff20;background:#171e29;color:#e6edf3;border-radius:8px;padding:10px 14px;font:600 13px inherit;cursor:pointer}.aq-btn.primary{background:#d4a843;color:#0b0f14;border-color:#d4a843}.aq-btn:disabled{opacity:.55;cursor:wait}.aq-hint{font-size:12px;color:#94a3b8;line-height:1.7}.aq-report{white-space:pre-wrap;line-height:1.9;background:#0b0f14;border:1px solid #ffffff12;border-radius:10px;padding:16px;margin-top:16px;min-height:110px;font-size:14px;overflow-wrap:anywhere}.aq-error{color:#fca5a5;margin-top:10px;font-size:13px}.aq-disclaimer{border-right:3px solid #f59e0b;padding:8px 10px;background:#f59e0b10;color:#fcd34d;font-size:12px;line-height:1.7;margin-top:14px}
    @media(max-width:520px){.aq-card{padding:16px}.aq-launch{bottom:14px;left:14px}.aq-title{font-size:17px}}
  `;

  function readKeys() {
    try {
      const value = JSON.parse(localStorage.getItem(STORE) || '{}');
      return { primary: typeof value.primary === 'string' ? value.primary : '', backup: typeof value.backup === 'string' ? value.backup : '' };
    } catch { return { primary: '', backup: '' }; }
  }
  function escapeText(value) { return String(value ?? ''); }
  function make(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function init() {
    const styleEl = document.createElement('style'); styleEl.textContent = style; document.head.appendChild(styleEl);
    const root = make('div'); root.id = 'aurum-quick-root'; document.body.appendChild(root);
    const launch = make('button', 'aq-launch', 'تحليل السوق ✦'); launch.type = 'button'; root.appendChild(launch);

    function open(settingsOnly = false) {
      const keys = readKeys();
      const backdrop = make('div', 'aq-backdrop');
      const card = make('section', 'aq-card'); card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', 'تحليل السوق');
      const head = make('div', 'aq-head');
      const heading = make('div'); heading.append(make('h2', 'aq-title', settingsOnly ? 'إعداد مفاتيح Google Gemini' : 'تقرير تحليل السوق'));
      heading.append(make('p', 'aq-sub', 'استخدم مفتاحك الشخصي. يبقى محفوظاً في هذا المتصفح فقط ولا يُرسل إلى خادم الموقع.'));
      const close = make('button', 'aq-close', '×'); close.type = 'button'; close.setAttribute('aria-label', 'إغلاق'); close.onclick = () => backdrop.remove();
      head.append(heading, close); card.appendChild(head);

      const primaryLabel = make('label', 'aq-label', 'مفتاح Google API الأساسي');
      const primary = make('input', 'aq-input'); primary.type = 'password'; primary.autocomplete = 'off'; primary.placeholder = 'AIza…'; primary.value = keys.primary; primaryLabel.appendChild(primary); card.appendChild(primaryLabel);
      const backupLabel = make('label', 'aq-label', 'مفتاح احتياطي (اختياري — يُستخدم عند نفاد الحصة)');
      const backup = make('input', 'aq-input'); backup.type = 'password'; backup.autocomplete = 'off'; backup.placeholder = 'AIza…'; backup.value = keys.backup; backupLabel.appendChild(backup); card.appendChild(backupLabel);
      card.appendChild(make('p', 'aq-hint', 'أنشئ المفاتيح من Google AI Studio. لا تضع مفاتيحك في جهاز مشترك، وقيّد المفتاح من إعدادات Google Cloud عند الإمكان.'));
      const error = make('div', 'aq-error'); error.hidden = true; card.appendChild(error);
      const actions = make('div', 'aq-actions');
      const save = make('button', 'aq-btn primary', 'حفظ المفاتيح'); save.type = 'button';
      save.onclick = () => {
        const next = { primary: primary.value.trim(), backup: backup.value.trim() };
        if (!next.primary) { error.textContent = 'أدخل مفتاح Google API الأساسي أولاً.'; error.hidden = false; return; }
        localStorage.setItem(STORE, JSON.stringify(next));
        if (settingsOnly) { backdrop.remove(); return; }
        report.hidden = false; status.textContent = 'المفاتيح محفوظة على هذا الجهاز. اضغط «إنشاء التقرير» للتحليل.';
      };
      const clear = make('button', 'aq-btn', 'حذف المفاتيح'); clear.type = 'button';
      clear.onclick = () => { localStorage.removeItem(STORE); primary.value = ''; backup.value = ''; status.textContent = 'تم حذف المفاتيح المحفوظة من هذا المتصفح.'; };
      actions.append(save, clear);
      if (settingsOnly) { card.append(actions); backdrop.appendChild(card); root.appendChild(backdrop); return; }

      const report = make('pre', 'aq-report'); report.hidden = true; report.textContent = 'سيظهر التقرير هنا بعد اكتمال التحليل.'; card.appendChild(report);
      const status = make('div', 'aq-hint', 'أدخل المفتاح الأساسي ثم احفظه لإنشاء التقرير.'); card.appendChild(status);
      const disclaimer = make('div', 'aq-disclaimer', 'تنبيه: هذا تحليل آلي تعليمي وليس نصيحة استثمارية. قد تكون الأسعار والأخبار غير مكتملة أو متأخرة. تحقق من بيانات وسيطك وإدارة المخاطر بنفسك.'); card.appendChild(disclaimer);
      const reportActions = make('div', 'aq-actions');
      const run = make('button', 'aq-btn primary', 'إنشاء التقرير'); run.type = 'button';
      const copyFull = make('button', 'aq-btn', 'نسخ التقرير'); copyFull.type = 'button'; copyFull.disabled = true;
      const copyRec = make('button', 'aq-btn', 'نسخ التوصية فقط'); copyRec.type = 'button'; copyRec.disabled = true;
      const settings = make('button', 'aq-btn', 'إعداد المفاتيح'); settings.type = 'button'; settings.onclick = () => { backdrop.remove(); open(true); };
      reportActions.append(run, copyFull, copyRec, settings, save, clear); card.appendChild(reportActions);
      backdrop.appendChild(card); root.appendChild(backdrop);

      let latestReport = '';
      let latestRecommendation = '';
      const copyToClipboard = async (text, button, original) => {
        try { await navigator.clipboard.writeText(text); button.textContent = 'تم النسخ ✓'; setTimeout(() => { button.textContent = original; }, 1600); }
        catch { status.textContent = 'تعذر النسخ تلقائياً؛ حدّد النص وانسخه يدوياً.'; }
      };
      copyFull.onclick = () => void copyToClipboard(latestReport, copyFull, 'نسخ التقرير');
      copyRec.onclick = () => void copyToClipboard(latestRecommendation, copyRec, 'نسخ التوصية فقط');

      async function generateWithKeys(prompt) {
        const saved = readKeys();
        if (!saved.primary) throw new Error('أدخل مفتاح Google API الأساسي واحفظه أولاً.');
        const list = [saved.primary, saved.backup].filter((key, index, all) => key && all.indexOf(key) === index);
        let lastError;
        for (let i = 0; i < list.length; i += 1) {
          const response = await fetch(API_URL, {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': list[i] },
            body: JSON.stringify({
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
              tools: [{ google_search: {} }],
              generationConfig: { responseMimeType: 'application/json', responseSchema: {
                type: 'OBJECT', properties: { report: { type: 'STRING' }, recommendation: { type: 'STRING' } }, required: ['report', 'recommendation']
              } }
            })
          });
          const body = await response.json().catch(() => ({}));
          if (response.ok) {
            const text = body?.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('').trim();
            if (!text) throw new Error('لم يُرجع Gemini تقريراً. حاول مرة أخرى.');
            try { return JSON.parse(text); } catch { throw new Error('وصل رد غير منسق من Gemini؛ أعد المحاولة.'); }
          }
          const detail = body?.error?.message || `HTTP ${response.status}`;
          lastError = new Error(detail);
          const quotaOrBusy = response.status === 429 || response.status === 503 || /RESOURCE_EXHAUSTED|quota|rate.?limit|high demand/i.test(detail);
          if (!(quotaOrBusy && i < list.length - 1)) throw lastError;
          status.textContent = 'انتهت حصة المفتاح الأساسي؛ جارٍ تجربة المفتاح الاحتياطي…';
        }
        throw lastError || new Error('تعذر الاتصال بـ Google Gemini.');
      }

      run.onclick = async () => {
        run.disabled = true; copyFull.disabled = true; copyRec.disabled = true; report.hidden = false;
        report.textContent = 'جارٍ جلب بيانات السوق وتحليلها…'; status.textContent = 'يتم الاتصال بـ Google Gemini.';
        try {
          const stateResponse = await fetch('/api/state');
          if (!stateResponse.ok) throw new Error('تعذر تحميل بيانات السوق من الموقع.');
          const state = await stateResponse.json();
          const context = {
            payload: state.payload,
            calendar: state.calendar,
            ingestSource: state.ingestSource,
            lastIngestedAt: state.lastIngestedAt,
            treatAsHistoricalSnapshot: state.treatAsHistoricalSnapshot
          };
          const date = new Intl.DateTimeFormat('ar', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date());
          const prompt = `أنت محلل أسواق حذر. أعد تقريراً عربياً مختصراً ومنظماً عن الذهب اعتماداً حصراً على بيانات السوق المرفقة، واستخدم بحث Google للأخبار الحديثة إن كان متاحاً. تاريخ اليوم: ${date}. بيانات السوق (قد تكون قديمة): ${JSON.stringify(context)}.\n\nقواعد إلزامية: لا تختلق أسعاراً أو مستويات أو أخباراً أو أوقاتاً. استخدم سعر bid في البيانات مرجعاً فقط واذكر وقت/مصدر البيانات. إذا لم تتوفر بيانات كافية لمستويات دخول وأهداف ووقف خسارة موثوقة، قل ذلك صراحة واجعل القرار انتظاراً بدلاً من اختراعها. الأخبار: اذكر الخبر وتوقيته ومصدره فقط إن ظهر في نتائج البحث، وإلا اكتب «لم أتمكن من التحقق من أخبار اليوم». قيّم حداثة البيانات، وإذا كانت تاريخية/قديمة فلا تعط توصية تنفيذية. التوصية واحدة من شراء / بيع / انتظار، وليست ضماناً. اجعل report نصاً قابلاً للنسخ بتنسيق سطور واضح يتضمن: تحليل الذهب | ${date}، صفقة اليوم، السبب، أهم الأخبار اليوم، منطقة الدخول المثالية، الأهداف TP1 وTP2 وTP3، شرط الإلغاء/وقف الخسارة، سعر ووقت البيانات. واكتب recommendation كسطرين أو ثلاثة مستقلين يبدأون بالتوصية وسببها وشرط إلغائها. لا تدرج رابط فريق أو جهة خارجية.`;
          const result = await generateWithKeys(prompt);
          latestReport = escapeText(result.report); latestRecommendation = escapeText(result.recommendation);
          report.textContent = latestReport; status.textContent = 'اكتمل التحليل. راجع حداثة البيانات قبل اتخاذ أي قرار.';
          copyFull.disabled = !latestReport; copyRec.disabled = !latestRecommendation;
        } catch (err) {
          report.textContent = 'لم يتم إنشاء التقرير.';
          status.textContent = err instanceof Error ? err.message : 'حدث خطأ غير متوقع.';
        } finally { run.disabled = false; }
      };
      save.onclick = () => {
        const next = { primary: primary.value.trim(), backup: backup.value.trim() };
        if (!next.primary) { error.textContent = 'أدخل مفتاح Google API الأساسي أولاً.'; error.hidden = false; return; }
        localStorage.setItem(STORE, JSON.stringify(next)); error.hidden = true;
        status.textContent = 'تم حفظ المفاتيح محلياً على هذا الجهاز.';
      };
      clear.onclick = () => { localStorage.removeItem(STORE); primary.value = ''; backup.value = ''; status.textContent = 'تم حذف المفاتيح. أدخل المفتاح الأساسي قبل التحليل.'; };
    }

    launch.onclick = () => open(false);
    if (!readKeys().primary) {
      // Prompt for a personal key on first visit, while leaving the app accessible.
      window.setTimeout(() => open(false), 350);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
