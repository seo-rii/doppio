'use strict';

const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const {once} = require('node:events');
const path = require('node:path');
const {test} = require('node:test');
const {setImmediate: turn, setTimeout: wait} = require('node:timers/promises');
const root = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname, '../build/release-cli');
const JVM = require(path.join(root, 'src/jvm')).default;
const {JVMThread} = require(path.join(root, 'src/threading'));
const {JVMStatus, ThreadStatus} = require(path.join(root, 'src/enums'));
const {datagramNatives} = require(path.join(root, 'src/DatagramHost'));
const udp = datagramNatives['java/net/PlainDatagramSocketImpl'];
const address = number => ({'java/net/InetAddress/holder': {
  'java/net/InetAddress$InetAddressHolder/address': number,
  'java/net/InetAddress$InetAddressHolder/family': 1
}});
const local = address(0x7f000001);
const create = udp['datagramSocketCreate()V'];
const bind = udp['bind0(ILjava/net/InetAddress;)V'];
const send = udp['send(Ljava/net/DatagramPacket;)V'];
const receive = udp['receive0(Ljava/net/DatagramPacket;)V'];
const close = udp['datagramSocketClose()V'];
const available = udp['dataAvailable()I'];
const peek = udp['peekData(Ljava/net/DatagramPacket;)I'];
const fd = 'java/net/DatagramSocketImpl/fd', port = 'java/net/DatagramSocketImpl/localPort';
const packet = (destination, data) => ({
  'java/net/DatagramPacket/port': destination, 'java/net/DatagramPacket/address': local,
  'java/net/DatagramPacket/buf': {array: data}, 'java/net/DatagramPacket/offset': 0,
  'java/net/DatagramPacket/bufLength': data.length, 'java/net/DatagramPacket/length': data.length
});

// Exercise production thread and VM halt, supplying only Java object fields,
// static InetAddress factories and the Java native-return continuation.
function machine(grant) {
  const threads = [];
  const vm = Object.create(JVM.prototype);
  const addresses = {
    'java/net/InetAddress/getLoopbackAddress()Ljava/net/InetAddress;': (thread, args, done) => done(null, local),
    'java/net/InetAddress/anyLocalAddress()Ljava/net/InetAddress;': (thread, args, done) => done(null, address(0))
  };
  const loader = {initializeClass(thread, name, done) {
    assert.equal(name, 'Ljava/net/InetAddress;');
    done({getConstructor: () => addresses});
  }};
  Object.assign(vm, {
    status: JVMStatus.RUNNING, getSystemProperty: name => name === 'doppio.udp.loopback' ? grant : undefined,
    getBootstrapClassLoader: () => loader, getParker: () => ({cancel() {}}), isJITDisabled: () => true,
    threadPool: {isHalted: () => false, statusChange() {}, halt() {for (const thread of threads) thread.halt();}}
  });
  vm.socket = () => {
    const thread = new JVMThread(vm, vm.threadPool, {});
    threads.push(thread);
    thread.stack.push({});
    const results = [], owner = {[fd]: {}, 'java/net/AbstractPlainDatagramSocketImpl/timeout': 0};
    thread.asyncReturn = value => {
      results.push(value);
      thread.setStatus(ThreadStatus.RUNNABLE);
      if (thread.resumeNative) thread.resumeNative(value);
    };
    thread.throwNewException = type => {
      results.push(type);
      if (thread.resumeNative) thread.resumeNative(type);
    };
    create(thread, owner);
    return {thread, owner, results};
  };
  return vm;
}

test('the host grant is explicit, numeric and scoped to IPv4 loopback', () => {
  for (const grant of [undefined, '', 'localhost:4100', '127.0.0.1', '127.0.0.1:0',
    '127.0.0.1:65536', '127.0.0.1:015', '127.0.0.1:80/path']) {
    const vm = machine(grant);
    assert.deepEqual(vm.socket().results, ['Ljava/net/SocketException;']);
    vm.halt(0);
  }
});

