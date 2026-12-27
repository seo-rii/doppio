'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {test} = require('node:test');
const root = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname,'../build/release-cli');
const {ReferenceProcessing,reachabilityFence} = require(path.join(root,'src/ReferenceProcessing'));
const field = 'java/lang/ref/Reference/referent';

// Simulate host delivery, including events that were already pending on clear.
function registration(queued = true) {
  const entries = new Map(), target = {}, reference = {[field]:target};
  const links = new Map();
  let notify;
  class Link {
    constructor(value) { this.value = value; links.set(value,this); }
    deref() { return this.value; }
  }
  class Registry {
    constructor(cb) { notify = cb; }
    register(value, held, token) {
      assert.notEqual(value, held);
      assert.notEqual(held, reference);
      assert.notEqual(held, target);
      assert.notEqual(token, reference);
      assert.notEqual(token, target);
      entries.set(value, {held, token});
    }
    unregister(token) {
      for (const [value, entry] of entries) if (entry.token === token) entries.delete(value);
    }
  }
  const work = new ReferenceProcessing(Link, Registry);
  work.attach(reference, target, queued);
  const held = entries.get(target)?.held;
  const collect = value => { links.get(value).value = undefined; notify(held); };
  return {entries, target, reference, work, collect, links};
}

test('a reachable wrapper can be claimed once before or after its daemon waits', () => {
  for (const waiting of [true,false]) {
    const {target,reference,entries,work,collect} = registration();
    assert.equal(entries.size,2);
    assert.equal(reference[field],target);
    const delivered = [];
    const take = () => work.take(value => delivered.push(value));
    if (waiting) take();
    collect(target);
    if (!waiting) take();
    assert.equal(reference[field],null);
    assert.equal(entries.size,0);
    take();
    collect(target);
    assert.equal(delivered.length,1);
    assert.equal(delivered[0],reference);
  }
});

test('explicit clear retires both links and cancels stale and pending events', () => {
  for (const pending of [true,false]) {
    const {target,reference,entries,work,collect} = registration();
    if (pending) collect(target);
    reference[field] = null;
    assert.equal(entries.size,0);
    work.take(() => assert.fail('delivered after clear'));
    collect(target);
    assert.equal(reference[field],null);
  }
});

test('an abandoned reference is not resurrected even when its event is pending', () => {
  for (const pending of [true,false]) {
    const {target,reference,entries,work,collect} = registration();
    if (pending) collect(target);
    collect(reference);
    work.take(() => assert.fail('resurrected wrapper'));
    assert.equal(entries.size,0);
  }
});

test('unregistered references still use weak storage without handler registrations', () => {
  const {target,reference,entries,links} = registration(false);
  assert.equal(entries.size,0);
  links.get(target).value = undefined;
  assert.equal(reference[field],null);
});

test('stopping the VM disarms the outstanding waiter before a host notification', () => {
  const {target,work,collect} = registration();
  work.take(() => assert.fail('revived a halted worker'));
  work.stop();
  collect(target);
});

test('the fence makes a host keep-alive use and accepts null', () => {
  const Weak = globalThis.WeakRef, value = {};
  let reads = 0;
  try {
    globalThis.WeakRef = class {
      constructor(owner) { assert.equal(owner,value); }
      deref() { reads++; return value; }
    };
    reachabilityFence(null,null);
    reachabilityFence(null,value);
    assert.equal(reads,1);
  } finally {
    globalThis.WeakRef = Weak;
  }
});
