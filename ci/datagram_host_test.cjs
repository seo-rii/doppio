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

test('host grants require exact numeric loopback addresses or one explicit multicast group', () => {
  for (const grant of [undefined, '', 'localhost:4100', '127.0.0.1', '127.0.0.1:0',
    '127.0.0.1:65536', '127.0.0.1:015', '127.0.0.1:80/path', '::1:4100', '[::]:4100',
    '[::1]:0', '[::1]:65536', '[::1%lo]:4100', '[::ffff:127.0.0.1]:4100',
    'multicast:239.254.1.2:4100', 'multicast:239.255.1.2:0', 'multicast:239.255.256.1:4100',
    'isolated:239.255.1.2:65536', 'isolated:239.255.01.2:4100', 'isolated:239.255.1.2:4100/extra',
    'multicast:[ff12::173:42%lo]:4100', 'multicast:[ff11::173:42]:4100',
    'multicast:[ff11::173:42%other]:4100', 'multicast:[ff11::0:0%lo]:4100',
    'isolated:[ff11::173:42%lo]:65536', 'isolated:[ff11::173:42%lo]:0',
    'isolated:[ff11::173:12345%lo]:4100', 'multicast:[ff11::173:42%lo]:4100/extra']) {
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

test('selector waits handle racing empty arrivals, expiry and VM shutdown', async t => {
  const nio = datagramNatives['sun/nio/ch/DoppioDatagramChannel'];
  const selector = datagramNatives['sun/nio/ch/DoppioSelector'];
  const generation = selector['generation()I'], awaitChange = selector['awaitChange(II)V'];
  const ready = nio['readyOps(Ljava/net/DatagramSocket;)I'];
  const read = nio['receivePacket(Ljava/net/DatagramSocket;Ljava/net/DatagramPacket;Z)Z'];
  const vm = machine('isolated'), other = machine('isolated');
  t.after(() => {vm.halt(0); other.halt(0);});
  const tx = vm.socket(), rx = vm.socket(), poll = vm.socket(), remote = other.socket();
  const view = {'java/net/DatagramSocket/impl': rx.owner};
  bind(tx.thread, tx.owner, 0, local);
  bind(rx.thread, rx.owner, 0, local);
  const before = generation(poll.thread);
  awaitChange(remote.thread, generation(remote.thread), 0);
  assert.equal(ready(poll.thread, view), 4);
  assert.equal(ready(remote.thread, view), 0);
  assert.equal(read(rx.thread, view, packet(0, [0]), 0), 0);
  send(tx.thread, tx.owner, packet(rx.owner[port], []));
  // A packet arrived between the readiness scan and starting the native wait.
  awaitChange(poll.thread, before, 0);
  assert.notEqual(poll.thread.getStatus(), ThreadStatus.ASYNC_WAITING);
  assert.equal(remote.thread.getStatus(), ThreadStatus.ASYNC_WAITING);
  assert.equal(ready(poll.thread, view), 5);
  assert.equal(read(rx.thread, view, packet(0, [0]), 0), 1);
  assert.equal(ready(poll.thread, view), 4);
  awaitChange(poll.thread, generation(poll.thread), 30);
  assert.equal(poll.thread.getStatus(), ThreadStatus.ASYNC_WAITING);
  send(tx.thread, tx.owner, packet(rx.owner[port], [1]));
  assert.equal(poll.thread.getStatus(), ThreadStatus.RUNNABLE);
  assert.deepEqual(poll.results, [undefined, undefined]);
  awaitChange(poll.thread, generation(poll.thread), 20);
  await wait(60);
  assert.equal(poll.thread.getStatus(), ThreadStatus.RUNNABLE);
  assert.deepEqual(poll.results, [undefined, undefined, undefined]);
  assert.equal(poll.thread.abortHostRequest, null);
  remote.thread.halt();
  assert.equal(remote.thread.abortHostRequest, null);
  selector['signal()V'](other.socket().thread);
  assert.deepEqual(remote.results, [undefined]);
  awaitChange(poll.thread, generation(poll.thread), 5000);
  vm.halt(0);
  assert.equal(poll.thread.abortHostRequest, null);
  assert.equal(poll.thread.getStatus(), ThreadStatus.TERMINATED);
  assert.deepEqual(poll.results, [undefined, undefined, undefined]);
});

test('host channel write readiness tracks pending bytes and resumes on completion', {timeout: 10000}, async t => {
  const peer = dgram.createSocket('udp4');
  peer.bind(0, '127.0.0.1');
  await once(peer, 'listening');
  t.after(() => peer.close());
  const target = peer.address().port, vm = machine('127.0.0.1:' + target);
  t.after(() => vm.halt(0));
  const tx = vm.socket(), poll = vm.socket();
  const nio = datagramNatives['sun/nio/ch/DoppioDatagramChannel'];
  const selector = datagramNatives['sun/nio/ch/DoppioSelector'];
  const ready = nio['readyOps(Ljava/net/DatagramSocket;)I'];
  const write = nio['sendNow(Ljava/net/DatagramSocket;Ljava/net/DatagramPacket;)Z'];
  const view = {'java/net/DatagramSocket/impl': tx.owner};
  udp['socketSetOption0(ILjava/lang/Object;)V'](tx.thread, tx.owner, 4097, {'java/lang/Integer/value': 1024});
  const bound = new Promise(resolve => { tx.thread.resumeNative = resolve; });
  bind(tx.thread, tx.owner, 0, local);
  assert.equal(await bound, undefined);
  const message = once(peer, 'message');
  const generation = selector['generation()I'](poll.thread);
  const payload = Buffer.alloc(1024, 203);
  assert.equal(write(tx.thread, view, packet(target, payload)), 1);
  payload.fill(0);
  assert.equal(ready(tx.thread, view), 0);
  assert.equal(write(tx.thread, view, packet(target, [9])), 0);
  const writable = new Promise(resolve => { poll.thread.resumeNative = resolve; });
  selector['awaitChange(II)V'](poll.thread, generation, 0);
  await writable;
  assert.equal(ready(tx.thread, view), 4);
  const [received] = await message;
  assert.deepEqual(received, Buffer.alloc(1024, 203));
});

test('isolated multicast requires an exact grant and keeps memberships private to one VM', t => {
  const grant = 'isolated:239.255.173.42:52846';
  const a = machine(grant), b = machine(grant), plain = machine('isolated');
  t.after(() => { a.halt(0); b.halt(0); plain.halt(0); });
  const group = address(0xefffad2a | 0), dest = 52846;
  const join = udp['join(Ljava/net/InetAddress;Ljava/net/NetworkInterface;)V'];
  const leave = udp['leave(Ljava/net/InetAddress;Ljava/net/NetworkInterface;)V'];
  const set = udp['socketSetOption0(ILjava/lang/Object;)V'];
  const device = {'java/net/NetworkInterface/addrs': {array: [local]}};
  const tx = a.socket(), first = a.socket(), second = b.socket(), denied = plain.socket();
  bind(tx.thread, tx.owner, 0, local);
  for (const s of [first, second, denied]) {
    bind(s.thread, s.owner, dest, address(0));
    join(s.thread, s.owner, group, device);
  }
  assert.equal(denied.results.at(-1), 'Ljava/lang/SecurityException;');
  const out = packet(dest, [-1, 0, 127]);
  out['java/net/DatagramPacket/address'] = group;
  send(tx.thread, tx.owner, out);
  assert.equal(available(first.thread, first.owner), 3);
  assert.equal(available(second.thread, second.owner), 0);
  receive(first.thread, first.owner, packet(0, [0, 0, 0]));
  // Legacy IP_MULTICAST_LOOP stores whether local delivery is disabled.
  set(tx.thread, tx.owner, 18, {'java/lang/Boolean/value': 1});
  send(tx.thread, tx.owner, out);
  assert.equal(available(first.thread, first.owner), 0);
  set(tx.thread, tx.owner, 18, {'java/lang/Boolean/value': 0});
  leave(first.thread, first.owner, group, device);
  send(tx.thread, tx.owner, out);
  assert.equal(available(first.thread, first.owner), 0);
  join(first.thread, first.owner, group, {'java/net/NetworkInterface/addrs': {array: [address(0)]}});
  assert.equal(first.results.at(-1), 'Ljava/lang/SecurityException;');
  out['java/net/DatagramPacket/port']++;
  send(tx.thread, tx.owner, out);
  assert.equal(tx.results.at(-1), 'Ljava/lang/SecurityException;');
});
