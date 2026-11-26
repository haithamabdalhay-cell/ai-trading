// Route the app's original Run Committee action through the user-key report flow,
    // preventing the unrelated server-side GEMINI_API_KEY requirement from blocking users.
    document.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const button = target?.closest('button');
      if (!button || !button.querySelector('svg.lucide-circle-play')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      open();
    }, true);

    if (!readKeys().primary) window.setTimeout(open, 350);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
