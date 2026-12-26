'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const path = require('node:path');
const {sourceWorld} = require('./runtime_timer_source.cjs');
const runtime = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname, '../build/release-cli');
const CleanerQueue = require(path.join(runtime, 'src/CleanerQueue')).default;

// Simulate notification delivery only. No test relies on when a host collects.
function registration() {
  const tokens = new Map(), cleaner = {}, owner = {}, ticket = {};
  let deliver;
  class Registry {
    constructor(callback) { deliver = callback; }
    register(target, held, token) {
      assert.notEqual(target, held);
      assert.notEqual(target, token);
      tokens.set(token, held);
    }
    unregister(token) { return tokens.delete(token); }
  }
  const queue = new CleanerQueue(cleaner, Registry);
  queue.track(owner, ticket);
  return {tokens, queue, ticket, owner, deliver};
}

test('an explicit claim removes pending or delayed cleanup without dropping a sibling', () => {
  const {tokens, queue, ticket, owner, deliver} = registration();
  const sibling = {};
  queue.track(owner, sibling);
  deliver(ticket);
  queue.retire(ticket);
  assert.ok(!tokens.has(ticket));
  deliver(ticket);
  assert.equal(queue.poll(), undefined);
  deliver(sibling);
  deliver(sibling);
  assert.equal(queue.poll(), sibling);
  assert.equal(queue.poll(), undefined);
  deliver(null);
  assert.equal(queue.poll(), null);
});

test('daemon waits for the last ticket after its cleaner becomes unreachable', () => {
  const {queue, ticket, deliver} = registration();
  const events = [];
  queue.suspend(item => events.push(item));
  deliver(null);
  assert.equal(events.length, 0);
  deliver(ticket);
  deliver(ticket);
  queue.suspend(item => events.push(item));
  assert.deepEqual(events, [ticket, null]);
});

test('retiring the last pending action releases an orphan daemon', () => {
  const {queue, ticket, deliver} = registration();
  let wakeups = 0;
  queue.suspend(value => { assert.equal(value, null); wakeups++; });
  deliver(null);
  queue.retire(ticket);
  deliver(ticket);
  assert.equal(wakeups, 1);
});

test('VM halt disarms the worker and late notifications cannot resume it', () => {
  const {tokens, queue, ticket, deliver} = registration();
  const world = sourceWorld(), worker = world.thread(true);
  worker.cleanerQueue = queue;
  queue.suspend(() => assert.fail('revived a halted daemon'));
  worker.setStatus(world.ThreadStatus.ASYNC_WAITING);
  worker.halt();
  assert.equal(worker.cleanerQueue, null);
  assert.equal(tokens.size, 0);
  deliver(ticket);
  deliver(null);
  queue.stop();
  assert.equal(queue.poll(), null);
  assert.equal(worker.getStatus(), world.ThreadStatus.TERMINATED);
});

test('actual host accepts registrations and explicit cancellation without a GC request', () => {
  const queue = new CleanerQueue({}, FinalizationRegistry);
  const owner = {}, ticket = {};
  queue.track(owner, ticket);
  queue.retire(ticket);
  assert.equal(queue.poll(), undefined);
  queue.stop();
  assert.equal(queue.poll(), null);
});
