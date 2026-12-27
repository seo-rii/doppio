'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const net = require('node:net');
const {once} = require('node:events');
const {test} = require('node:test');
const {setImmediate: turn} = require('node:timers/promises');
const root = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname, '../build/release-cli');
const JVM = require(path.join(root,'src/jvm')).default;
const {JVMThread} = require(path.join(root,'src/threading'));
const {JVMStatus,ThreadStatus} = require(path.join(root,'src/enums'));
const {LoopbackSocket} = require(path.join(root,'src/SocketHost'));

// Keep real JVM.halt and JVMThread.halt. Substitute only the Java return
// continuation, guest exception creation and the scheduling of guest frames.
function machine(port) {
  const vm = Object.create(JVM.prototype);
  const threads = [];
  Object.assign(vm,{
    status:JVMStatus.RUNNING, getSystemProperty:name=>name==='doppio.tcp.loopback'?'127.0.0.1:'+port:undefined,
    getBootstrapClassLoader:()=>({}), getParker:()=>({cancel(){}}), isJITDisabled:()=>true,
    threadPool:{isHalted:()=>false,statusChange(){},halt(){for(const t of threads)t.halt();}}
  });
  vm.newThread = () => {
    const thread = new JVMThread(vm,vm.threadPool,{});
    threads.push(thread);
    thread.stack.push({});
    thread.results=[];
    thread.asyncReturn = value => {
      thread.results.push(value);
      thread.setStatus(ThreadStatus.RUNNABLE);
      thread.returned(value);
    };
    thread.throwNewException = type=>thread.results.push(type);
    return thread;
  };
  return vm;
}

test('VM halt closes idle and pending sockets only in that VM, with no late resumptions', {timeout:12000}, async t=>{
  const server = net.createServer();
  const clients = [];
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const port=server.address().port;
  const first=machine(port), second=machine(port);
  t.after(()=>{
    first.halt(0);
    second.halt(0);
    for (const peer of clients) peer.destroy();
    server.close();
  });
  async function connect(vm) {
    const owner={'java/net/SocketImpl/fd':{}};
    const thread=vm.newThread();
    const address={'java/net/InetAddress/holder':{
      'java/net/InetAddress$InetAddressHolder/address':0x7f000001,
      'java/net/InetAddress$InetAddressHolder/family':1
    }};
    LoopbackSocket.create(thread,owner,true);
    const socket=LoopbackSocket.of(thread,owner);
    const accepted=once(server,'connection');
    const connected=new Promise(resolve=>{thread.returned=resolve;});
    socket.connect(thread,address,port,5000);
    const [[peer]]=await Promise.all([accepted,connected]);
    clients.push(peer);
    peer.resume();
    return {peer,socket,thread,owner,closed:once(peer,'close')};
  }

  const idle=await connect(first);
  const pending=await connect(first);
  const other=await connect(second);
  const wrong=second.newThread();
  assert.equal(LoopbackSocket.of(wrong,idle.owner),undefined);
  assert.deepEqual(wrong.results,['Ljava/net/SocketException;']);
  pending.socket.read(pending.thread,{array:[0]},0,1,5000);
  assert.equal(pending.thread.getStatus(),ThreadStatus.ASYNC_WAITING);
  first.halt(0);
  await Promise.all([idle.closed,pending.closed]);
  assert.equal(pending.thread.getStatus(),ThreadStatus.TERMINATED);
  assert.equal(pending.thread.abortHostRequest,null);
  assert.deepEqual(pending.thread.results,[undefined]);
  assert.equal(other.peer.destroyed,false);

  const byte={array:[0]};
  const complete=new Promise(resolve=>{other.thread.returned=resolve;});
  other.socket.read(other.thread,byte,0,1,5000);
  other.peer.write(Buffer.from([255]));
  assert.equal(await complete,1);
  assert.equal(byte.array[0],-1);
  other.socket.read(other.thread,byte,0,1,5000);
  other.thread.halt();
  await other.closed;
  await turn();
  assert.equal(other.thread.getStatus(),ThreadStatus.TERMINATED);
  assert.deepEqual(other.thread.results,[undefined,1]);
});
