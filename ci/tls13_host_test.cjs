'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const {once} = require('node:events');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const {test} = require('node:test');
const {setTimeout: delay} = require('node:timers/promises');
const root = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname,'../build/release-cli');
const {configureTLS13,TLS13Settings,tls13Profile} = require(path.join(root,'src/TLS13Host'));
const {LoopbackSocket,stopLoopbackSockets} = require(path.join(root,'src/SocketHost'));

const property = 'doppio.tls13.profile';
const denied = 'Ljava/net/SocketException;';
function file(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-tls13-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  return path.join(directory,'profile.json');
}

test('absent and malformed TLS grants cannot install a provider', t=>{
  const vm = {};
  const profile = file(t);
  const enabled = () => TLS13Settings['enabled0()Z']({getJVM:()=>vm});
  assert.equal(configureTLS13(vm,undefined),undefined);
  assert.equal(enabled(),false);
  for (const data of [
    {},{connect:'localhost:1'},{connect:'[::]:2'},{listen:'0.0.0.0:5'},
    {connect:'127.0.0.1:0'},{connect:'127.0.0.1:65536'},{connect:'::1:443'},
    {listen:'[::1]:0'},{connect:'127.0.0.1:443',ca:'relative.pem'},
    {connect:'127.0.0.1:443',ca:profile},
    {connect:'127.0.0.1:443',rejectUnauthorized:false},
    {connect:'[::1]:443',client:{key:profile,cert:profile}},
    {listen:'127.0.0.1:0',requireClientAuth:'yes'}
  ]) {
    fs.writeFileSync(profile,JSON.stringify(data));
    assert.throws(()=>configureTLS13(vm,{[property]:profile}),/Invalid host TLS 1.3 profile/);
    assert.equal(enabled(),false);
  }
  fs.writeFileSync(profile,JSON.stringify({connect:'[::1]:443'}));
  assert.throws(()=>configureTLS13(vm,{[property]:profile,'doppio.tcp.guest':'[::1]:443'}),TypeError);
  assert.equal(enabled(),false);
});

test('a marked socket cannot pass raw bytes before TLS or activate the other address family',
  {timeout:15000},async t=>{
    const server = net.createServer();
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const {port} = server.address();
    const profile = file(t);
    fs.writeFileSync(profile,JSON.stringify({connect:'127.0.0.1:'+port}));
    const vm = {getSystemProperty:()=>undefined};
    const options = configureTLS13(vm,{[property]:profile,other:'kept'});
    assert.deepEqual(options,{other:'kept'});
    const otherVM = {};
    configureTLS13(otherVM,{[property]:profile});
    fs.writeFileSync(profile,'{}');
    let peer;
    t.after(()=>{stopLoopbackSockets(vm);if (peer) peer.destroy();server.close();});
    const errors = [];
    const connected = Promise.withResolvers();
    const thread = {
      getJVM:()=>vm, setStatus:status=>{thread.status=status;}, getStatus:()=>thread.status,
      throwNewException:type=>errors.push(type), asyncReturn:()=>connected.resolve()
    };
    const view = {};
    const impl = {'java/net/SocketImpl/socket':view,
      'java/net/SocketImpl/fd':{'java/io/FileDescriptor/fd':-1}};
    LoopbackSocket.create(thread,impl,1);
    assert.deepEqual(errors.splice(0),[denied]);
    TLS13Settings['mark0(Ljava/lang/Object;)V'](thread,view);
    assert.equal(tls13Profile(vm,view).connect.port,port);
    assert.equal(tls13Profile(otherVM,view),undefined);
    LoopbackSocket.create(thread,impl,1);
    const transport = LoopbackSocket.of(thread,impl);
    const literal = family=>({'java/net/InetAddress/holder':{
      'java/net/InetAddress$InetAddressHolder/address':0x7f000001,
      'java/net/InetAddress$InetAddressHolder/family':family
    }});
    transport.connect(thread,literal(2),port,1000);
    assert.deepEqual(errors.splice(0),[denied]);
    const accepted = once(server,'connection');
    transport.connect(thread,literal(1),port,1000);
    [peer] = await accepted;
    await connected.promise;
    let bytes = 0;
    peer.on('data',chunk=>{bytes += chunk.length;});
    peer.on('error',()=>{});
    peer.write('not encrypted');
    const buffer = {array:[100,101,102]};
    transport.write(thread,buffer,0,3);
    transport.read(thread,buffer,0,3,10);
    transport.available(thread);
    transport.shutdown(thread,1);
    assert.deepEqual(errors,[denied,denied,denied,denied]);
    assert.deepEqual(buffer.array,[100,101,102]);
    await delay(30);
    assert.equal(bytes,0);
  });
