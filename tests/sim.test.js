'use strict';
// Run from coffee-shop/:  node --test tests/
const test = require('node:test');
const assert = require('node:assert/strict');
const sqs = require('../js/sim-sqs.js');
const sns = require('../js/sim-sns.js');

// rng that returns the given values in turn, then repeats the last one.
function scripted(...values) {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
}

// A queue with one barista and no automatic producer, so each test controls every order.
function quietSim(settings, rng) {
  return sqs.createSim(Object.assign({ producers: 0, baristas: 1, brewMs: 1000 }, settings), rng || scripted(0.5));
}

function runFor(sim, ms) {
  for (let t = 0; t < ms; t += 100) sqs.step(sim, 100);
}

function addOrder(sim, oat) {
  // newTicket draws: oat? then which drink; 0.0 => oat, 0.99 => not oat.
  const rng = sim.rng;
  sim.rng = scripted(oat ? 0.0 : 0.99, 0.0);
  sqs.rush(sim, 1);
  sim.rng = rng;
  return sim.nextId - 1;
}

// ------------------------------------------------------------------ SQS

test('a received ticket stays in the queue, reserved and invisible to others', () => {
  const sim = quietSim({ baristas: 2 });
  const id = addOrder(sim, false);
  sqs.step(sim, 100);
  assert.equal(sim.tickets[id].status, 'reserved');
  assert.deepEqual(sim.queue, [id], 'still in the queue');
  assert.equal(sim.tickets[id].receives, 1);
  const busy = sim.baristas.filter((b) => b.ticketId !== null);
  assert.equal(busy.length, 1, 'only one barista can take it');
});

test('success deletes the ticket and counts it as served', () => {
  const sim = quietSim({ transientRate: 0 });
  const id = addOrder(sim, false);
  runFor(sim, 2000);
  assert.equal(sim.tickets[id], undefined);
  assert.equal(sim.served, 1);
  assert.equal(sqs.counts(sim).inQueue, 0);
});

test('a passing failure puts the ticket back in the queue, then it is served', () => {
  // brew duration draw, then transient draw (0.0 < 0.5 => spilled), then later draws succeed.
  const sim = quietSim({ transientRate: 0.5, maxAttempts: 2 }, scripted(0.5, 0.0, 0.5, 0.9));
  const id = addOrder(sim, false);
  runFor(sim, 1500);
  const retry = sim.events.find((e) => e.type === 'retry');
  assert.ok(retry, 'a retry happened');
  assert.equal(retry.reason, 'spilled');
  runFor(sim, 2000);
  assert.equal(sim.served, 1, 'served on the second attempt');
  assert.equal(sim.board.length, 0);
  assert.equal(sim.tickets[id], undefined);
});

test('a permanent failure ends on the board after maxAttempts receives', () => {
  const sim = quietSim({ oatOutOfStock: true, maxAttempts: 2 });
  const id = addOrder(sim, true);
  runFor(sim, 5000);
  assert.deepEqual(sim.board, [id]);
  assert.equal(sim.tickets[id].status, 'board');
  assert.equal(sim.tickets[id].reason, 'outOfStock');
  assert.equal(sim.tickets[id].receives, 2);
  assert.equal(sim.queue.length, 0, 'it no longer blocks the queue');
  const types = sim.events.map((e) => e.type);
  assert.ok(types.indexOf('retry') < types.indexOf('toBoard'));
});

test('with maxAttempts = 1, a single failure goes straight to the board', () => {
  const sim = quietSim({ oatOutOfStock: true, maxAttempts: 1 });
  addOrder(sim, true);
  runFor(sim, 2000);
  assert.equal(sim.board.length, 1);
  assert.equal(sim.events.filter((e) => e.type === 'retry').length, 0);
});

test('non-oat orders keep flowing while oat milk is out of stock', () => {
  const sim = quietSim({ oatOutOfStock: true, maxAttempts: 2 });
  addOrder(sim, true);
  addOrder(sim, false);
  addOrder(sim, false);
  runFor(sim, 8000);
  assert.equal(sim.served, 2);
  assert.equal(sim.board.length, 1);
});

