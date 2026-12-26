'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {sourceWorld, maximumDelay} = require('./runtime_timer_source.cjs');

test('a positive Java long sleep beyond the host limit cannot become a one-millisecond sleep', () => {
  const world = sourceWorld(), thread = world.thread();
  world.natives['java/lang/Thread']['sleep(J)V'](thread, world.Long.fromString('2147483648'));
  assert.ok(world.clock.requests.every(timer => timer.requested <= maximumDelay));
  world.clock.advance(1);
  assert.equal(thread.resumptions, 0);
  world.clock.advance(maximumDelay - 1);
  assert.equal(thread.resumptions, 0);
  assert.equal(world.clock.requests.at(-1).requested, 1);
  world.clock.advance(1);
  assert.equal(thread.resumptions, 1);
  assert.equal(world.clock.timers.size, 0);
});

test('Long.MAX_VALUE remains asleep across bounded chunks without rounding away the Java long', () => {
  const world = sourceWorld(), thread = world.thread();
  const duration = world.Long.fromString('9223372036854775807');
  duration.toNumber = () => { throw new Error('The original Java long must not be rounded to a host number.'); };
  world.natives['java/lang/Thread']['sleep(J)V'](thread, duration);
  world.clock.advance(maximumDelay * 2);
  assert.equal(thread.resumptions, 0);
  assert.equal(world.clock.timers.size, 1);
  assert.ok(world.clock.requests.every(timer => timer.requested === maximumDelay));
});

test('an overdue bounded chunk accounts for elapsed time rather than adding its lateness again', () => {
  const world = sourceWorld(), thread = world.thread();
  world.natives['java/lang/Thread']['sleep(J)V'](thread, world.Long.fromString('2147483648'));
  const first = world.clock.requests[0];
  world.clock.now = maximumDelay + 10;
  world.clock.timers.delete(first.id);
  first.callback();
  assert.equal(thread.resumptions, 1);
  assert.equal(world.clock.timers.size, 0);
  assert.equal(world.clock.requests.length, 1);
});

test('a negative helper delay cannot wrap into a positive Java long while accounting for elapsed time', () => {
  const world = sourceWorld();
  let completed = 0;
  world.load('ThreadTimer').default(() => { completed++; }, world.Long.MIN_VALUE);
  world.clock.advance(1);
  assert.equal(completed, 1);
  assert.equal(world.clock.timers.size, 0);
  assert.equal(world.clock.requests.length, 1);
});

test('a long Object.wait uses the same bounded timer and notify cancels its remaining chunks', () => {
  const world = sourceWorld(), waiter = world.thread(), owner = world.thread(), monitor = new world.Monitor();
  monitor.enter(waiter, () => {});
  world.natives['java/lang/Object']['wait(J)V'](waiter,
    {getMonitor: () => monitor}, world.Long.fromString('2147483648'));
  assert.equal(world.clock.requests[0].requested, maximumDelay);
  world.clock.advance(maximumDelay);
  assert.equal(waiter.resumptions, 0);
  monitor.enter(owner, () => {});
  monitor.notify(owner);
  monitor.exit(owner);
  assert.equal(waiter.resumptions, 1);
  assert.equal(world.clock.timers.size, 0);
});

test('short and zero sleeps complete once through the ordinary asynchronous return', () => {
  for (const duration of [0, 1, 20]) {
    const world = sourceWorld(), thread = world.thread();
    world.natives['java/lang/Thread']['sleep(J)V'](thread, world.Long.fromInt(duration));
    world.clock.advance(Math.max(duration, 1));
    assert.equal(thread.resumptions, 1);
    world.clock.advance(100);
    assert.equal(thread.resumptions, 1);
    assert.equal(world.clock.timers.size, 0);
  }
});

