'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {test} = require('node:test');
const {setImmediate: turn} = require('node:timers/promises');
const runtime = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname, '../build/release-cli');
const {JVMThread} = require(path.join(runtime, 'src/threading'));
const {ThreadStatus} = require(path.join(runtime, 'src/enums'));
const http = require(path.join(runtime, 'src/natives/java_net')).default()['java/net/http/DoppioHttpExchange'];

const origin = 'http://127.0.0.1:8080';
const fetchMethod = 'fetch(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;I)V';

// Use a real JVMThread and controllable Fetch promises. Only the Java string
// allocation and return continuation need a stand-in for guest execution.
function exchange() {
  const bootstrap = {
    getInitializedClass() {
      return {getConstructor: () => class { constructor(_, size) { this.array = new Array(size); } }};
    },
    getResolvedClass() { return {getConstructor: () => class {}}; }
  };
  const vm = {
    getBootstrapClassLoader: () => bootstrap,
    getParker: () => ({cancel() {}}),
    isJITDisabled: () => true,
    getSystemProperty(name) { assert.equal(name, 'doppio.http.origin'); return origin; }
  };
  const thread = new JVMThread(vm, {isHalted: () => false, statusChange() {}}, {});
  thread.stack.push({}); // Java caller waiting for the native result.
  const receiver = {};
  const returns = [];
  thread.asyncReturn = () => {
    returns.push('return');
    thread.setStatus(ThreadStatus.RUNNABLE);
  };
  thread.throwNewException = type => returns.push(type);
  return {thread, receiver, returns};
}

test('halt clears an outstanding request timer and ignores late response headers', async t => {
  const {thread, receiver, returns} = exchange();
  let signal, respond;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    signal = options.signal;
    return new Promise(resolve => { respond = resolve; });
  });
  const timers = t.mock.method(globalThis, 'setTimeout');
  const cleared = t.mock.method(globalThis, 'clearTimeout');
  http[fetchMethod](thread, receiver, origin, 'GET', '', 60000);
  const timer = timers.mock.calls.find(call => call.arguments[1] === 60000).result;
  t.after(() => clearTimeout(timer));
  thread.halt();
  assert.equal(signal.aborted, true);
  assert.ok(cleared.mock.calls.some(call => call.arguments[0] === timer));
  const response = new Response('too late');
  respond(response);
  await turn();
  assert.equal(response.body.locked, false);
  assert.equal(receiver['java/net/http/DoppioHttpExchange/status'], undefined);
  assert.deepEqual(returns, []);
});

test('halt releases the response lock without resuming an outstanding read', async t => {
  const {thread, receiver, returns} = exchange();
  const body = new ReadableStream();
  let signal;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    signal = options.signal;
    return new Response(body);
  });
  http[fetchMethod](thread, receiver, origin, 'GET', '', 0);
  await turn();
  assert.deepEqual(returns, ['return']);
  assert.equal(body.locked, true);
  http['readChunk()[B'](thread, receiver);
  assert.equal(thread.getStatus(), ThreadStatus.ASYNC_WAITING);
  thread.halt();
  await turn();
  assert.equal(signal.aborted, true);
  assert.equal(body.locked, false);
  assert.equal(thread.getStatus(), ThreadStatus.TERMINATED);
  assert.deepEqual(returns, ['return']);
});

test('a pull releases one guest write and halt unwinds the next blocked write', async t => {
  const {thread, receiver, returns} = exchange();
  const producer = exchange();
  let reader, signal;
  t.mock.method(globalThis, 'fetch', (url, options) => {
    assert.equal(options.duplex, 'half');
    reader = options.body.getReader();
    signal = options.signal;
    return new Promise(() => {});
  });
  http['prepareUpload(Z)V'](thread, receiver, false);
  http[fetchMethod](thread, receiver, origin, 'POST', '', 0);
  http['writeUpload([B)V'](producer.thread, receiver, {array: [0, -1, 127]});
  await turn();
  assert.equal(producer.thread.getStatus(), ThreadStatus.ASYNC_WAITING);
  assert.deepEqual(producer.returns, []);
  assert.deepEqual(await reader.read(), {value: Uint8Array.of(0, 255, 127), done: false});
  await turn();
  assert.deepEqual(producer.returns, ['return']);
  http['writeUpload([B)V'](producer.thread, receiver, {array: [1]});
  await turn();
  assert.equal(producer.thread.getStatus(), ThreadStatus.ASYNC_WAITING);
  thread.halt();
  producer.thread.halt();
  await turn();
  assert.equal(signal.aborted, true);
  await assert.rejects(reader.read(), /HTTP request aborted/);
  assert.deepEqual(returns, []);
  assert.deepEqual(producer.returns, ['return']);
});

test('an upload cannot dispatch to an origin outside the VM grant', async t => {
  const {thread, receiver, returns} = exchange();
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('unexpected'));
  http['prepareUpload(Z)V'](thread, receiver, false);
  http[fetchMethod](thread, receiver, 'http://127.0.0.1:8081/', 'POST', '', 0);
  await turn();
  assert.equal(fetch.mock.calls.length, 0);
  assert.deepEqual(returns, ['Ljava/io/IOException;']);
  http['release()V'](thread, receiver);
  assert.equal(thread.abortHostRequest, null);
});