test('redrive without a delivery sends the tickets back to the board', () => {
  const sim = quietSim({ oatOutOfStock: true, maxAttempts: 2 });
  addOrder(sim, true);
  runFor(sim, 5000);
  assert.equal(sqs.redrive(sim), 1);
  assert.equal(sim.board.length, 0);
  runFor(sim, 5000);
  assert.equal(sim.board.length, 1, 'back on the board: the cause was not fixed');
  assert.equal(sim.events.filter((e) => e.type === 'redrive')[0].stillOutOfStock, true);
});

test('delivery, then redrive: the board is served', () => {
  const sim = quietSim({ oatOutOfStock: true, maxAttempts: 2 });
  addOrder(sim, true);
  addOrder(sim, true);
  runFor(sim, 10000);
  assert.equal(sim.board.length, 2);
  sqs.delivery(sim);
  sqs.redrive(sim);
  const redriven = sim.queue.map((id) => sim.tickets[id]);
  assert.ok(redriven.every((t) => t.receives === 0 && t.status === 'visible'));
  runFor(sim, 5000);
  assert.equal(sim.served, 2);
  assert.equal(sim.board.length, 0);
});

test('baristas on a break finish the current drink, then take nothing', () => {
  const sim = quietSim({ baristas: 1 });
  addOrder(sim, false);
  addOrder(sim, false);
  sqs.step(sim, 100);
  sqs.set(sim, 'paused', true);
  runFor(sim, 5000);
  assert.equal(sim.served, 1, 'the drink in progress was finished');
  assert.equal(sqs.counts(sim).visible, 1, 'the other one waits in the queue');
  sqs.set(sim, 'paused', false);
  runFor(sim, 2000);
  assert.equal(sim.served, 2);
});

test('producers add orders on their own, and the queue absorbs them when nobody serves', () => {
  const sim = sqs.createSim({ producers: 3, baristas: 0, orderEveryMs: 1000 }, scripted(0.5));
  runFor(sim, 10000);
  assert.ok(sqs.counts(sim).inQueue >= 25, 'orders pile up, none is lost');
  assert.equal(sim.served, 0);
});

test('rush adds 20 orders at once; more baristas empty the queue faster', () => {
  const one = quietSim({ baristas: 1 });
  const three = quietSim({ baristas: 3 });
  sqs.rush(one, 20);
  sqs.rush(three, 20);
  runFor(one, 6000);
  runFor(three, 6000);
  assert.ok(three.served > one.served * 2, `${three.served} vs ${one.served}`);
});

test('settings are clamped and validated', () => {
  const sim = quietSim();
  assert.equal(sqs.set(sim, 'baristas', 9), 3);
  assert.equal(sqs.set(sim, 'maxAttempts', 0), 1);
  assert.equal(sqs.set(sim, 'transientRate', 0.9), 0.5);
  assert.throws(() => sqs.set(sim, 'colour', 1), /Unknown setting/);
});

// ------------------------------------------------------------------ SNS

test('filter policy matching: OR inside a key, AND across keys, missing attribute never matches', () => {
  assert.equal(sns.matches(null, { category: 'coupons' }), true);
  assert.equal(sns.matches({ category: ['coupons', 'trivia'] }, { category: 'trivia' }), true);
  assert.equal(sns.matches({ category: ['coupons'] }, { category: 'trivia' }), false);
  assert.equal(sns.matches({ category: ['coupons'], size: ['large'] }, { category: 'coupons' }), false);
  assert.equal(sns.matches({ category: ['coupons'], size: ['large'] }, { category: 'coupons', size: 'large' }), true);
});

test('fanout: every subscriber receives every message', () => {
  const sim = sns.createSim();
  const { deliveries } = sns.publish(sim, 'trivia');
  assert.equal(deliveries.length, sns.SUBSCRIBERS.length);
  assert.ok(deliveries.every((d) => d.delivered));
});

test('filter: each subscriber only gets what matches its policy', () => {
  const sim = sns.createSim();
  sns.setMode(sim, 'filter');
  const got = (cat) => sns.publish(sim, cat).deliveries.filter((d) => d.delivered).map((d) => d.id).sort();
  assert.deepEqual(got('coupons'), ['alice', 'app', 'loyalty']);
  assert.deepEqual(got('trivia'), ['app', 'display']);
  assert.deepEqual(got('new-products'), ['app', 'bob', 'display']);
});

test('one topic per theme gives the same result as one filtered topic', () => {
  for (const cat of sns.CATEGORIES) {
    const pick = (mode) => sns.route(mode, { attributes: { category: cat } }).filter((d) => d.delivered).map((d) => d.id).sort();
    assert.deepEqual(pick('topics'), pick('filter'), cat);
  }
});