test('interrupting a long sleep clears its timer before a second sleep of the same method', () => {
  const world = sourceWorld(), target = world.thread();
  const method = target.currentMethod();
  world.natives['java/lang/Thread']['sleep(J)V'](target, world.Long.fromString('2147483648'));
  const stale = world.clock.requests[0].callback;
  const exceptions = [];
  target.throwNewException = descriptor => { exceptions.push(descriptor); };
  const caller = {getBsCl: () => ({getInitializedClass: () => ({methodLookup: signature =>
    signature === 'sleep(J)V' ? method : {signature}})}), asyncReturn() {}};
  const mirror = target.getJVMObject();
  mirror.$thread = target;
  mirror['checkAccess()V'] = (_thread, _arguments, callback) => callback();
  world.natives['java/lang/Thread']['interrupt0()V'](caller, mirror);
  assert.deepEqual(exceptions, ['Ljava/lang/InterruptedException;']);
  assert.equal(world.clock.timers.size, 0);
  // Catching InterruptedException may call the same Method again. Its new
  // native frame must not be returned by an already queued old timeout.
  target.stack[target.stack.length - 1] = {type: world.StackFrameType.NATIVE, method};
  world.natives['java/lang/Thread']['sleep(J)V'](target, world.Long.fromInt(20));
  stale();
  assert.equal(target.resumptions, 0);
  world.clock.advance(20);
  assert.equal(target.resumptions, 1);
});

function interruptTarget(world, target) {
  const mirror = target.getJVMObject();
  mirror.$thread = target;
  mirror['checkAccess()V'] = (_thread, _args, callback) => callback();
  let returned = 0;
  const caller = {getJVM: () => world.machine, asyncReturn() { returned++; }};
  world.natives['java/lang/Thread']['interrupt0()V'](caller, mirror);
  assert.equal(returned, 1);
}

test('interrupt leaves an ordinary monitor entrant queued until it owns the lock', () => {
  const world = sourceWorld(), owner = world.thread(), entrant = world.thread(), monitor = new world.Monitor();
  let acquired = 0;
  monitor.enter(owner, () => {});
  assert.equal(monitor.enter(entrant, () => {
    assert.equal(monitor.getOwner(), entrant);
    assert.equal(entrant.isInterrupted(), true);
    acquired++;
  }), false);
  interruptTarget(world, entrant);
  assert.equal(entrant.getStatus(), world.ThreadStatus.BLOCKED);
  assert.equal(entrant.isInterrupted(), true);
  assert.equal(monitor.isBlocked(entrant), true);
  assert.equal(monitor.getOwner(), owner);
  assert.equal(acquired, 0);
  monitor.exit(owner);
  assert.equal(acquired, 1);
  monitor.exit(entrant);
});

test('interrupting wait delivers once after recursive reentry and cancels any pending timeout', () => {
  for (const delay of [0, 30]) {
    const world = sourceWorld(), target = world.thread(), owner = world.thread(), monitor = new world.Monitor();
    const exceptions = [];
    target.throwNewException = kind => {
      assert.equal(monitor.getOwner(), target);
      assert.equal(target.isInterrupted(), false);
      exceptions.push(kind);
    };
    monitor.enter(target, () => {});
    monitor.enter(target, () => {});
    world.natives['java/lang/Object']['wait(J)V'](target, {getMonitor: () => monitor}, world.Long.fromInt(delay));
    const stale = world.clock.requests[0];
    monitor.enter(owner, () => {});
    interruptTarget(world, target);
    assert.equal(target.getStatus(), world.ThreadStatus.UNINTERRUPTABLY_BLOCKED);
    assert.deepEqual(exceptions, []);
    assert.equal(world.clock.timers.size, 0);
    if (stale) stale.callback();
    monitor.exit(owner);
    assert.deepEqual(exceptions, ['Ljava/lang/InterruptedException;']);
    assert.equal(target.resumptions, 0);
    monitor.exit(target);
    assert.equal(monitor.getOwner(), target);
    monitor.exit(target);
    assert.equal(monitor.getOwner(), null);
    world.clock.advance(60);
    assert.equal(exceptions.length, 1);
  }
});

