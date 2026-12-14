/* Coffee Shop — SNS scene: café teams publish, the loudspeaker topic pushes to subscribers. */
(function (root) {
  'use strict';

  const C = root.CoffeeShop;
  const N = C.sns;
  const U = C.ui;
  const el = U.el;
  const setText = U.setText;
  const t = (key, vars) => C.i18n.t(key, vars);
  const SVG = 'http://www.w3.org/2000/svg';

  const CAT_ICON = { coupons: '🎟️', trivia: '📰', 'new-products': '🆕' };
  const PUB_BUTTON = { coupons: 'pubCoupons', trivia: 'pubTrivia', 'new-products': 'pubProducts' };
  const PUB_ICON = { marketing: '📣', productTeam: '🧪' };
  const SUB_ICON = { alice: '👩', bob: '🧔', app: '📱', loyalty: '🎁', display: '🖥️' };
  const KIND_LABEL = { email: 'kindEmail', sms: 'kindSms', push: 'kindPush', sqs: 'kindSqs', lambda: 'kindLambda' };
  const ITEM_ICON = { email: '✉️', sms: '💬', push: '🔔', sqs: '🎁', lambda: '' };
  const MODE_TEXT = {
    fanout: ['modeFanout', 'modeFanoutHint'],
    filter: ['modeFilter', 'modeFilterHint'],
    topics: ['modeTopics', 'modeTopicsHint'],
  };
  const SHOWN_ITEMS = 2;
  const AUTO_EVERY_MS = 3000;

  const state = { sim: null, filteredBy: {}, pending: new Set(), auto: false, autoIndex: 0 };
  let dom = null;
  let timers = [];

  function fresh() {
    state.sim = N.createSim();
    state.filteredBy = {};
    N.SUBSCRIBERS.forEach((s) => { state.filteredBy[s.id] = 0; });
    state.pending.clear();
  }

  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function every(fn, ms) { timers.push(setInterval(fn, ms)); }

  // ------------------------------------------------------------------ building

  function heading(textKey, tagKey) {
    return el('h3', { class: 'col-title' }, [t(textKey), ' ', el('span', { class: 'aws-tag' }, t(tagKey))]);
  }

  function buildPublishers() {
    dom.pubButtons = {};
    const cards = N.PUBLISHERS.map((p) => el('div', { class: 'card publisher' }, [
      el('div', { class: 'who' }, [el('span', { class: 'big-icon', 'aria-hidden': 'true' }, PUB_ICON[p.id]), t(p.id)]),
      el('div', { class: 'pub-buttons' }, p.categories.map((c) => {
        dom.pubButtons[c] = el('button', { class: 'btn', type: 'button', onclick: () => publish(c) }, t(PUB_BUTTON[c]));
        return dom.pubButtons[c];
      })),
    ]));
    const all = el('button', { class: 'btn ghost', type: 'button', onclick: oneOfEach }, t('pubAll'));
    return el('div', { class: 'col publishers' }, [heading('colPublishers', 'tagPublishers')].concat(cards, [all]));
  }

  function topicNode(name, sub) {
    return el('div', { class: 'topic' }, [
      el('span', { class: 'big-icon', 'aria-hidden': 'true' }, '📢'),
      el('span', { class: 'topic-name' }, name),
      sub ? el('span', { class: 'topic-sub' }, sub) : null,
    ]);
  }

  function renderTopics() {
    dom.topicNodes = {};
    let nodes;
    if (state.sim.mode === 'topics') {
      nodes = N.CATEGORIES.map((c) => { dom.topicNodes[c] = topicNode(c, CAT_ICON[c]); return dom.topicNodes[c]; });
    } else {
      dom.topicNodes.main = topicNode(t('topicMain'));
      nodes = [dom.topicNodes.main];
    }
    dom.topicsCol.replaceChildren(heading('colTopic', 'tagTopic'), el('div', { class: 'topic-list' }, nodes));
  }

  function buildSub(sub) {
    const s = {
      policy: el('code', { class: 'policy' }),
      badge: el('span', { class: 'filtered-badge' }),
      body: el('div', { class: 'sub-body kind-' + sub.kind }),
      sig: '',
    };
    const head = el('div', { class: 'sub-head' }, [
      el('span', { class: 'big-icon', 'aria-hidden': 'true' }, SUB_ICON[sub.id]),
      el('strong', {}, t(sub.id)),
      el('span', { class: 'aws-tag' }, t(KIND_LABEL[sub.kind])),
      s.badge,
    ]);
    const parts = [head, s.policy];
    if (sub.id === 'loyalty') {
      s.online = el('button', { class: 'btn toggle small', type: 'button', onclick: () => {
        N.setLoyaltyOnline(state.sim, !state.sim.loyalty.online);
        renderSub('loyalty');
      } });
      s.queue = el('div', { class: 'mini-queue' });
      parts.push(el('div', { class: 'loyalty-row' }, [s.online, s.queue]));
    }
    parts.push(s.body);
    s.card = el('div', { class: 'card sub sub-' + sub.id }, parts);
    dom.subs[sub.id] = s;
    return s.card;
  }

  function buildCounters() {
    dom.counters = {};
    const items = [['published', 'cPublished'], ['delivered', 'cDelivered'], ['filtered', 'cFiltered']].map(([key, label]) => {
      dom.counters[key] = el('strong');
      return el('div', { class: 'counter c-' + key }, [dom.counters[key], el('span', {}, t(label))]);
    });
    return el('div', { class: 'counters' }, items);
  }

  function build(container) {
    dom = { subs: {} };
    dom.tabs = N.MODES.map((m) => el('button', { class: 'tab', type: 'button', role: 'tab', onclick: () => setMode(m) }, t(MODE_TEXT[m][0])));
    dom.hint = el('p', { class: 'hint' });
    dom.wires = document.createElementNS(SVG, 'svg');
    dom.wires.setAttribute('class', 'wires');
    dom.wires.setAttribute('aria-hidden', 'true');
    dom.overlay = el('div', { class: 'overlay', 'aria-hidden': 'true' });
    dom.topicsCol = el('div', { class: 'col topics' });
    const subscribers = el('div', { class: 'col subscribers' }, [heading('colSubscribers', 'tagSubscribers')].concat(N.SUBSCRIBERS.map(buildSub)));
    dom.stage = el('div', { class: 'stage sns-stage' }, [dom.wires, buildPublishers(), dom.topicsCol, subscribers, dom.overlay]);
    const scene = el('section', { class: 'scene sns' }, [
      el('h2', {}, t('snsTitle')),
      el('div', { class: 'tabs', role: 'tablist' }, dom.tabs),
      dom.hint,
      dom.stage,
      el('div', { class: 'footer-row' }, [buildCounters(), el('p', { class: 'bridge' }, t('bridge'))]),
      el('p', { class: 'lesson' }, t('lessonSns')),
    ]);
    container.replaceChildren(scene);
    renderTopics();
  }

  // ------------------------------------------------------------------ rendering

  function policyText(sub) {
    const mode = state.sim.mode;
    if (mode === 'topics') return t('subscribedTo') + ' ' + sub.topics.join(', ');
    if (mode === 'filter' && sub.filter) return JSON.stringify(sub.filter).replace(/:/g, ': ').replace(/,/g, ', ');
    return t('noFilter');
  }

  function itemNode(sub, message, prefix) {
    const text = t('msg.' + message.textKey);
    const icon = ITEM_ICON[sub.kind];
    return el('div', { class: 'item' }, [
      el('span', { class: 'cat' }, CAT_ICON[message.attributes.category]),
      el('span', { class: 'txt' }, (prefix || (icon ? icon + ' ' : '')) + text),
    ]);
  }

  function renderSub(id) {
    if (!dom) return;
    const sim = state.sim;
    const sub = N.SUBSCRIBERS.find((x) => x.id === id);
    const s = dom.subs[id];
    const inbox = sim.inboxes[id];
    const l = sim.loyalty;
    const sig = [sim.mode, inbox.map((m) => m.id).join('.'), state.filteredBy[id], l.queue.length, l.online, C.i18n.getLang()].join('|');
    if (sig === s.sig) return;
    s.sig = sig;

    setText(s.policy, policyText(sub));
    s.policy.classList.toggle('has-filter', sim.mode === 'filter' && Boolean(sub.filter));
    const filtered = state.filteredBy[id];
    setText(s.badge, sim.mode === 'filter' && filtered > 0 ? '⛔ ' + t(filtered > 1 ? 'filteredMany' : 'filteredOne', { n: filtered }) : '');

    if (id === 'loyalty') {
      s.online.setAttribute('aria-pressed', String(l.online));
      setText(s.online, l.online ? '🟢 ' + t('loyaltyOnline') : '⚪ ' + t('loyaltyOffline'));
      const chips = l.queue.slice(0, 8).map((m) => el('span', { class: 'chip' }, CAT_ICON[m.attributes.category]));
      s.queue.replaceChildren(...chips, el('span', { class: 'waiting' }, t('loyaltyWaiting', { n: l.queue.length })));
    }

    const shown = inbox.slice(0, sub.kind === 'lambda' ? 1 : SHOWN_ITEMS);
    if (!shown.length) {
      s.body.replaceChildren(el('div', { class: 'item empty' }, t('nothingYet')));
    } else if (id === 'loyalty') {
      s.body.replaceChildren(...shown.map((m) => el('div', { class: 'item' }, [
        el('span', { class: 'cat' }, '🎁'),
        el('span', { class: 'txt' }, t('loyaltyPoints', { text: t('msg.' + m.textKey) })),
      ])));
    } else {
      s.body.replaceChildren(...shown.map((m) => itemNode(sub, m)));
    }
  }

  function renderCounters() {
    if (!dom) return;
    const sim = state.sim;
    setText(dom.counters.published, String(sim.published));
    setText(dom.counters.delivered, String(sim.delivered));
    setText(dom.counters.filtered, String(sim.filtered));
  }

  function renderAll() {
    const mode = state.sim.mode;
    dom.tabs.forEach((tab, i) => tab.setAttribute('aria-selected', String(N.MODES[i] === mode)));
    setText(dom.hint, t(MODE_TEXT[mode][1]));
    dom.stage.dataset.mode = mode;
    N.SUBSCRIBERS.forEach((s) => renderSub(s.id));
    renderCounters();
    drawWires();
  }

  function topicFor(category) {
    return state.sim.mode === 'topics' ? dom.topicNodes[category] : dom.topicNodes.main;
  }

  // A point on the left or right edge of `node`, in stage (overlay) coordinates.
  function edge(node, side) {
    const r = node.getBoundingClientRect();
    const f = dom.overlay.getBoundingClientRect();
    return { x: (side === 'left' ? r.left : r.right) - f.left, y: r.top - f.top + r.height / 2 };
  }

  function drawWires() {
    if (!dom) return;
    const f = dom.overlay.getBoundingClientRect();
    dom.wires.setAttribute('viewBox', `0 0 ${Math.max(1, f.width)} ${Math.max(1, f.height)}`);
    const lines = [];
    N.CATEGORIES.forEach((c) => lines.push([edge(dom.pubButtons[c], 'right'), edge(topicFor(c), 'left'), 'pub']));
    N.SUBSCRIBERS.forEach((s) => {
      const to = edge(dom.subs[s.id].card, 'left');
      if (state.sim.mode === 'topics') s.topics.forEach((c) => lines.push([edge(dom.topicNodes[c], 'right'), to, 'sub']));
      else lines.push([edge(dom.topicNodes.main, 'right'), to, state.sim.mode === 'filter' && s.filter ? 'sub with-filter' : 'sub']);
    });
    dom.wires.replaceChildren(...lines.map(([a, b, cls]) => {
      const line = document.createElementNS(SVG, 'line');
      line.setAttribute('x1', a.x); line.setAttribute('y1', a.y);
      line.setAttribute('x2', b.x); line.setAttribute('y2', b.y);
      line.setAttribute('class', 'wire ' + cls);
      return line;
    }));
  }

  // ------------------------------------------------------------------ actions

  function envelope(message) {
    const c = message.attributes.category;
    return el('div', { class: 'envelope' }, ['✉️', el('span', { class: 'env-tag' }, 'category: ' + c)]);
  }

  function applyDelivery(item) {
    if (!state.pending.has(item)) return;
    state.pending.delete(item);
    const d = item.delivery;
    N.deliver(state.sim, item.message, d);
    if (!d.delivered) state.filteredBy[d.id] += 1;
    if (dom) {
      renderSub(d.id);
      renderCounters();
      if (d.delivered) U.pulse(dom.subs[d.id].card);
    }
  }

  function publish(category) {
    if (!dom) return;
    const { message, deliveries } = N.publish(state.sim, category);
    renderCounters();
    // With one topic per theme, the other topics never see the message: nothing to deliver or filter.
    const items = deliveries.filter((d) => d.reason !== 'notSubscribed').map((delivery) => ({ message, delivery }));
    items.forEach((it) => state.pending.add(it));
    if (U.reducedMotion()) { items.forEach(applyDelivery); return; }

    const stage = dom;
    const topic = topicFor(category);
    U.pulse(dom.pubButtons[category]);
    U.fly(dom.overlay, envelope(message), edge(dom.pubButtons[category], 'right'), edge(topic, 'left'), { duration: 700 }).then(() => {
      if (dom !== stage) return;
      U.pulse(topic);
      const from = edge(topic, 'right');
      items.forEach((it, i) => {
        const to = edge(dom.subs[it.delivery.id].card, 'left');
        if (it.delivery.delivered) {
          U.fly(dom.overlay, envelope(message), from, to, { duration: 950, delay: i * 70 }).then(() => applyDelivery(it));
        } else {
          const stop = { x: from.x + (to.x - from.x) * 0.22, y: from.y + (to.y - from.y) * 0.22 };
          U.fly(dom.overlay, el('div', { class: 'envelope blocked' }, '⛔'), from, stop, { duration: 900, delay: i * 70, fade: true }).then(() => applyDelivery(it));
        }
      });
    });
  }

  function oneOfEach() {
    N.CATEGORIES.forEach((c, i) => later(() => publish(c), i * 1300));
  }

  function setMode(mode) {
    N.setMode(state.sim, mode);
    renderTopics();
    renderAll();
  }

  // ------------------------------------------------------------------ lifecycle

  function onResize() { drawWires(); }

  function mount(container, options) {
    const opts = options || {};
    if (!state.sim) fresh();
    state.auto = Boolean(opts.auto);
    if (opts.mode && N.MODES.includes(opts.mode)) N.setMode(state.sim, opts.mode);
    build(container);
    renderAll();
    // Fonts and layout can settle after the first paint.
    later(drawWires, 50);
    later(drawWires, 400);
    root.addEventListener('resize', onResize);
    every(() => {
      N.step(state.sim, 100);
      renderSub('loyalty');
    }, 100);
    if (state.auto) {
      const next = () => publish(N.CATEGORIES[state.autoIndex++ % N.CATEGORIES.length]);
      later(next, 300);
      every(next, AUTO_EVERY_MS);
    }
  }

  function unmount() {
    timers.forEach((id) => { clearTimeout(id); clearInterval(id); });
    timers = [];
    root.removeEventListener('resize', onResize);
    dom = null;
    // Messages still in flight are delivered at once: the topic never loses them.
    Array.from(state.pending).forEach(applyDelivery);
  }

  C.snsView = { mount, unmount };
})(typeof globalThis !== 'undefined' ? globalThis : this);
