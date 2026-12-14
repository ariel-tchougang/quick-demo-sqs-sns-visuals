/* Coffee Shop — SQS scene: registers, the order line, baristas and the manager's board. */
(function (root) {
  'use strict';

  const C = root.CoffeeShop;
  const S = C.sqs;
  const U = C.ui;
  const el = U.el;
  const setText = U.setText;
  const t = (key, vars) => C.i18n.t(key, vars);

  const QUEUE_SHOWN = 18;
  const BOARD_SHOWN = 10;
  const TICK_MS = 100;
  const LOG_LINES = 5;
  const SPEEDS = [0.5, 1, 2, 3];
  const PRODUCER_ICONS = { register1: '🧾', register2: '🧾', mobileApp: '📱' };
  const BARISTA_ICONS = ['👩‍🍳', '👨‍🍳', '👩‍🍳'];
  const SERVED_FRAMES = [
    { opacity: 1, transform: 'none' },
    { opacity: 1, transform: 'translateY(-6px) scale(1.04)', offset: 0.3 },
    { opacity: 0, transform: 'translateY(-26px) scale(.8)' },
  ];

  // Attract mode (?auto=1): a scripted loop, in simulation time.
  const AUTO = [
    { at: 0, run: (sim) => {
      S.set(sim, 'producers', 2);
      S.set(sim, 'baristas', 2);
      S.set(sim, 'transientRate', 0.2);
      S.set(sim, 'oatOutOfStock', true);
      S.rush(sim, 8);
    } },
    { at: 36000, run: (sim) => S.delivery(sim) },
    { at: 39000, run: (sim) => { S.redrive(sim); S.set(sim, 'transientRate', 0); } },
    { at: 70000, run: () => 'restart' },
  ];

  const state = { sim: null, speed: 1, paused: false, lastSeq: 0, log: [], auto: false, autoStep: 0 };
  let dom = null;
  let flip = null;
  let timer = null;
  let host = null;

  function fresh() {
    state.sim = S.createSim();
    state.lastSeq = 0;
    state.log = [];
    state.autoStep = 0;
  }

  // ------------------------------------------------------------------ building

  function heading(textKey, tagKey) {
    return el('h3', { class: 'col-title' }, [t(textKey), ' ', el('span', { class: 'aws-tag' }, t(tagKey))]);
  }

  function buildProducers() {
    dom.producers = {};
    const cards = S.PRODUCERS.map((id) => {
      const card = el('div', { class: 'card producer' }, [
        el('span', { class: 'big-icon', 'aria-hidden': 'true' }, PRODUCER_ICONS[id]),
        el('span', { class: 'name' }, t(id)),
      ]);
      dom.producers[id] = card;
      return card;
    });
    return el('div', { class: 'col producers' }, [heading('colProducers', 'tagProducers')].concat(cards));
  }

  function buildQueue() {
    dom.lane = el('div', { class: 'lane', 'aria-live': 'off' });
    dom.empty = el('div', { class: 'lane-empty' }, t('emptyQueue'));
    dom.more = el('div', { class: 'lane-more' });
    return el('div', { class: 'col queue' }, [
      heading('colQueue', 'tagQueue'),
      el('div', { class: 'lane-ends' }, [el('span', {}, '← ' + t('laneBack')), el('span', {}, t('laneFront') + ' →')]),
      el('div', { class: 'lane-wrap' }, [dom.lane, dom.empty]),
      dom.more,
      el('ul', { class: 'legend' }, [el('li', {}, t('legendReserved')), el('li', {}, t('legendReceives'))]),
    ]);
  }

  function buildBaristas() {
    dom.baristas = state.sim.baristas.map((b) => {
      const card = {
        status: el('div', { class: 'status' }),
        attempt: el('div', { class: 'attempt' }),
        fill: el('span'),
        toast: el('div', { class: 'toast', 'aria-live': 'polite' }),
      };
      card.root = el('div', { class: 'card barista' }, [
        el('div', { class: 'who' }, [el('span', { class: 'big-icon', 'aria-hidden': 'true' }, BARISTA_ICONS[b.index]), t('barista', { n: b.index + 1 })]),
        card.status,
        el('div', { class: 'bar' }, card.fill),
        card.attempt,
        card.toast,
      ]);
      return card;
    });
    dom.autoLine = el('div', { class: 'group-line' });
    return el('div', { class: 'col baristas' }, [heading('colConsumers', 'tagConsumers'), dom.autoLine].concat(dom.baristas.map((c) => c.root)));
  }

  function buildBoard() {
    dom.pins = el('div', { class: 'pins' });
    dom.boardEmpty = el('div', { class: 'board-empty' }, t('boardEmpty'));
    dom.boardMore = el('div', { class: 'board-more' });
    dom.stock = el('div', { class: 'stock' });
    dom.delivery = el('button', { class: 'btn', type: 'button', onclick: () => { S.delivery(state.sim); render(); } }, t('delivery'));
    dom.redrive = el('button', { class: 'btn primary', type: 'button', onclick: () => { S.redrive(state.sim); render(); } }, t('redrive'));
    return el('div', { class: 'board' }, [
      el('div', { class: 'board-head' }, [
        el('h3', { class: 'col-title' }, ['📌 ', t('boardTitle'), ' ', el('span', { class: 'aws-tag' }, t('boardTag'))]),
      ]),
      el('div', { class: 'cork' }, [dom.pins, dom.boardEmpty, dom.boardMore]),
      el('div', { class: 'manager' }, [
        el('span', { class: 'who' }, ['👩‍💼 ', t('manager')]),
        dom.stock,
        dom.delivery,
        dom.redrive,
      ]),
    ]);
  }

  function stepper(labelKey, key) {
    const [min, max] = S.LIMITS[key];
    const value = el('output', { class: 'val' });
    const change = (d) => { S.set(state.sim, key, state.sim.settings[key] + d); render(); };
    const minus = el('button', { class: 'btn sq', type: 'button', 'aria-label': t(labelKey) + ' −', onclick: () => change(-1) }, '−');
    const plus = el('button', { class: 'btn sq', type: 'button', 'aria-label': t(labelKey) + ' +', onclick: () => change(1) }, '+');
    dom.refresh.push(() => {
      const v = state.sim.settings[key];
      setText(value, String(v));
      minus.disabled = v <= min;
      plus.disabled = v >= max;
    });
    return el('div', { class: 'ctl' }, [el('span', { class: 'lbl' }, t(labelKey)), el('div', { class: 'stepper' }, [minus, value, plus])]);
  }

  function toggle(labelKey, key) {
    const button = el('button', { class: 'btn toggle', type: 'button', onclick: () => { S.set(state.sim, key, !state.sim.settings[key]); render(); } }, t(labelKey));
    dom.refresh.push(() => button.setAttribute('aria-pressed', String(state.sim.settings[key])));
    return button;
  }

  function slider() {
    const label = el('span', { class: 'lbl' });
    const input = el('input', { type: 'range', min: '0', max: '50', step: '5', 'aria-label': t('ctlSpills') });
    input.addEventListener('input', () => { S.set(state.sim, 'transientRate', Number(input.value) / 100); render(); });
    dom.refresh.push(() => {
      const pct = Math.round(state.sim.settings.transientRate * 100);
      setText(label, t('ctlSpills') + ' · ' + pct + ' %');
      if (document.activeElement !== input) input.value = String(pct);
    });
    return el('div', { class: 'ctl ctl-range' }, [label, input]);
  }

  function speedControl() {
    const buttons = SPEEDS.map((s) => el('button', { class: 'btn seg', type: 'button', onclick: () => { state.speed = s; render(); } }, (s === 0.5 ? '½' : s) + '×'));
    dom.refresh.push(() => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(SPEEDS[i] === state.speed))));
    return el('div', { class: 'ctl' }, [el('span', { class: 'lbl' }, t('ctlSpeed')), el('div', { class: 'segmented' }, buttons)]);
  }

  function buildControls() {
    const auto = el('button', { class: 'btn toggle', type: 'button', onclick: () => { S.set(state.sim, 'autoScaling', !state.sim.settings.autoScaling); render(); } });
    const manual = stepper('ctlBaristas', 'baristas');
    const target = stepper('ctlAsTarget', 'asTarget');
    const pause = el('button', { class: 'btn toggle', type: 'button', onclick: () => { state.paused = !state.paused; render(); } });
    dom.refresh.push(() => {
      const on = state.sim.settings.autoScaling;
      setText(auto, t(on ? 'autoOnLabel' : 'autoOffLabel'));
      auto.setAttribute('aria-pressed', String(on));
      manual.hidden = on;
      target.hidden = !on;
      setText(pause, t(state.paused ? 'ctlResume' : 'ctlPause'));
      pause.setAttribute('aria-pressed', String(state.paused));
    });
    return el('div', { class: 'controls' }, [
      stepper('ctlProducers', 'producers'),
      auto,
      manual,
      target,
      toggle('ctlBreak', 'paused'),
      el('button', { class: 'btn', type: 'button', onclick: () => { S.rush(state.sim, 20); render(); } }, t('ctlRush')),
      slider(),
      toggle('ctlOat', 'oatOutOfStock'),
      stepper('ctlAttempts', 'maxAttempts'),
      speedControl(),
      pause,
      el('button', { class: 'btn ghost', type: 'button', onclick: reset }, t('ctlReset')),
    ]);
  }

  function buildCounters() {
    dom.counters = {};
    const items = [['inQueue', 'cInQueue'], ['reserved', 'cReserved'], ['served', 'cServed'], ['board', 'cBoard']].map(([key, label]) => {
      dom.counters[key] = el('strong');
      return el('div', { class: 'counter c-' + key }, [dom.counters[key], el('span', {}, t(label))]);
    });
    return el('div', { class: 'counters' }, items);
  }

  function build(container) {
    dom = { refresh: [] };
    dom.overlay = el('div', { class: 'overlay', 'aria-hidden': 'true' });
    flip = U.createFlip(dom.overlay);
    dom.log = el('ol', { class: 'log', 'aria-live': 'polite' });
    const scene = el('section', { class: 'scene sqs' }, [
      el('h2', {}, t('sqsTitle')),
      el('div', { class: 'stage sqs-stage' }, [buildProducers(), buildQueue(), buildBaristas(), buildBoard(), dom.overlay]),
      buildControls(),
      el('div', { class: 'footer-row' }, [buildCounters(), dom.log]),
      el('p', { class: 'lesson' }, t('lessonSqs')),
      el('p', { class: 'next-link' }, el('a', { href: 'https://ariel-tchougang.github.io/quick-demo-elb-asg-visuals/' }, t('sqsToElb'))),
    ]);
    container.replaceChildren(scene);
  }

  // ------------------------------------------------------------------ rendering

  function reasonText(reason) {
    return t(reason === 'outOfStock' ? 'reasonOutOfStock' : 'reasonSpilled');
  }

  function meta(tk) {
    if (tk.status === 'board') return (tk.reason === 'outOfStock' ? '🚫 ' : '💧 ') + reasonText(tk.reason) + ' · ×' + tk.receives;
    const parts = [];
    if (tk.status === 'reserved') parts.push('🔒 ' + t('reservedBy', { n: tk.barista + 1 }));
    if (tk.receives > 0) parts.push('↻' + tk.receives);
    return parts.join(' · ');
  }

  function ticketNode(id) {
    const tk = state.sim.tickets[id];
    let n = flip.get(id);
    if (!n) {
      n = flip.add(id, el('div', { class: 'ticket' }, [el('span', { class: 'tid' }), el('span', { class: 'drink' }), el('span', { class: 'meta' })]));
    }
    n.classList.toggle('oat', tk.oat);
    n.classList.toggle('reserved', tk.status === 'reserved');
    n.classList.toggle('pinned', tk.status === 'board');
    setText(n.children[0], '#' + tk.id);
    setText(n.children[1], t('drinks.' + tk.drink));
    setText(n.children[2], meta(tk));
    return n;
  }

  function addLog(text) {
    state.log.unshift(text);
    if (state.log.length > LOG_LINES) state.log.length = LOG_LINES;
  }

  function toast(index, text, kind) {
    const card = dom.baristas[index];
    if (!card) return;
    card.toast.textContent = text;
    card.toast.className = 'toast ' + kind;
    card.toast.animate([{ opacity: 0 }, { opacity: 1, offset: 0.1 }, { opacity: 1, offset: 0.8 }, { opacity: 0 }], { duration: 2200, fill: 'forwards' });
  }

  function onEvent(e, inRush) {
    const b = e.barista + 1;
    switch (e.type) {
      case 'ordered':
        U.pulse(dom.producers[e.source]);
        if (!inRush) addLog(t('logOrdered', { source: t(e.source), id: e.id }));
        break;
      case 'received': addLog(t('logReceived', { b, id: e.id, n: e.attempt })); break;
      case 'served':
        toast(e.barista, t('toastServed'), 'ok');
        addLog(t('logServed', { b, id: e.id }));
        break;
      case 'retry':
        toast(e.barista, t(e.reason === 'spilled' ? 'toastSpilled' : 'toastOut'), 'warn');
        addLog(t('logRetry', { b, id: e.id, reason: reasonText(e.reason) }));
        break;
      case 'toBoard':
        toast(e.barista, t('toastPinned'), 'bad');
        addLog(t('logToBoard', { id: e.id, n: e.attempts, reason: reasonText(e.reason) }));
        break;
      case 'rush': addLog(t('logRush', { n: e.count })); break;
      case 'delivery': addLog(t('logDelivery')); break;
      case 'outOfStock': addLog(t('logOutOfStock')); break;
      case 'redrive': addLog(t(e.stillOutOfStock ? 'logRedriveWarn' : 'logRedrive', { n: e.count })); break;
      case 'scaleOut': addLog(t('logScaleOutSqs', { from: e.from, to: e.to, load: e.load, target: state.sim.settings.asTarget })); break;
      case 'scaleIn': addLog(t('logScaleIn', { from: e.from, to: e.to })); break;
      case 'ready': addLog(t('logReady', { b: e.barista + 1 })); break;
      case 'autoOn': addLog(t('logAutoOn')); break;
      case 'autoOff': addLog(t('logAutoOff')); break;
      default: break;
    }
  }

  function drain() {
    const news = state.sim.events.filter((e) => e.seq > state.lastSeq);
    if (!news.length) return;
    state.lastSeq = news[news.length - 1].seq;
    const inRush = news.some((e) => e.type === 'rush');
    news.forEach((e) => onEvent(e, inRush));
  }

  function render() {
    if (!dom) return;
    const sim = state.sim;
    const s = sim.settings;
    drain();

    flip.run(() => {
      flip.keys().forEach((key) => { if (!sim.tickets[key]) flip.leave(key, SERVED_FRAMES); });
      U.syncChildren(dom.lane, sim.queue.slice(0, QUEUE_SHOWN).map(ticketNode));
      U.syncChildren(dom.pins, sim.board.slice(0, BOARD_SHOWN).map(ticketNode));
    }, (key) => {
      const tk = sim.tickets[key];
      return tk && tk.receives === 0 && tk.status === 'visible' ? dom.producers[tk.source] : null;
    });

    const c = S.counts(sim);
    dom.empty.hidden = c.inQueue > 0;
    setText(dom.more, c.inQueue > QUEUE_SHOWN ? t('more', { n: c.inQueue - QUEUE_SHOWN }) : '');
    dom.boardEmpty.hidden = c.board > 0;
    setText(dom.boardMore, c.board > BOARD_SHOWN ? t('more', { n: c.board - BOARD_SHOWN }) : '');

    S.PRODUCERS.forEach((id, i) => dom.producers[id].classList.toggle('off', i >= s.producers));

    sim.baristas.forEach((b, i) => {
      const card = dom.baristas[i];
      const tk = b.ticketId !== null ? sim.tickets[b.ticketId] : null;
      const active = i < s.baristas;
      card.root.classList.toggle('off', !active && !tk);
      card.root.classList.toggle('busy', Boolean(tk));
      const arriving = active && b.readyIn > 0;
      card.root.classList.toggle('arriving', arriving);
      let status;
      if (tk) status = t('making', { id: tk.id }) + ' · ' + t('drinks.' + tk.drink);
      else if (!active) status = t('off');
      else if (arriving) status = t('stLaunching');
      else if (s.paused) status = t('onBreak');
      else status = t('idle');
      setText(card.status, status);
      setText(card.attempt, tk ? t('attempt', { n: tk.receives }) + ' / ' + s.maxAttempts : '');
      card.fill.style.width = tk ? Math.min(100, (b.elapsed / b.duration) * 100) + '%'
        : arriving ? Math.min(100, (1 - b.readyIn / s.warmupMs) * 100) + '%' : '0%';
    });

    setText(dom.autoLine, s.autoScaling ? t('sqsAutoLine', { d: s.baristas, b: c.visible, t: s.asTarget }) : '');
    setText(dom.stock, t('oatStock', { state: t(s.oatOutOfStock ? 'stockOut' : 'stockIn') }));
    dom.stock.classList.toggle('out', s.oatOutOfStock);
    dom.delivery.disabled = !s.oatOutOfStock;
    dom.redrive.disabled = c.board === 0;

    Object.keys(dom.counters).forEach((key) => setText(dom.counters[key], String(c[key])));
    dom.refresh.forEach((fn) => fn());
    U.syncChildren(dom.log, state.log.map((line, i) => {
      const li = dom.log.children[i] || el('li');
      setText(li, line);
      return li;
    }));
  }

  // ------------------------------------------------------------------ loop

  function tick() {
    if (state.paused) return;
    const sim = state.sim;
    if (state.auto) {
      while (state.autoStep < AUTO.length && sim.now >= AUTO[state.autoStep].at) {
        if (AUTO[state.autoStep++].run(sim) === 'restart') { reset(); return; }
      }
    }
    let left = TICK_MS * state.speed;
    while (left > 0) {
      const dt = Math.min(TICK_MS, left);
      S.step(sim, dt);
      left -= dt;
    }
    render();
  }

  function reset() {
    fresh();
    if (host) { build(host); render(); }
  }

  function mount(container, options) {
    host = container;
    const opts = options || {};
    state.auto = Boolean(opts.auto);
    state.paused = false;
    if (!state.sim || opts.auto) fresh();
    if (opts.auto) state.speed = 2;
    build(container);
    render();
    timer = setInterval(tick, TICK_MS);
  }

  function unmount() {
    clearInterval(timer);
    timer = null;
    dom = null;
    host = null;
    if (flip) flip.clear();
  }

  C.sqsView = { mount, unmount };
})(typeof globalThis !== 'undefined' ? globalThis : this);