test('interrupt following notification is retained while the notified waiter reacquires its monitor', () => {
  const world = sourceWorld(), target = world.thread(), owner = world.thread(), monitor = new world.Monitor();
  monitor.enter(target, () => {});
  monitor.wait(target, () => target.asyncReturn(), 100);
  monitor.enter(owner, () => {});
  monitor.notify(owner);
  interruptTarget(world, target);
  assert.equal(monitor.isBlocked(target), true);
  assert.equal(target.resumptions, 0);
  monitor.exit(owner);
  assert.equal(monitor.getOwner(), target);
  assert.equal(target.resumptions, 1);
  assert.equal(target.isInterrupted(), true);
  assert.equal(world.clock.timers.size, 0);
});

test('sleep validates negative delay before consuming a preexisting interrupt, including a zero sleep', () => {
  const world = sourceWorld(), target = world.thread(), exceptions = [];
  const sleep = world.natives['java/lang/Thread']['sleep(J)V'];
  target.throwNewException = kind => exceptions.push(kind);
  target.setInterrupted(true);
  sleep(target, world.Long.NEG_ONE);
  assert.equal(target.isInterrupted(), true);
  for (const delay of [world.Long.ZERO, world.Long.MAX_VALUE]) {
    target.setInterrupted(true);
    sleep(target, delay);
    assert.equal(target.isInterrupted(), false);
    assert.equal(target.getStatus(), world.ThreadStatus.RUNNABLE);
    assert.equal(world.clock.requests.length, 0);
  }
  assert.deepEqual(exceptions, ['Ljava/lang/IllegalArgumentException;',
    'Ljava/lang/InterruptedException;', 'Ljava/lang/InterruptedException;']);
});

test('a sleep-like stack frame without an active timer receives a flag and no exception', () => {
  const world = sourceWorld(), target = world.thread();
  target.setStatus(world.ThreadStatus.ASYNC_WAITING);
  interruptTarget(world, target);
  assert.equal(target.isInterrupted(), true);
  assert.equal(target.getStatus(), world.ThreadStatus.ASYNC_WAITING);
  assert.equal(target.resumptions, 0);
});

test('duration conversion rounds upward, saturates in nanoseconds and preserves high Java long bits', () => {
  const world = sourceWorld();
  const {durationSleepMillis, nanosToMillis} = world.load('ThreadTimer');
  assert.equal(durationSleepMillis(world.Long.ZERO, 0).toString(), '0');
  assert.equal(durationSleepMillis(world.Long.ZERO, 1).toString(), '1');
  assert.equal(durationSleepMillis(world.Long.fromInt(7), 1000001).toString(), '7002');
  assert.equal(durationSleepMillis(world.Long.MAX_VALUE, 999999999).toString(), '9223372036855');
  assert.equal(nanosToMillis(world.Long.fromString('9007199255000001')).toString(), '9007199256');
});

function parkBridge(world) {
  const unsafe = world.load('natives/sun_misc').default()['sun/misc/Unsafe'];
  return (target, delay = world.Long.ZERO, absolute = 0) => unsafe['park(ZJ)V'](target, null, absolute, delay);
}

test('two early unparks supply just one permit and the next park needs a distinct wake', () => {
  const world = sourceWorld(), target = world.thread(), park = parkBridge(world);
  world.parker.unpark(target);
  world.parker.unpark(target);
  assert.equal(world.parker.isParked(target), false);
  park(target, world.Long.MAX_VALUE);
  assert.equal(target.getStatus(), world.ThreadStatus.RUNNABLE);
  assert.equal(world.clock.requests.length, 0);
  assert.equal(target.resumptions, 0);
  park(target);
  assert.equal(target.getStatus(), world.ThreadStatus.PARKED);
  world.parker.unpark(target);
  assert.equal(target.resumptions, 1);
  assert.equal(world.parker.isParked(target), false);
});

