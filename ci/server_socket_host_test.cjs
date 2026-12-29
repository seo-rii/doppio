'use strict';

const assert = require('node:assert/strict');
const {once} = require('node:events');
const net = require('node:net');
const path = require('node:path');
const {test} = require('node:test');
const {setImmediate: turn, setTimeout: delay} = require('node:timers/promises');
const root = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname, '../build/release-cli');
const JVM = require(path.join(root,'src/jvm')).default;
const {JVMThread} = require(path.join(root,'src/threading'));
const {JVMStatus,ThreadStatus} = require(path.join(root,'src/enums'));
const {LoopbackSocket} = require(path.join(root,'src/SocketHost'));

const listen = 'doppio.tcp.listen', client = 'doppio.tcp.loopback';
const closed = 'Ljava/net/SocketException;', bind = 'Ljava/net/BindException;';
const timeout = 'Ljava/net/SocketTimeoutException;';
const local = '127.0.0.1', fd = 'java/net/SocketImpl/fd', number = 'java/io/FileDescriptor/fd';
const localport = 'java/net/SocketImpl/localport';
function address(ip = 0x7f000001,family = 1) {
  return {'java/net/InetAddress/holder':{
    'java/net/InetAddress$InetAddressHolder/address':ip,
    'java/net/InetAddress$InetAddressHolder/family':family
  }};
}

// Exercise real Node networking, Pending, JVM.halt and JVMThread.halt.
// Only replace guest frame continuations with a promise recording the result.
function machine(t, properties = {[listen]:local+':0'}) {
  const threads = [], vm = Object.create(JVM.prototype);
  Object.assign(vm,{
    status:JVMStatus.RUNNING, systemProperties:properties,
    getBootstrapClassLoader:()=>({}), getParker:()=>({cancel(){}}), isJITDisabled:()=>true,
    threadPool:{isHalted:()=>false,statusChange(){},halt(){for (const thr of threads) thr.halt();}}
  });
  vm.call = fn => {
    const thread = new JVMThread(vm,vm.threadPool,{});
    thread.stack.push({});
    threads.push(thread);
    const results = [];
    let complete;
    const result = new Promise(resolve=>{complete=resolve;});
    thread.asyncReturn = thread.throwNewException = value => {
      results.push(value);
      thread.setStatus(ThreadStatus.RUNNABLE);
      complete(value);
    };
    fn(thread);
    return {thread,results,result};
  };
  t.after(()=>vm.halt(0));
  return vm;
}

function provision(vm, server = true) {
  const owner = {[fd]:{[number]:-1}, 'java/net/SocketImpl/serverSocket':server ? {} : null};
  const creation = vm.call(thread=>LoopbackSocket.create(thread,owner,1));
  if (creation.results.length) return creation.results[0];
  let socket;
  vm.call(thread=>{socket=LoopbackSocket.of(thread,owner);});
  return {owner,socket};
}

async function start(vm, port = 0) {
  const listener = provision(vm);
  const {owner,socket} = listener;
  assert.deepEqual(vm.call(thread=>socket.bind(thread,address(),port)).results,[]);
  const opening = vm.call(thread=>socket.listen(thread,4));
  if (port === 0) assert.equal(await opening.result, undefined);
  else assert.deepEqual(opening.results,[]); // VM-local listen completes synchronously.
  assert.equal(owner[fd][number], -2);
  assert.ok(owner[localport] > 0);
  return listener;
}

function accept(vm, listener, ms) {
  const target = {[fd]:{[number]:-1}};
  listener.owner['java/net/AbstractPlainSocketImpl/timeout'] = ms;
  return {target,...vm.call(thread=>listener.socket.accept(thread,target))};
}

async function connect(t, listener) {
  const socket = net.createConnection({host:local,port:listener.owner[localport]});
  t.after(()=>socket.destroy());
  await once(socket,'connect');
  return socket;
}

test('client grants, malformed grants, address families and requested ports cannot widen a listener', t=>{
  for (const props of [{},{[client]:local+':12345'},{[listen]:'localhost:0'},{[listen]:'0.0.0.0:0'},
    {[listen]:'[::]:0'},{[listen]:'[::ffff:127.0.0.1]:0'},{[listen]:'[::2]:0'},{[listen]:'::1:0'},
    {[listen]:'[::1%lo]:0'},{[listen]:'[::1]:65536'},{[listen]:'[::1]:01'},
    {[listen]:local+':65536'},{[listen]:local+':01'},{[listen]:local+':-1'},{[listen]:'127.0.0.2:0'}]) {
    assert.equal(provision(machine(t,props)),closed);
  }
  const vm = machine(t);
  assert.equal(provision(vm,false),closed);
  const {socket} = provision(vm);
  for (const [addr,port] of [[address(0),0],[address(0x7f000002),0],[address(0x7f000001,2),0],[address(),1]]) {
    assert.deepEqual(vm.call(thread=>socket.bind(thread,addr,port)).results,[bind]);
  }
  assert.deepEqual(vm.call(thread=>socket.connect(thread,address(),0,0)).results,[closed]);
  socket.close();
});

