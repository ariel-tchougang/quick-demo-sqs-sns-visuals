/*
  Coffee Shop — SNS simulation (pure logic, no DOM).

  Mirrors Amazon SNS delivery:
  - "fanout"  : one topic, no filter — every subscriber receives every message;
  - "filter"  : one topic, each subscription has a filter policy on the `category` attribute;
  - "topics"  : one topic per theme — each subscriber subscribes to the topics it wants.
  The loyalty programme subscribes through an SQS queue: messages wait there while it is offline.
  Nothing here calls AWS.
*/
(function (root) {
  'use strict';

  const CATEGORIES = ['coupons', 'trivia', 'new-products'];

  const MESSAGES = {
    coupons: ['coupon1', 'coupon2', 'coupon3'],
    trivia: ['trivia1', 'trivia2', 'trivia3'],
    'new-products': ['product1', 'product2', 'product3'],
  };

  const PUBLISHERS = [
    { id: 'marketing', categories: ['coupons', 'trivia'] },
    { id: 'productTeam', categories: ['new-products'] },
  ];

  // filter: SNS filter policy (attribute-based) used in "filter" mode.
  // topics: topics this subscriber subscribes to in "topics" mode. Same outcome, other design.
  const SUBSCRIBERS = [
    { id: 'alice', kind: 'email', filter: { category: ['coupons'] }, topics: ['coupons'] },
    { id: 'bob', kind: 'sms', filter: { category: ['new-products'] }, topics: ['new-products'] },
    { id: 'app', kind: 'push', filter: null, topics: ['coupons', 'trivia', 'new-products'] },
    { id: 'loyalty', kind: 'sqs', filter: { category: ['coupons'] }, topics: ['coupons'] },
    { id: 'display', kind: 'lambda', filter: { category: ['new-products', 'trivia'] }, topics: ['trivia', 'new-products'] },
  ];

  const MODES = ['fanout', 'filter', 'topics'];
  const INBOX_SIZE = 3;
  const LOYALTY_CONSUME_MS = 1400;

  // Subset of SNS filter-policy semantics: every key must match (AND); a key matches when the
  // attribute value is one of the listed strings (OR). A missing attribute never matches.
  function matches(filter, attributes) {
    if (!filter) return true;
    return Object.keys(filter).every((key) => {
      const value = attributes[key];
      return value !== undefined && filter[key].includes(value);
    });
  }

  function createSim() {
    const inboxes = {};
    SUBSCRIBERS.forEach((s) => { inboxes[s.id] = []; });
    return {
      mode: 'fanout',
      published: 0,
      delivered: 0,
      filtered: 0,
      nextIndex: { coupons: 0, trivia: 0, 'new-products': 0 },
      inboxes,
      loyalty: { queue: [], online: true, clock: 0, processed: 0 },
    };
  }

  function setMode(sim, mode) {
    if (!MODES.includes(mode)) throw new Error('Unknown mode: ' + mode);
    sim.mode = mode;
  }

  function route(mode, message) {
    return SUBSCRIBERS.map((sub) => {
      if (mode === 'fanout') return { id: sub.id, delivered: true, reason: 'noFilter', topic: 'cafe-news' };
      if (mode === 'filter') {
        const ok = matches(sub.filter, message.attributes);
        return { id: sub.id, delivered: ok, reason: ok ? (sub.filter ? 'match' : 'noFilter') : 'filtered', topic: 'cafe-news' };
      }
      const ok = sub.topics.includes(message.attributes.category);
      return { id: sub.id, delivered: ok, reason: ok ? 'subscribed' : 'notSubscribed', topic: message.attributes.category };
    });
  }

  function publish(sim, category) {
    if (!CATEGORIES.includes(category)) throw new Error('Unknown category: ' + category);
    const keys = MESSAGES[category];
    const textKey = keys[sim.nextIndex[category] % keys.length];
    sim.nextIndex[category] += 1;
    sim.published += 1;
    const message = { id: sim.published, textKey, attributes: { category } };
    const deliveries = route(sim.mode, message);
    return { message, deliveries };
  }

  // Applied by the UI when the animation reaches the subscriber, so the screen and the state agree.
  function deliver(sim, message, delivery) {
    if (!delivery.delivered) {
      sim.filtered += 1;
      return;
    }
    sim.delivered += 1;
    if (delivery.id === 'loyalty') {
      sim.loyalty.queue.push(message);
      return;
    }
    const inbox = sim.inboxes[delivery.id];
    inbox.unshift(message);
    if (inbox.length > INBOX_SIZE) inbox.length = INBOX_SIZE;
  }

  function setLoyaltyOnline(sim, online) {
    sim.loyalty.online = Boolean(online);
    sim.loyalty.clock = 0;
  }

  // The loyalty programme polls its queue when online and processes one message at a time.
  function step(sim, dt) {
    const l = sim.loyalty;
    if (!l.online || l.queue.length === 0) {
      l.clock = 0;
      return null;
    }
    l.clock += dt;
    if (l.clock < LOYALTY_CONSUME_MS) return null;
    l.clock = 0;
    const message = l.queue.shift();
    l.processed += 1;
    const inbox = sim.inboxes.loyalty;
    inbox.unshift(message);
    if (inbox.length > INBOX_SIZE) inbox.length = INBOX_SIZE;
    return message;
  }

  const api = {
    CATEGORIES, MESSAGES, PUBLISHERS, SUBSCRIBERS, MODES, LOYALTY_CONSUME_MS,
    matches, createSim, setMode, route, publish, deliver, setLoyaltyOnline, step,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.CoffeeShop = root.CoffeeShop || {};
  root.CoffeeShop.sns = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