test('an interrupt is visible before a parked frame resumes and prevents subsequent parking until cleared', () => {
  const world = sourceWorld(), target = world.thread(), park = parkBridge(world);
  const frame = target.stack.at(-1);
  target.stack[0].scheduleResume = () => {
    assert.equal(target.isInterrupted(), true);
    target.resumptions++;
  };
  park(target, world.Long.fromNumber(30000000));
  const stale = world.clock.requests[0].callback;
  interruptTarget(world, target);
  assert.equal(target.resumptions, 1);
  assert.equal(world.clock.timers.size, 0);
  target.stack.push(frame);
  park(target, world.Long.MAX_VALUE);
  assert.equal(target.getStatus(), world.ThreadStatus.RUNNABLE);
  assert.equal(target.isInterrupted(), true);
  assert.equal(world.clock.requests.length, 1);
  target.setInterrupted(false);
  target.stack[0].scheduleResume = () => { target.resumptions++; };
  park(target, world.Long.fromNumber(1000001));
  stale();
  world.clock.advance(1);
  assert.equal(target.getStatus(), world.ThreadStatus.PARKED);
  world.clock.advance(1);
  assert.equal(target.resumptions, 2);
  assert.equal(world.clock.timers.size, 0);
});

test('Unsafe.park avoids timeout wrap and handles expired absolute and negative relative delays synchronously', () => {
  const world = sourceWorld(), target = world.thread(), park = parkBridge(world);
  for (const value of [world.Long.ZERO, world.Long.ONE, world.Long.MIN_VALUE]) park(target, value, 1);
  park(target, world.Long.MIN_VALUE);
  assert.equal(world.clock.requests.length, 0);
  assert.equal(target.getStatus(), world.ThreadStatus.RUNNABLE);
  park(target, world.Long.fromString('2147483647000001'));
  assert.equal(world.clock.requests[0].requested, maximumDelay);
  world.clock.advance(maximumDelay);
  assert.equal(target.getStatus(), world.ThreadStatus.PARKED);
  assert.equal(world.clock.requests[1].requested, 1);
  world.clock.advance(1);
  assert.equal(target.resumptions, 1);
  assert.equal(world.clock.timers.size, 0);
});

test('unparking a distant deadline cancels every chunk and a stale timer cannot consume a later park', () => {
  const world = sourceWorld(), target = world.thread(), park = parkBridge(world);
  const frame = target.stack.at(-1);
  park(target, world.Long.MAX_VALUE, 1);
  assert.equal(world.clock.requests[0].requested, maximumDelay);
  const stale = world.clock.requests[0].callback;
  world.parker.unpark(target);
  assert.equal(target.resumptions, 1);
  assert.equal(world.clock.timers.size, 0);
  target.stack.push(frame);
  park(target);
  stale();
  world.clock.advance(maximumDelay);
  assert.equal(target.getStatus(), world.ThreadStatus.PARKED);
  assert.equal(target.resumptions, 1);
  world.parker.unpark(target);
  assert.equal(target.resumptions, 2);
});

test('thread state distinguishes sleeps and timed parks from untimed parks', () => {
  const world = sourceWorld();
  const status = t => t.getJVMObject()['java/lang/Thread/threadStatus'];
  const sleeper = world.thread(), timed = world.thread(), parked = world.thread();
  sleeper.sleep(world.Long.ONE);
  world.parker.park(timed, () => timed.asyncReturn(), undefined, world.Long.ONE);
  world.parker.park(parked, () => parked.asyncReturn());
  assert.equal(status(sleeper), 0x20);
  assert.equal(status(timed), 0x20);
  assert.equal(status(parked), 0x10);
  world.clock.advance(1);
  assert.equal(status(sleeper), 4);
  assert.equal(status(timed), 4);
  assert.equal(status(parked), 0x10);
  world.parker.unpark(parked);
  assert.equal(status(parked), 4);
});