test('server transfer, timeouts, peer ownership and descriptor lifetime', {timeout:15000}, async t=>{
  const vm = machine(t), other = machine(t), listener = await start(vm);
  const stale = accept(vm,listener,10);
  assert.equal(await stale.result,timeout);
  assert.equal(stale.target[fd][number],-1);
  const active = accept(vm,listener,5000);
  const peer = await connect(t,listener);
  assert.equal(await active.result,undefined);
  assert.equal(active.target[localport],peer.remotePort);
  assert.equal(active.target['java/net/SocketImpl/port'],peer.localPort);
  assert.equal(active.target[fd][number],-2);
  assert.deepEqual(other.call(thread=>LoopbackSocket.of(thread,active.target)).results,[closed]);
  let accepted;
  vm.call(thread=>{accepted=LoopbackSocket.of(thread,active.target);});
  listener.socket.close();
  assert.equal(listener.owner[fd][number],-1);
  const bytes = {array:[1,2,3,4]};
  const read = vm.call(thread=>accepted.read(thread,bytes,1,2,5000));
  peer.write(Buffer.from([128,255]));
  assert.equal(await read.result,2);
  assert.deepEqual(bytes.array,[1,-128,-1,4]);
  const data = once(peer,'data');
  assert.equal(await vm.call(thread=>accepted.write(thread,bytes,1,2)).result,undefined);
  assert.deepEqual((await data)[0],Buffer.from([128,255]));
  assert.deepEqual(stale.results,[timeout]);
  const gone = once(peer,'close');
  vm.halt(0);
  await gone;
  assert.equal(active.target[fd][number],-1);
});

test('one close settles all pending accepts once and leaves no late timeout', {timeout:15000}, async t=>{
  const vm = machine(t), listener = await start(vm);
  const first = accept(vm,listener,0), second = accept(vm,listener,80);
  listener.socket.close();
  listener.socket.close();
  assert.deepEqual(await Promise.all([first.result,second.result]),[closed,closed]);
  await delay(120);
  assert.deepEqual(first.results,[closed]);
  assert.deepEqual(second.results,[closed]);
  assert.equal(second.thread.abortHostRequest,null);
});

test('halt drops waiting continuations, closes queued peers and releases the listening port', {timeout:15000}, async t=>{
  const vm = machine(t), waiting = await start(vm), queued = await start(vm);
  const pending = accept(vm,waiting,60);
  const peer = await connect(t,queued);
  peer.resume();
  const released = once(peer,'close');
  vm.halt(0);
  await released;
  await delay(100);
  assert.equal(pending.thread.getStatus(),ThreadStatus.TERMINATED);
  assert.equal(pending.thread.abortHostRequest,null);
  assert.deepEqual(pending.results,[]);
  const reused = net.createServer();
  reused.listen(waiting.owner[localport],local);
  await once(reused,'listening');
  await new Promise(resolve=>reused.close(resolve));
});

test('a VM halted during listen cannot resume an opening frame', {timeout:15000}, async t=>{
  const vm = machine(t), {owner,socket} = provision(vm);
  vm.call(thread=>socket.bind(thread,address(),0));
  const opening = vm.call(thread=>socket.listen(thread,1));
  vm.halt(0);
  await turn();
  await turn();
  assert.deepEqual(opening.results,[]);
  assert.equal(opening.thread.getStatus(),ThreadStatus.TERMINATED);
  assert.equal(owner[fd][number],-1);
});

test('guest endpoints stay in one VM, including backpressure, wraparound and half-close', {timeout:15000}, async t=>{
  const port = 61616;
  const sandbox = {'doppio.tcp.guest':local+':'+port};
  const vm = machine(t,sandbox), other = machine(t,sandbox);
  const listener = await start(vm,port);
  const isolated = provision(other,false);
  assert.deepEqual(other.call(thread=>isolated.socket.connect(thread,address(),port,0)).results,
    ['Ljava/net/ConnectException;']);
  await start(other,port);
  const accepting = accept(vm,listener,5000), caller = provision(vm,false);
  assert.deepEqual(vm.call(thread=>caller.socket.connect(thread,address(),port,0)).results,[]);
  assert.equal(await accepting.result,undefined);
  let peer;
  vm.call(thread=>{peer=LoopbackSocket.of(thread,accepting.target);});
  const input = {array:Array.from({length:196613},(_,i)=>(i * 19 % 256)-128)};
  const writing = vm.call(thread=>caller.socket.write(thread,input,0,input.array.length));
  for (let i = 0; i < 100 && peer.available(writing.thread) < 65536; i++) await turn();
  assert.equal(peer.available(writing.thread),65536);
  assert.deepEqual(writing.results,[]);
  const output = {array:new Array(input.array.length)};
  let offset = 0;
  while (offset < input.array.length) {
    const count = await vm.call(thread=>peer.read(thread,output,offset,
      Math.min(6809,input.array.length-offset),5000)).result;
    assert.ok(count > 0);
    offset += count;
  }
  assert.equal(await writing.result,undefined);
  assert.deepEqual(input.array,output.array);
  vm.call(thread=>caller.socket.shutdown(thread,1));
  assert.equal(await vm.call(thread=>peer.read(thread,output,0,1,5000)).result,-1);
  const finalWrite = vm.call(thread=>peer.write(thread,input,0,input.array.length));
  for (let i = 0; i < 100 && caller.socket.available(finalWrite.thread) < 65536; i++) await turn();
  assert.equal(caller.socket.available(finalWrite.thread),65536);
  caller.socket.close();
  assert.equal(await finalWrite.result,closed);
});

test('malformed guest mode does not fall back to host grants', t=>{
  const vm = machine(t,{'doppio.tcp.guest':'127.0.0.1:0',[listen]:local+':0',[client]:local+':1111'});
  assert.equal(provision(vm),closed);
  assert.equal(provision(vm,false),closed);
});
