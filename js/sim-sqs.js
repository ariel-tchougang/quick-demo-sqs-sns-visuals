/*
  Coffee Shop — SQS simulation (pure logic, no DOM).

  Mirrors the behaviour of an Amazon SQS standard queue with a dead-letter queue:
  - a received message stays in the queue but is invisible to other consumers ("reserved");
  - a consumer deletes the message after success; otherwise it becomes visible again;
  - after `maxAttempts` receives without success (maxReceiveCount), it moves to the DLQ
    (the manager's board);
  - a redrive moves the DLQ messages back to the source queue.
  With Auto Scaling on, a target-tracking policy (autoscaler.js) sets the number of baristas from
  the backlog per barista (tickets waiting / baristas), the metric AWS documents for scaling SQS
  consumers; a new barista goes through a warm-up before taking tickets.
  Nothing here calls AWS.
*/
(function (root) {
  'use strict';

  const AS = (typeof module !== 'undefined' && module.exports && typeof require === 'function')
    ? require('./autoscaler.js')
    : root.CoffeeShop.autoscaler;

  const DRINKS = [
    { key: 'latte', oat: false },
    { key: 'cappuccino', oat: false },
    { key: 'espresso', oat: false },
    { key: 'mocha', oat: false },
    { key: 'oatLatte', oat: true },
    { key: 'oatCappuccino', oat: true },
  ];

  const PRODUCERS = ['register1', 'register2', 'mobileApp'];
  const LIMITS = { producers: [0, 3], baristas: [0, 3], maxAttempts: [1, 5], transientRate: [0, 0.5],
    asMin: [1, 3], asMax: [1, 3], asTarget: [1, 10] };

  const DEFAULTS = {
    producers: 1,
    baristas: 1,
    paused: false,          // baristas on a break: they finish the current drink, then take nothing
    transientRate: 0,       // share of drinks that fail once for a passing reason (spilled milk)
    oatOutOfStock: false,   // oat drinks fail every time while true (a "poison" message)
    maxAttempts: 2,         // maxReceiveCount
    orderEveryMs: 2600,     // average time between two orders, per producer
    brewMs: 3200,           // average time to make a drink
    oatShare: 0.25,         // share of orders that use oat milk
    autoScaling: false,     // off: baristas are set by hand (the scene's original behaviour)
    asMin: 1,
    asMax: 3,
    asTarget: 3,            // tickets waiting per barista: ~10 s acceptable wait / ~3 s per drink
    warmupMs: 4000,         // a new barista arrives and puts on an apron
    evaluateEveryMs: 2000,
    scaleInAfterMs: 10000,
  };

  function clamp(value, [min, max]) {
    return Math.min(max, Math.max(min, value));
  }

  function createSimBase(settings, rng) {
    const s = Object.assign({}, DEFAULTS, settings || {});
    return {
      now: 0,
      nextId: 1,
      tickets: {},
      queue: [],     // ids in the queue, visible AND reserved, in line order
      board: [],     // ids in the dead-letter queue
      served: 0,
      events: [],
      settings: s,
      rng: rng || Math.random,
      producerClock: PRODUCERS.map((_, i) => 400 + (i * s.orderEveryMs) / PRODUCERS.length),
      baristas: [0, 1, 2].map((index) => ({ index, ticketId: null, elapsed: 0, duration: 0, readyIn: 0 })),
      scaler: AS.createScaler({ min: s.asMin, max: s.asMax, target: s.asTarget,
        evaluateEveryMs: s.evaluateEveryMs, scaleInAfterMs: s.scaleInAfterMs }),
    };
  }

  function createSimWithScaling(settings, rng) {
    const sim = createSimBase(settings, rng);
    const s = sim.settings;
    if (s.autoScaling) {
      sim.scaler.desired = Math.min(s.asMax, Math.max(s.asMin, s.baristas));
      s.baristas = sim.scaler.desired;
      for (const b of sim.baristas) b.readyIn = b.index < s.baristas ? 0 : s.warmupMs;
    }
    return sim;
  }

  function emit(sim, type, data) {
    sim.events.push(Object.assign({ type, at: sim.now, seq: sim.events.length ? sim.events[sim.events.length - 1].seq + 1 : 1 }, data));
    if (sim.events.length > 200) sim.events.splice(0, sim.events.length - 200);
  }

  function removeFrom(list, id) {
    const i = list.indexOf(id);
    if (i >= 0) list.splice(i, 1);
  }

  function newTicket(sim, source) {
    const oat = sim.rng() < sim.settings.oatShare;
    const pool = DRINKS.filter((d) => d.oat === oat);
    const drink = pool[Math.floor(sim.rng() * pool.length) % pool.length];
    const id = sim.nextId++;
    sim.tickets[id] = { id, drink: drink.key, oat: drink.oat, source, receives: 0, status: 'visible', barista: null, reason: null };
    sim.queue.push(id);
    emit(sim, 'ordered', { id, source });
    return id;
  }

  function take(sim, barista) {
    const id = sim.queue.find((x) => sim.tickets[x].status === 'visible');
    if (id === undefined) return false;
    const t = sim.tickets[id];
    t.status = 'reserved';
    t.receives += 1;
    t.barista = barista.index;
    barista.ticketId = id;
    barista.elapsed = 0;
    barista.duration = sim.settings.brewMs * (0.75 + 0.5 * sim.rng());
    emit(sim, 'received', { id, barista: barista.index, attempt: t.receives });
    return true;
  }

  function finish(sim, barista) {
    const t = sim.tickets[barista.ticketId];
    const s = sim.settings;
    barista.ticketId = null;
    t.barista = null;
    const permanent = t.oat && s.oatOutOfStock;
    const transient = !permanent && sim.rng() < s.transientRate;

    if (!permanent && !transient) {
      removeFrom(sim.queue, t.id);
      delete sim.tickets[t.id];
      sim.served += 1;
      emit(sim, 'served', { id: t.id, barista: barista.index, drink: t.drink });
      return;
    }

    const reason = permanent ? 'outOfStock' : 'spilled';
    removeFrom(sim.queue, t.id);
    if (t.receives >= s.maxAttempts) {
      t.status = 'board';
      t.reason = reason;
      sim.board.push(t.id);
      emit(sim, 'toBoard', { id: t.id, barista: barista.index, reason, attempts: t.receives, drink: t.drink });
    } else {
      // Not deleted: the message becomes visible again. Shown at the back of the line.
      t.status = 'visible';
      sim.queue.push(t.id);
      emit(sim, 'retry', { id: t.id, barista: barista.index, reason, attempt: t.receives, drink: t.drink });
    }
  }

  function step(sim, dt) {
    const s = sim.settings;
    sim.now += dt;

    for (let i = 0; i < PRODUCERS.length; i++) {
      if (i >= s.producers) continue;
      sim.producerClock[i] -= dt;
      if (sim.producerClock[i] <= 0) {
        newTicket(sim, PRODUCERS[i]);
        sim.producerClock[i] += s.orderEveryMs * (0.8 + 0.4 * sim.rng());
      }
    }

    if (s.autoScaling) {
      const decision = AS.evaluate(sim.scaler, dt, counts(sim).visible);
      if (decision) {
        s.baristas = sim.scaler.desired;
        emit(sim, decision.action === 'out' ? 'scaleOut' : 'scaleIn', { from: decision.from, to: decision.to, load: decision.load });
      }
    }

    for (const b of sim.baristas) {
      if (b.ticketId !== null) {
        b.elapsed += dt;
        if (b.elapsed >= b.duration) finish(sim, b);
      }
      const active = b.index < s.baristas;
      if (s.autoScaling) {
        if (!active) b.readyIn = s.warmupMs;          // will need a warm-up if called back
        else if (b.readyIn > 0) {
          b.readyIn -= dt;
          if (b.readyIn <= 0) { b.readyIn = 0; emit(sim, 'ready', { barista: b.index }); }
        }
      }
      // A barista beyond the active count finishes the current drink, then stops.
      if (b.ticketId === null && active && b.readyIn === 0 && !s.paused) take(sim, b);
    }
  }

  function rush(sim, count) {
    const n = count || 20;
    for (let i = 0; i < n; i++) newTicket(sim, PRODUCERS[i % PRODUCERS.length]);
    emit(sim, 'rush', { count: n });
  }

  function delivery(sim) {
    const was = sim.settings.oatOutOfStock;
    sim.settings.oatOutOfStock = false;
    emit(sim, 'delivery', { was });
  }

  function redrive(sim) {
    const ids = sim.board.splice(0);
    for (const id of ids) {
      const t = sim.tickets[id];
      t.status = 'visible';
      t.receives = 0;
      t.reason = null;
      sim.queue.push(id);
    }
    emit(sim, 'redrive', { count: ids.length, stillOutOfStock: sim.settings.oatOutOfStock });
    return ids.length;
  }

  function set(sim, key, value) {
    const s = sim.settings;
    if (key in LIMITS) s[key] = clamp(Number(value), LIMITS[key]);
    else if (key === 'paused' || key === 'oatOutOfStock') s[key] = Boolean(value);
    else if (key === 'autoScaling') {
      s.autoScaling = Boolean(value);
      if (s.autoScaling) {
        // The policy starts from the current team.
        sim.scaler.desired = clamp(s.baristas, [s.asMin, s.asMax]);
        s.baristas = sim.scaler.desired;
        for (const b of sim.baristas) b.readyIn = b.index < s.baristas ? 0 : s.warmupMs;
      } else {
        for (const b of sim.baristas) b.readyIn = 0;
      }
      emit(sim, s.autoScaling ? 'autoOn' : 'autoOff', {});
    } else throw new Error('Unknown setting: ' + key);
    if (key === 'oatOutOfStock') emit(sim, s.oatOutOfStock ? 'outOfStock' : 'delivery', {});
    if (key === 'asMin' && s.asMax < s.asMin) s.asMax = s.asMin;
    if (key === 'asMax' && s.asMin > s.asMax) s.asMin = s.asMax;
    if (key === 'asMin' || key === 'asMax' || key === 'asTarget') {
      AS.configure(sim.scaler, 'min', s.asMin);
      AS.configure(sim.scaler, 'max', s.asMax);
      AS.configure(sim.scaler, 'target', s.asTarget);
      if (s.autoScaling) s.baristas = sim.scaler.desired;
    }
    return s[key];
  }

  function counts(sim) {
    let visible = 0;
    let reserved = 0;
    for (const id of sim.queue) {
      if (sim.tickets[id].status === 'visible') visible++;
      else reserved++;
    }
    const arriving = sim.baristas.filter((b) => b.index < sim.settings.baristas && b.readyIn > 0).length;
    return { visible, reserved, inQueue: visible + reserved, board: sim.board.length, served: sim.served,
      desired: sim.settings.baristas, arriving };
  }

  const createSim = createSimWithScaling;
  const api = { DRINKS, PRODUCERS, LIMITS, DEFAULTS, createSim, step, rush, delivery, redrive, set, counts };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CoffeeShop = root.CoffeeShop || {};
  root.CoffeeShop.sqs = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