test('identical port numbers in different VMs cannot exchange messages', async t => {
  const a = machine('isolated'), b = machine('isolated');
  t.after(() => {a.halt(0); b.halt(0);});
  const tx = a.socket(), rx = a.socket(), other = b.socket();
  bind(tx.thread, tx.owner, 0, local);
  bind(rx.thread, rx.owner, 52430, local);
  bind(other.thread, other.owner, 52430, local);
  assert.equal(rx.owner[fd]['java/io/FileDescriptor/fd'], -2);
  const target = packet(52430, [-1, 2, -128]);
  send(tx.thread, tx.owner, target);
  target['java/net/DatagramPacket/buf'].array[0] = 9;
  assert.equal(available(other.thread, other.owner), 0);
  assert.equal(available(rx.thread, rx.owner), 3);
  const small = [0], large = [0, 0, 0, 0];
  assert.equal(peek(rx.thread, rx.owner, packet(0, small)), tx.owner[port]);
  assert.deepEqual(small, [-1]);
  assert.equal(available(rx.thread, rx.owner), 3);
  receive(rx.thread, rx.owner, packet(0, large));
  assert.deepEqual(large, [-1, 2, -128, 0]);
  send(other.thread, tx.owner, target);
  assert.equal(other.results.at(-1), 'Ljava/net/SocketException;');
  assert.equal(available(rx.thread, rx.owner), 0);
  rx.owner['java/net/AbstractPlainDatagramSocketImpl/timeout'] = 40;
  receive(rx.thread, rx.owner, packet(0, [0]));
  receive(other.thread, other.owner, packet(0, [0]));
  a.halt(0);
  await wait(80);
  assert.equal(rx.thread.getStatus(), ThreadStatus.TERMINATED);
  assert.equal(rx.thread.abortHostRequest, null);
  assert.equal(rx.owner[fd]['java/io/FileDescriptor/fd'], -1);
  assert.deepEqual(rx.results, [undefined]);
  assert.equal(other.thread.getStatus(), ThreadStatus.ASYNC_WAITING);
  close(b.socket().thread, other.owner);
  assert.equal(other.results.at(-1), 'Ljava/net/SocketException;');
});

test('halt and cancellation release real idle and waiting Node UDP handles', {timeout: 15000}, async t => {
  async function listen(port) {
    const socket = dgram.createSocket('udp4');
    socket.bind(port, '127.0.0.1');
    await once(socket, 'listening');
    t.after(() => socket.close());
    return socket.address().port;
  }
  const peer = await listen(0);
  const vm = machine('127.0.0.1:' + peer);
  t.after(() => vm.halt(0));
  async function open() {
    const socket = vm.socket();
    const bound = new Promise(resolve => { socket.thread.resumeNative = resolve; });
    bind(socket.thread, socket.owner, 0, local);
    assert.equal(await bound, undefined);
    assert.ok(socket.owner[port] > 0);
    return socket;
  }
  const idle = await open(), waiting = await open(), cancelled = await open();
  receive(waiting.thread, waiting.owner, packet(0, [0]));
  receive(cancelled.thread, cancelled.owner, packet(0, [0]));
  cancelled.thread.halt();
  await turn();
  assert.equal(cancelled.thread.abortHostRequest, null);
  assert.deepEqual(cancelled.results, [undefined, undefined]);
  await listen(cancelled.owner[port]);
  vm.halt(0);
  await turn();
  assert.equal(waiting.thread.abortHostRequest, null);
  assert.equal(waiting.thread.getStatus(), ThreadStatus.TERMINATED);
  assert.deepEqual(waiting.results, [undefined, undefined]);
  await listen(idle.owner[port]);
  await listen(waiting.owner[port]);
});

test('a bound receiver accepts the permitted peer before any outbound packet', {timeout: 12000}, async t => {
  const server = dgram.createSocket('udp4');
  server.bind(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const remote = server.address().port, vm = machine('127.0.0.1:' + remote);
  t.after(() => vm.halt(0));
  const {thread, owner} = vm.socket();
  const bound = new Promise(resolve => { thread.resumeNative = resolve; });
  bind(thread, owner, 0, address(0));
  assert.equal(await bound, undefined);
  const data = [11, 11, 11, 11], incoming = packet(0, data);
  owner['java/net/AbstractPlainDatagramSocketImpl/timeout'] = 2000;
  const delivered = new Promise(resolve => { thread.resumeNative = resolve; });
  receive(thread, owner, incoming);
  assert.equal(thread.getStatus(), ThreadStatus.ASYNC_WAITING);
  server.send(Buffer.from([254, 0, 127]), owner[port], '127.0.0.1');
  assert.equal(await delivered, undefined);
  assert.deepEqual(data, [-2, 0, 127, 11]);
  assert.equal(incoming['java/net/DatagramPacket/length'], 3);
  assert.equal(incoming['java/net/DatagramPacket/port'], remote);
  assert.equal(thread.abortHostRequest, null);
});
