'use strict';

// Exercise actual VM and thread halt paths. Guest string construction,
// continuations and exception reporting are supplied by this test.
const assert = require('node:assert/strict');
const http = require('node:http');
const {once} = require('node:events');
const path = require('node:path');
const {test} = require('node:test');
const {setTimeout: delay} = require('node:timers/promises');
const root = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname, '../build/release-cli');
const JVM = require(path.join(root,'src/jvm')).default;
const {JVMThread} = require(path.join(root,'src/threading'));
const {JVMStatus,ThreadStatus} = require(path.join(root,'src/enums'));
const api = require(path.join(root,'src/natives/java_net')).default()['java/net/http/DoppioWebSocket'];
const open = api['open0(Ljava/lang/String;Ljava/lang/String;I)Ljava/lang/String;'];
const release = api['release0()V'];
const receive = api['receive0()I'];
const endpoint = 'ws://127.0.0.1:8080/echo';
const prefix = 'java/net/http/DoppioWebSocket/';
const ioError = 'Ljava/io/IOException;';

function machine(grant) {
  const vm = Object.create(JVM.prototype);
  const bootstrap = {
    getInitializedClass() {
      return {getConstructor: () => class { constructor(_, size) { this.array = new Array(size); } }};
    },
    getResolvedClass() { return {getConstructor: () => class {}}; }
  };
  Object.assign(vm,{
    status:JVMStatus.RUNNING,
    getSystemProperty:key => key === 'doppio.websocket.uri' ? grant : undefined,
    getBootstrapClassLoader:() => bootstrap,
    getParker:() => ({cancel(){}}),
    isJITDisabled:() => true,
    threadPool:{isHalted:() => false,statusChange(){},halt(){thread.halt();}}
  });
  const thread = new JVMThread(vm,vm.threadPool,{});
  const owner = {[prefix+'demand']:{isZero:() => true}};
  thread.stack.push({});
  const results = [];
  const done = Promise.withResolvers();
  const complete = value => {
    results.push(value);
    if (thread.getStatus() === ThreadStatus.ASYNC_WAITING) thread.setStatus(ThreadStatus.RUNNABLE);
    done.resolve(value);
  };
  thread.asyncReturn = complete;
  thread.throwNewException = complete;
  return {vm,thread,owner,results,first:done.promise};
}

function mockTransport(t) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis,'WebSocket');
  const sockets = [];
  class Socket {
    constructor(url, protocols) {
      this.url = url;
      this.protocol = protocols[0] || '';
      this.readyState = 0;
      this.bufferedAmount = 0;
      sockets.push(this);
    }
    connect() { this.readyState = 1; this.onopen(); }
    close() { this.readyState = 3; }
    send() { this.sent = true; }
  }
  Object.defineProperty(globalThis,'WebSocket',{configurable:true,value:Socket});
  t.after(() => Object.defineProperty(globalThis,'WebSocket',descriptor));
  return sockets;
}

test('only an exact, positive-port IPv4 loopback grant can construct a host client', t => {
  const sockets = mockTransport(t);
  for (const [grant,target] of [[undefined,endpoint],[endpoint,endpoint+'/other'],
    [endpoint,endpoint.replace('8080','8081')], ...[
      'ws://localhost:8080/echo','ws://127.0.0.1/echo','ws://127.0.0.1:0/echo','ws://127.0.0.1:65536/',
      'ws://[::1]:8080/echo','ws://127.0.0.1:08080/echo','ws://user@127.0.0.1:8080/echo',
      endpoint+'?query',endpoint+'#fragment',endpoint+'/../other',endpoint+'/%2F',
      endpoint.replace('ws:','wss:'),
    ].map(uri => [uri,uri])]) {
    const {thread,owner,results} = machine(grant);
    open(thread,owner,target,'',0);
    assert.deepEqual(results,['Ljava/lang/UnsupportedOperationException;']);
  }
  assert.equal(sockets.length,0);
});

