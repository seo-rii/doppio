'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {sourceWorld} = require('./runtime_timer_source.cjs');

function contend() {
  const world = sourceWorld();
  const worker = world.thread(), joiner = world.thread();
  const monitor = worker.getJVMObject().getMonitor();
  const {ThreadStatus:status} = world;
  assert.equal(monitor.enter(joiner, () => {}), true);
  joiner.setStatus(status.ASYNC_WAITING);
  let exits = 0;
  worker.getJVMObject()['exit()V'] = (_thread, _args, done) => {
    assert.equal(monitor.getOwner(), worker);
    exits++;
    done();
  };
  worker.stack.length = 0;
  worker.run();
  assert.equal(worker.getStatus(), status.BLOCKED);
  assert.equal(monitor.isBlocked(worker), true);
  assert.equal(exits, 0);
  return {world, worker, joiner, monitor, status, exits: () => exits};
}

test('an exiting worker waits for the joiner and runs its exit callback exactly once', () => {
  const {world, worker, joiner, monitor, status, exits} = contend();
  monitor.exit(joiner);
  world.clock.flushImmediate();
  assert.equal(exits(), 1);
  assert.equal(monitor.getOwner(), null);
  assert.equal(worker.getStatus(), status.TERMINATED);
  assert.equal(world.machine.threadPool.getThreads().includes(worker), false);
});

test('halt cancels a contended exit without reviving a worker after its monitor is released', () => {
  const {world, worker, joiner, monitor, status, exits} = contend();
  world.JVM.prototype.halt.call(world.machine, 0);
  assert.equal(monitor.isBlocked(worker), false);
  monitor.exit(joiner);
  world.clock.flushImmediate();
  assert.equal(worker.getStatus(), status.TERMINATED);
  assert.equal(exits(), 0);
  assert.equal(monitor.getOwner(), null);
});
