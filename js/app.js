/* Coffee Shop — routing (#home, #sqs, #sns), language and page chrome. */
(function (root) {
  'use strict';

  const C = root.CoffeeShop;
  const I = C.i18n;
  const el = C.ui.el;
  const STORAGE_KEY = 'coffeeShop.lang';
  const THEME_KEY = 'coffeeShop.theme';

  // Options can sit in the query string or after the hash: index.html#sqs?auto=1
  function params() {
    const p = new URLSearchParams(root.location.search);
    const hash = root.location.hash;
    const q = hash.indexOf('?');
    if (q >= 0) new URLSearchParams(hash.slice(q + 1)).forEach((v, k) => p.set(k, v));
    return p;
  }

  function loadLang() {
    const fromUrl = params().get('lang');
    if (fromUrl) return fromUrl;
    try {
      const saved = root.localStorage.getItem(STORAGE_KEY);
      if (saved) return saved;
    } catch (e) { /* storage unavailable: fall back to the browser language */ }
    return (root.navigator.language || 'en').toLowerCase().startsWith('fr') ? 'fr' : 'en';
  }

  function isDark() { return document.documentElement.dataset.theme === 'dark'; }

  function setTheme(theme) {
    document.documentElement.dataset.theme = theme;
    try { root.localStorage.setItem(THEME_KEY, theme); } catch (e) { /* not persisted, that is fine */ }
  }

  function paintThemeButton() {
    const b = document.getElementById('theme');
    const label = I.t(isDark() ? 'themeToLight' : 'themeToDark');
    b.textContent = isDark() ? '☀️' : '🌙';
    b.title = label;
    b.setAttribute('aria-label', label);
  }

  function saveLang(lang) {
    try { root.localStorage.setItem(STORAGE_KEY, lang); } catch (e) { /* not persisted, that is fine */ }
  }

  const homeView = {
    mount(container) {
      const t = I.t;
      const card = (href, icon, title, sub, text) => el('a', { class: 'home-card', href }, [
        el('span', { class: 'home-icon', 'aria-hidden': 'true' }, icon),
        el('span', { class: 'home-title' }, title),
        el('span', { class: 'home-sub' }, sub),
        el('span', { class: 'home-text' }, text),
        el('span', { class: 'home-go' }, '→'),
      ]);
      container.replaceChildren(el('section', { class: 'scene home' }, [
        el('p', { class: 'home-intro' }, t('homeIntro')),
        el('div', { class: 'home-cards' }, [
          card('#sqs', '🧾', t('homeSqsTitle'), t('homeSqsSub'), t('homeSqsText')),
          card('#sns', '📢', t('homeSnsTitle'), t('homeSnsSub'), t('homeSnsText')),
        ]),
      ]));
    },
    unmount() {},
  };

  const VIEWS = { home: homeView, sqs: C.sqsView, sns: C.snsView };
  let current = null;

  function viewName() {
    const name = root.location.hash.replace(/^#/, '').split('?')[0];
    return VIEWS[name] ? name : 'home';
  }

  function applyChrome(name) {
    document.documentElement.lang = I.getLang();
    document.querySelectorAll('[data-i18n]').forEach((node) => { node.textContent = I.t(node.dataset.i18n); });
    document.querySelectorAll('nav [data-view]').forEach((a) => {
      if (a.dataset.view === name) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    document.getElementById('lang').textContent = I.t('language');
    paintThemeButton();
    const titles = { home: I.t('appTitle'), sqs: I.t('sqsTitle'), sns: I.t('snsTitle') };
    document.title = titles[name] + ' · ' + I.t('appTitle');
  }

  function show() {
    const name = viewName();
    if (current) current.unmount();
    current = VIEWS[name];
    applyChrome(name);
    const p = params();
    current.mount(document.getElementById('view'), { auto: p.get('auto') === '1', mode: p.get('mode') });
    document.body.dataset.view = name;
  }

  function start() {
    I.setLang(loadLang());
    document.getElementById('lang').addEventListener('click', () => {
      saveLang(I.setLang(I.getLang() === 'fr' ? 'en' : 'fr'));
      show();
    });
    document.getElementById('theme').addEventListener('click', () => {
      setTheme(isDark() ? 'light' : 'dark');
      paintThemeButton();
      if (current && current.themeChanged) current.themeChanged();
    });
    root.addEventListener('hashchange', show);
    show();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})(typeof globalThis !== 'undefined' ? globalThis : this);
