/* global document, localStorage, matchMedia */
const d = document.documentElement,
  q = matchMedia('(prefers-color-scheme:dark)'),
  c = /^#\w{6}$|^rgba[\d(), .]+$/,
  s = () => d.dataset.theme || (d.dataset.scheme = q.matches ? 'dark' : 'light');
q.onchange = s;
try {
  const t = JSON.parse(localStorage.getItem('flash:display:themeBoot'));
  for (const k in t.vars) if (c.test(t.vars[k])) d.style.setProperty(k, t.vars[k]);
  if (/^(light|dark)$/.test(t.scheme) && /^(light|dark|paper|midnight|custom)$/.test(t.id)) {
    d.dataset.theme = t.id;
    d.dataset.scheme = t.scheme;
    document.querySelector('meta[name=theme-color]').content = t.bg;
  }
} catch {
  // none saved
}
s();
