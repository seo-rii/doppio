'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const vm = require('node:vm');
const {sourceWorld} = require('./runtime_timer_source.cjs');

// Use the real queue, frame, opcode table and trace planner. The manual
// scheduler clock advances exactly one callback even for a self-branch.
function fixture(jit, bytes, budget) {
  const world = sourceWorld(), pool = world.machine.threadPool;
  const {Method} = world.load('methods');
  const {BytecodeStackFrame} = world.load('threading');
  const code = Buffer.from(bytes);
  const method = Object.assign(Object.create(Method.prototype), {
    cls: {isResolved: () => true, getLoader: () => thread.getBsCl(), getInternalName: () => 'Lprobe/Loop;'},
    codeBuffer: code, maxStack: 2, numBBEntries: 0,
    accessFlags: {isNative: () => false, isAbstract: () => false, isSynchronized: () => method.isSynchronized},
    code: {getCode: () => code}, compiledFunctions: [], failedCompile: new Uint8Array(code.length),
    fullSignature: 'probe/Loop.run()V', returnType: 'V'
  });
  const frame = new BytecodeStackFrame(method, [0]);
  world.machine.getResponsiveness = () => 1000;
  const thread = world.thread();
  thread.getJVMObject()['java/lang/Thread/priority'] = 1;
  thread.getJVMObject()['exit()V'] = (_thread, _args, callback) => callback();
  thread.jitDisabled = !jit;
  thread.stack = [frame];
  thread.dispatchLimit = budget;
  const turn = () => {
    assert.equal(world.clock.immediates.length, 1);
    // Watchdog only. Correctness depends on the guest state after dispatch.
    vm.runInNewContext('run()', {run: world.clock.immediates.shift()}, {timeout: 5000});
  };
  return {world, pool, frame, thread, turn};
}

for (const jit of [false, true]) {
  const mode = jit ? 'JIT' : 'interpreter';
  test(mode + ' shares the slice across frames and yields to a runnable peer', () => {
    // iinc 0,1 / goto 0. The extra frame and two loop iterations cost five.
    const {world, pool, frame, thread, turn} = fixture(jit, [0x84, 0, 1, 0xa7, 0xff, 0xfd], 5);
    thread.stack.push({type: world.StackFrameType.INTERNAL, run(t) { t.framePop(); }});
    const peer = world.thread();
    let ran = 0;
    peer.stack = [{run(t) { ran++; t.setStatus(world.ThreadStatus.ASYNC_WAITING); }}];
    turn();
    assert.equal(frame.pc, 0);
    assert.equal(frame.locals[0], 2);
    assert.equal(typeof frame.method.compiledFunctions[0] === 'function', jit);
    assert.ok(pool.isRunning(peer));
    turn();
    assert.equal(ran, 1);
    assert.ok(pool.isRunning(thread));
  });

  test(mode + ' yields on a zero-offset goto and a switch backedge', () => {
    // iconst_0 / tableswitch low=high=0, both successors at PC 0.
    const table = Buffer.alloc(20);
    table.set([0x03, 0xaa]);
    table.writeInt32BE(-1, 4);
    table.writeInt32BE(-1, 16);
    for (const code of [[0xa7, 0, 0], table]) {
      const {world, pool, frame, turn} = fixture(jit, code, 4);
      const peer = world.thread();
      turn();
      assert.ok(pool.isRunning(peer));
      assert.equal(frame.pc, 0);
      assert.equal(frame.opStack.getRaw().length, 0);
    }
  });

  test(mode + ' resumes with live operands and releases a synchronized method exactly once', () => {
    // iinc 0,1 / iload_0 / goto 7 / istore_1 / return
    const {world, frame, thread, pool, turn} = fixture(jit, [0x84, 0, 1, 0x1a, 0xa7, 0, 3, 0x3c, 0xb1], 3);
    const lock = new world.Monitor();
    frame.method.isSynchronized = true;
    frame.method.methodLock = () => lock;
    turn();
    assert.equal(frame.pc, 7);
    assert.equal(frame.opStack.top(), 1);
    assert.equal(lock.getOwner(), thread);
    thread.dispatchLimit = 2;
    pool.quantumOver = () => assert.fail('An empty stack cannot expire a quantum.');
    turn();
    assert.equal(frame.locals[1], 1);
    assert.equal(lock.getOwner(), null);
    assert.equal(thread.getStatus(), world.ThreadStatus.TERMINATED);
  });

  test(mode + ' blocking on the last dispatch leaves scheduling to monitor handoff', () => {
    // aload_0 / monitorenter / aload_0 / monitorexit / return
    const {world, pool, frame, thread, turn} = fixture(jit, [0x2a, 0xc2, 0x2a, 0xc3, 0xb1], 2);
    const owner = world.thread(), lock = new world.Monitor();
    lock.enter(owner, () => {});
    frame.locals[0] = {getMonitor: () => lock};
    pool.quantumOver = () => assert.fail('Blocking already removed the current queue head.');
    turn();
    assert.equal(thread.getStatus(), world.ThreadStatus.BLOCKED);
    assert.ok(pool.isRunning(owner));
    assert.equal(frame.pc, 1);
    lock.exit(owner);
    assert.equal(thread.getStatus(), world.ThreadStatus.RUNNABLE);
    assert.equal(frame.pc, 2);
    assert.equal(lock.getOwner(), thread);
  });
}

test('an immediate wakeup behind a peer cannot rotate the new queue head', () => {
  const {world, thread, pool, turn} = fixture(false, [0xb1], 1);
  const peer = world.thread();
  thread.stack.push({run(t) {
    t.setStatus(world.ThreadStatus.ASYNC_WAITING);
    t.setStatus(world.ThreadStatus.RUNNABLE);
  }});
  pool.quantumOver = () => assert.fail('A requeued thread does not own the current turn.');
  turn();
  assert.ok(pool.isRunning(peer));
});

test('a long compiled trace may finish past the budget but cannot start a second trace', () => {
  const code = Buffer.alloc(65535); // nops / goto +3 / return
  code.set([0xa7, 0, 3, 0xb1], code.length - 4);
  const {frame, thread, turn, world} = fixture(true, code, 2);
  turn();
  assert.equal(frame.pc, code.length - 1);
  assert.equal(thread.getStatus(), world.ThreadStatus.RUNNABLE);
  turn();
  assert.equal(thread.getStatus(), world.ThreadStatus.TERMINATED);
});
