'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {test} = require('node:test');
const root = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname, '../build/release-cli');
const {constructSoftReference, readSoftReference, referenceHandler, releaseSoftReferences,
  noteArrayDemand} = require(path.join(root, 'src/ReferenceProcessing'));
const field = 'java/lang/ref/Reference/referent';
const MiB = 1024 * 1024;

// Inspect retention and registration separately from collector scheduling.
// These checks use the real host weak links. No finalization events are injected.
function vm() {
  const jvm = {};
  const thread = {getJVM: () => jvm, setStatus() {}, asyncReturn() {}};
  const daemon = {$thread:{}};
  referenceHandler['bind(Ljava/lang/Thread;)V'](thread, daemon);
  const work = daemon.$thread.cleanerQueue;
  work.take(() => assert.fail('a live owner, release or clear cannot enqueue'));
  const make = (target, queue = null) => {
    const reference = {
      getClass: () => ({getInternalName: () => 'Ljava/lang/ref/SoftReference;'}),
      'java/lang/ref/Reference/<init>(Ljava/lang/Object;Ljava/lang/ref/ReferenceQueue;)V'(t, args, done) {
        assert.equal(t, thread);
        assert.equal(args[0], target);
        assert.equal(args[1], queue);
        this[field] = args[0];
        done(null);
      }
    };
    constructSoftReference(thread, reference, target, queue);
    return reference;
  };
  return {work, thread, make, protectedByVM: ref => work.soft.retained.has(ref)};
}

test('clear retires queued and unregistered soft links and get cannot restore them', () => {
  const {work, thread, make, protectedByVM} = vm();
  for (const queue of [null, {}]) {
    const target = {};
    const ref = make(target, queue);
    assert.ok(protectedByVM(ref));
    const slot = work.softSlots.get(ref);
    assert.ok(slot);
    ref[field] = null;
    ref[field] = null;
    assert.equal(work.registry.unregister(slot), false);
    assert.equal(work.softSlots.has(ref), false);
    assert.equal(work.soft.recency.size, 0);
    assert.equal(readSoftReference(thread, ref), null);
    assert.equal(protectedByVM(ref), false);
  }
});

test('only a successful SoftReference.get refreshes entry recency', () => {
  const {thread, make, protectedByVM} = vm();
  const refs = Array.from({length:2048}, () => make({}));
  assert.ok(protectedByVM(refs[0]));
  assert.ok(readSoftReference(thread, refs[0]));
  assert.ok(refs[1][field]); // A refersTo-style field read does not refresh.
  const latest = make({});
  assert.ok(protectedByVM(refs[0]));
  assert.equal(protectedByVM(refs[1]), false);
  assert.ok(protectedByVM(latest));
});

test('large typed-array roots consume the byte budget independently of the count limit', () => {
  const {thread, work, make, protectedByVM} = vm();
  const owner = () => ({array:new Uint8Array(7 * MiB)});
  const a = make(owner()), b = make(owner());
  assert.ok(readSoftReference(thread, a));
  const c = make(owner());
  assert.ok(protectedByVM(a) && protectedByVM(c));
  assert.equal(protectedByVM(b), false);
  assert.equal(work.soft.bytes, 14 * MiB);
  const big = make({array:new Uint8Array(17 * MiB)});
  assert.ok(readSoftReference(thread, big));
  assert.equal(protectedByVM(big), false);
  assert.ok(protectedByVM(a) && protectedByVM(c));
  a[field] = null;
  assert.equal(work.soft.bytes, 7 * MiB);
});

test('backing-buffer demand and VM error release are local and preserve strong owners', () => {
  const a = vm(), b = vm(), owner = {};
  const first = a.make(owner, {}), other = b.make(owner, {});
  const buffers = [new Uint8Array(16 * MiB), new Uint8Array(16 * MiB)];
  noteArrayDemand(a.thread, buffers[0].buffer);
  assert.ok(a.protectedByVM(first));
  noteArrayDemand(a.thread, buffers[1].buffer);
  assert.equal(a.protectedByVM(first), false);
  assert.equal(readSoftReference(a.thread, first), owner);
  assert.equal(a.protectedByVM(first), false);
  assert.ok(b.protectedByVM(other));
  releaseSoftReferences(b.thread);
  assert.equal(b.protectedByVM(other), false);
  assert.equal(readSoftReference(b.thread, other), owner);
  assert.ok(b.protectedByVM(other));
  b.work.stop();
  assert.equal(b.work.soft, null);
  noteArrayDemand(b.thread, buffers[0].buffer);
  assert.equal(readSoftReference(b.thread, other), owner);
  assert.equal(b.work.soft, null);
  assert.equal(a.work.soft.demand, 32 * MiB);
});
