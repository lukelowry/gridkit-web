(() => {
  let theme;
  try { theme = JSON.parse(localStorage.getItem('gridkit.preferences') || '{}').theme; } catch {}
  document.documentElement.dataset.theme = theme === 'dark' || theme === 'light'
    ? theme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';

  function failed(event) {
    if (!(event.target instanceof HTMLScriptElement) && !(event instanceof ErrorEvent)) return;
    const panel = document.getElementById('startup');
    if (!panel) return;
    document.getElementById('startup-status').textContent = 'GridKit could not start.';
    panel.dataset.failed = '';
  }
  addEventListener('error', failed, true);
  addEventListener('DOMContentLoaded', () => removeEventListener('error', failed, true), { once: true });
})();