test('pending cancellation, thread halt and VM halt ignore late host events', t => {
  const sockets = mockTransport(t);
  const a = machine(endpoint), b = machine(endpoint), c = machine(endpoint);
  for (const x of [a,b,c]) open(x.thread,x.owner,endpoint,'',60000);
  const late = sockets.map(socket => socket.onopen);
  release(a.thread,a.owner);
  b.thread.halt();
  assert.equal(sockets[2].readyState,0);
  c.vm.halt(0);
  for (const callback of late) callback();
  assert.deepEqual(a.results,[null]);
  assert.deepEqual(b.results,[]);
  assert.deepEqual(c.results,[]);
  assert.deepEqual(sockets.map(socket => socket.readyState),[3,3,3]);
});

test('queued payload, message count and host outbound buffer have independent limits', t => {
  const sockets = mockTransport(t);
  for (const which of ['payload','count','send']) {
    const {thread,owner,results} = machine(endpoint);
    open(thread,owner,endpoint,'',0);
    const socket = sockets.at(-1);
    socket.connect();
    assert.equal(results.length,1);
    if (which === 'send') {
      socket.bufferedAmount = 4*1024*1024;
      api['text0(Ljava/lang/String;)V'](thread,owner,'one');
      assert.equal(socket.sent,undefined);
    } else {
      receive(thread,owner);
      if (which === 'count') {
        for (let i=0; i<256; i++) socket.onmessage({data:''});
        assert.equal(results.length,1);
        socket.onmessage({data:''});
      } else {
        socket.onmessage({data:new ArrayBuffer(4*1024*1024)});
        assert.equal(results.length,1);
        socket.onmessage({data:'x'});
      }
    }
    assert.deepEqual(results.slice(1),[ioError]);
    release(thread,owner);
    assert.equal(socket.readyState,3);
  }
});

test('VM halt while demand is zero cancels a blocked read without affecting another VM', t => {
  const sockets = mockTransport(t);
  const first = machine(endpoint), second = machine(endpoint);
  for (const x of [first,second]) {
    open(x.thread,x.owner,endpoint,'',0);
    sockets.at(-1).connect();
    receive(x.thread,x.owner);
    sockets.at(-1).onmessage({data:'queued'});
  }
  const late = sockets[0].onmessage;
  first.vm.halt(0);
  late({data:'late'});
  assert.equal(sockets[0].readyState,3);
  assert.equal(first.results.length,1);
  assert.equal(sockets[1].readyState,1);
  second.owner[prefix+'demand'].isZero = () => false;
  api['demand0()V'](second.thread,second.owner);
  assert.deepEqual(second.results.slice(1),[1]);
  release(second.thread,second.owner);
});

test('Node handshake refuses redirects and times out once on a stalled loopback upgrade',
  {timeout:15000},async t => {
    const seen = [], clients = new Set();
    const server = http.createServer();
    server.on('upgrade',(request,socket) => {
      clients.add(socket);
      socket.on('close',() => clients.delete(socket));
      socket.on('error',() => {});
      seen.push(request.url);
      if (request.url === '/stall') return;
      if (request.url !== '/redirect') return socket.destroy();
      socket.end('HTTP/1.1 302 Found\r\nLocation: /other\r\nContent-Length: 0\r\n\r\n');
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    t.after(() => {
      for (const socket of clients) socket.destroy();
      server.close();
    });
    for (const [route,expected] of [['/redirect',ioError],['/stall','Ljava/net/http/HttpTimeoutException;']]) {
      const target = 'ws://127.0.0.1:'+server.address().port+route;
      const {thread,owner,results,first} = machine(target);
      open(thread,owner,target,'',route === '/stall' ? 750 : 6000);
      assert.equal(await first,expected);
      release(thread,owner);
      await delay(40);
      assert.deepEqual(results,[expected]);
    }
    assert.deepEqual(seen,['/redirect','/stall']);
  });