test('messages cycle through the catalogue of each category', () => {
  const sim = sns.createSim();
  const keys = [1, 2, 3, 4].map(() => sns.publish(sim, 'coupons').message.textKey);
  assert.deepEqual(keys, ['coupon1', 'coupon2', 'coupon3', 'coupon1']);
});

test('inboxes keep the latest messages; filtered deliveries are only counted', () => {
  const sim = sns.createSim();
  sns.setMode(sim, 'filter');
  for (let i = 0; i < 5; i++) {
    const { message, deliveries } = sns.publish(sim, 'coupons');
    deliveries.forEach((d) => sns.deliver(sim, message, d));
  }
  assert.equal(sim.inboxes.alice.length, 3);
  assert.equal(sim.inboxes.alice[0].id, 5, 'newest first');
  assert.equal(sim.inboxes.bob.length, 0);
  assert.equal(sim.filtered, 5 * 2, 'bob and display filtered out each time');
});

test('the loyalty queue holds messages while offline and drains when back online', () => {
  const sim = sns.createSim();
  sns.setLoyaltyOnline(sim, false);
  for (let i = 0; i < 3; i++) {
    const { message, deliveries } = sns.publish(sim, 'coupons');
    deliveries.forEach((d) => sns.deliver(sim, message, d));
  }
  for (let t = 0; t < 10000; t += 100) sns.step(sim, 100);
  assert.equal(sim.loyalty.queue.length, 3, 'nothing lost, nothing processed');
  sns.setLoyaltyOnline(sim, true);
  for (let t = 0; t < 3 * sns.LOYALTY_CONSUME_MS + 100; t += 100) sns.step(sim, 100);
  assert.equal(sim.loyalty.queue.length, 0);
  assert.equal(sim.loyalty.processed, 3);
});

test('unknown mode or category is rejected', () => {
  const sim = sns.createSim();
  assert.throws(() => sns.setMode(sim, 'broadcast'), /Unknown mode/);
  assert.throws(() => sns.publish(sim, 'weather'), /Unknown category/);
});

// ------------------------------------------------------------------ SQS + Auto Scaling

test('auto scaling on: the backlog per barista calls in more baristas, after a warm-up', () => {
  const sim = quietSim({ autoScaling: true, asMin: 1, asMax: 3, asTarget: 3, warmupMs: 3000, baristas: 1 });
  sqs.rush(sim, 12);
  runFor(sim, 2000);
  assert.equal(sim.settings.baristas, 3, 'needs ceil(backlog / 3), capped at max 3');
  assert.ok(sim.events.some((e) => e.type === 'scaleOut'));
  assert.equal(sim.baristas[2].ticketId, null, 'still putting on the apron');
  assert.ok(sqs.counts(sim).arriving >= 1);
  runFor(sim, 3000);
  assert.ok(sim.baristas.every((b) => b.readyIn === 0));
  assert.notEqual(sim.baristas[2].ticketId, null, 'now taking tickets');
});

test('auto scaling on: an empty queue sends baristas home one at a time, down to min', () => {
  const sim = quietSim({ autoScaling: true, asMin: 1, asMax: 3, warmupMs: 1000, scaleInAfterMs: 4000 });
  sqs.rush(sim, 15);
  runFor(sim, 4000);
  assert.equal(sim.settings.baristas, 3);
  runFor(sim, 20000);                              // the rush is served, the backlog is gone
  const ins = sim.events.filter((e) => e.type === 'scaleIn').map((e) => e.to);
  assert.deepEqual(ins, [2, 1], 'one at a time');
  runFor(sim, 20000);
  assert.equal(sim.settings.baristas, 1, 'never below min');
});

test('switching auto scaling on starts from the current team; off removes the warm-up', () => {
  const sim = quietSim({ baristas: 2 });
  sqs.set(sim, 'autoScaling', true);
  assert.equal(sim.settings.baristas, 2);
  assert.equal(sim.baristas[2].readyIn, sim.settings.warmupMs);
  sqs.set(sim, 'autoScaling', false);
  assert.ok(sim.baristas.every((b) => b.readyIn === 0));
  assert.equal(sqs.set(sim, 'asTarget', 99), 10);
});
