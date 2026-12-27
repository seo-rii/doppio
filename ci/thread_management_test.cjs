'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {sourceWorld} = require('./runtime_timer_source.cjs');

test('platform thread counts survive retirement, exclude virtuals and count bootstrap reuse once', () => {
  const world = sourceWorld();
  const ThreadPool = world.load('threadpool').default;
  let platform = true;
  const pool = world.machine.threadPool = new ThreadPool(() => false, () => platform);
  const main = world.thread();
  main.setStatus(world.ThreadStatus.TERMINATED);
  main.stack.push({type: world.StackFrameType.INTERNAL, run() {}});
  main.setStatus(world.ThreadStatus.RUNNABLE);
  assert.equal(pool.getPlatformStarts(), 1);
  const peer = world.thread(true);
  platform = false;
  const virtual = world.thread(true);
  assert.equal(pool.getThreads().length, 3);
  assert.equal(pool.getPlatformThreads().length, 2);
  assert.equal(pool.getPlatformThreads().includes(virtual), false);
  pool.getPlatformThreads().pop();
  assert.equal(pool.getPlatformThreads().length, 2);
  peer.setStatus(world.ThreadStatus.TERMINATED);
  assert.equal(pool.getPlatformThreads().length, 1);
  assert.equal(pool.getPlatformPeak(), 2);
  assert.equal(pool.getPlatformStarts(), 2);
  pool.resetPlatformPeak();
  assert.equal(pool.getPlatformPeak(), 1);
  assert.equal(pool.getPlatformStarts(), 2);
  pool.halt();
  assert.equal(pool.getPlatformThreads().length, 0);
  assert.equal(pool.getPlatformPeak(), 1);
});
