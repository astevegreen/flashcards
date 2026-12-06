/* global document, localStorage */
// First-paint theme; see packages/ui/src/theme/theme.ts
try {
  const t = JSON.parse(localStorage.getItem('flash:display:themeBoot')),
    d = document.documentElement;
  if (/^(light|dark)$/.test(t.scheme)) {
    for (const k in t.vars)
      if (/^#\w{6}$|^rgba[\d(), .]+$/.test(t.vars[k])) d.style.setProperty(k, t.vars[k]);
    d.dataset.theme = /^(light|dark|paper|midnight|custom)$/.test(t.id) ? t.id : '';
    d.dataset.scheme = t.scheme;
    document.querySelector('meta[name=theme-color]').content = /^#\w{6}$/.test(t.bg) ? t.bg : '';
  }
} catch {
  // no saved theme
}
