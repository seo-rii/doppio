// A disposable CA signs two different local peer identities. Neither
// provider is allowed to bypass PKIX or IP endpoint identification.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

assert.equal(process.platform,'linux');
const modern = process.argv.includes('--tls13');
const root = process.cwd(), runner = path.resolve('build/release-cli/console/runner.js');
const mainClass = 'classes.modern_test.TlsLoopbackProbe';
const source = path.resolve('ci/library_probes/TlsLoopbackProbe.java');
const hash = data => createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision = () => execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const folder = fs.mkdtempSync(path.resolve(modern ? 'build/tls13-loopback-' : 'build/tls-loopback-'));
const ledger = {commit:revision(),runtime:runtimeSnapshot(root,runner),source:hash(fs.readFileSync(source)),rows:[]};
const save = () => fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(folder);
const timeoutMs = 180000;
const cipher = modern ? 'TLS_AES_128_GCM_SHA256' : 'DHE-RSA-AES128-GCM-SHA256';
const version = modern ? 'TLSv1.3' : 'TLSv1.2';
const success = (modern ? 'handshake=TLSv1.3/TLS_AES_128_GCM_SHA256\n' :
  'handshake=TLSv1.2/TLS_DHE_RSA_WITH_AES_128_GCM_SHA256\n') +
  'session=listener,verified-peer,mutual-auth,metadata\n' +
  (modern ? 'alpn=http/1.1,request,response\n' : 'binary=513\n');
const bytes = Buffer.from(Array.from({length:513},(_,i)=>(i*91+7)&255));
const response = Buffer.from('HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\nverified');
const request = address => Buffer.from('GET /verified HTTP/1.1\r\nHost: ' +
  (address === '::1' ? '[::1]' : address) + '\r\nConnection: close\r\n\r\n');
const material = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-jsse-'));

const cleanup = () => fs.rmSync(material,{recursive:true,force:true});
process.once('exit',cleanup);
const listens = mode => mode === 'server' || mode === 'client-auth';

const serverOnly = mode => mode === 'server-auth' || mode === 'configured-unused';

function peerOptions(name='peer') {
  const read = item => fs.readFileSync(path.join(material,item));
  return {cert:read(name+'.pem'),key:read(name+'.key'),ca:read('trusted.pem'),
    minVersion:version,maxVersion:version,ciphers:cipher,rejectUnauthorized:true,
    ...(modern ? {ALPNProtocols:['http/1.1']} : {})};
}

function transfer(socket,address,record,client,serverAuthOnly=false) {
  record.connected++;
  if (record.reused) record.reused.push(socket.isSessionReused());
  const peer = socket.getPeerCertificate();
  const authenticated = socket.authorized && !socket.authorizationError && peer?.subject?.CN === 'JavaFixture';
  record.verified = authenticated && (record.connected === 1 || record.verified);
  const identity = serverAuthOnly ? !peer?.raw && !record.verified : record.verified;
  const correct = identity && socket.remoteAddress === address && socket.localAddress === address &&
    socket.getProtocol() === version && socket.getCipher().name === cipher &&
    (!modern || socket.alpnProtocol === 'http/1.1');
  if (!correct) return socket.destroy();
  const expected = modern ? (client ? response : request(address)) : bytes;
  let received = Buffer.alloc(0);
  socket.on('data',chunk=>{
    if (received.length + chunk.length > expected.length) return socket.destroy();
    received = Buffer.concat([received,chunk]);
    if (received.length === expected.length) {
      record.bytes = received.equals(expected) ? received.length : -1;
      if (record.sizes) record.sizes.push(record.bytes);
      if (client) socket.end();
      else socket.end(modern ? response : received);
    }
  });
  if (client) socket.write(modern ? request(address) : bytes);
}

function launch(host,home,classes,release,address,mode,port) {
  const server = listens(mode);
  const endpoint = (address === '::1' ? '[::1]:' : '127.0.0.1:') + port;
  const grant = '-Ddoppio.tcp.' + (server ? 'listen' : 'loopback') + '=' + endpoint;
  const options = mode === 'denied' ? [] : [grant];
  if (modern && host === 'node') {
    const file = path.join(material,'profile.json');
    const profile = {ca:path.join(material,mode==='trust' ? 'unrelated.pem' : 'trusted.pem')};
    const identity = {cert:path.join(material,'identity-bundle.pem'),key:path.join(material,'identity.key')};
    if (server) Object.assign(profile,{listen:endpoint,server:identity,requireClientAuth:true});
    else Object.assign(profile,{connect:mode === 'denied' ? address+':1' : endpoint,client:identity});
    if (mode === 'server-auth') delete profile.client;
    fs.writeFileSync(file,JSON.stringify(profile));
    options.length = 0;
    if (mode !== 'disabled') options.push('-Ddoppio.tls13.profile='+file);
  }
  const cmd = host === 'native' ? [path.join(home,'bin/java'),'-XX:-UsePerfData','-Xverify:all'] :
    [process.execPath,'--no-deprecation',runner,'-Ddoppio.java.release='+release,...options];
  return [...cmd,'-Djdk.tls.ephemeralDHKeySize=2048','-cp',classes,mainClass,address,String(port),mode,
    modern && host === 'node' ? (mode === 'disabled' ? path.join(material,'profile.json') : '-') : material,...(modern ? [host] : [])];
}

async function javaClient(host,home,classes,release,address,mode,record) {
  const clients = new Set();
  const serverAuthOnly = serverOnly(mode);
  const server = mode === 'timeout' ? net.createServer(socket => socket.resume()) :
    tls.createServer({...peerOptions(mode === 'identity' ? 'mismatch' : 'peer'),
      requestCert:!serverAuthOnly,dhparam:'auto',handshakeTimeout:120000},
    socket => {
      transfer(socket,address,record,false,serverAuthOnly);
      // Fresh server contexts decline earlier tickets. The last one also
      // presents a trusted certificate for a different loopback address.
      if (mode === 'rotate') server.setSecureContext(peerOptions(record.connected === 1 ? 'peer' : 'mismatch'));
    });
  server.on('connection',socket=>{
    record.connections++;
    clients.add(socket);
    socket.on('error',()=>{});
    socket.on('close',()=>clients.delete(socket));
  });
  server.on('tlsClientError',error=>record.handshakeErrors.push(error.code || error.name));
  server.listen({host:address,ipv6Only:address==='::1',port:0,exclusive:true});
  await once(server,'listening');
  try {
    const [command,...args] = launch(host,home,classes,release,address,mode,server.address().port);
    return await runCommand(command,args,{cwd:folder,timeoutMs});
  } finally {
    for (const socket of clients) socket.destroy();
    await new Promise(resolve=>server.close(resolve));
  }
}

function createMaterial(directory,keytool) {
  const run = (file,args) => execFileSync(file,args,{cwd:directory,stdio:'pipe',timeout:45000});
  const password = 'local-fixture';
  const generate = (name,cn) => ['-newkey','rsa:2048','-nodes','-sha256','-keyout',name+'.key','-subj','/CN='+cn];
  for (const name of ['trusted','unrelated']) {
    run('openssl',['req','-x509',...generate(name,name+'-test-ca'),'-days','2','-out',name+'.pem',
      '-addext','basicConstraints=critical,CA:TRUE','-addext','keyUsage=critical,keyCertSign,cRLSign']);
    run(keytool,['-importcert','-noprompt','-alias','local-test-ca','-storetype','JKS','-keystore',
      name+'.jks','-storepass',password,'-file',name+'.pem']);
  }
  for (const name of ['peer','identity','mismatch']) {
    run('openssl',['req','-new',...generate(name,name==='identity' ? 'JavaFixture' : 'LoopbackPeer'),'-out',name+'.csr']);
    const names = name === 'mismatch' ? 'IP:127.0.0.2' : 'IP:127.0.0.1,IP:::1';
    fs.writeFileSync(path.join(directory,'certificate.ext'),[
      'basicConstraints=critical,CA:FALSE','keyUsage=critical,digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth,clientAuth','subjectAltName='+names,''
    ].join('\n'));
    run('openssl',['x509','-req','-in',name+'.csr','-CA','trusted.pem','-CAkey','trusted.key',
      '-CAcreateserial','-out',name+'.pem','-days','2','-sha256','-extfile','certificate.ext']);
  }
  fs.writeFileSync(path.join(directory,'identity-bundle.pem'),Buffer.concat(['identity.pem','trusted.pem']
    .map(name=>fs.readFileSync(path.join(directory,name)))));
  run('openssl',['pkcs12','-export','-in','identity.pem','-inkey','identity.key','-certfile','trusted.pem',
    '-out','identity.p12','-passout','pass:'+password]);
  run(keytool,['-importkeystore','-noprompt','-srckeystore','identity.p12','-srcstoretype','PKCS12',
    '-srcstorepass',password,'-destkeystore','identity.jks','-deststoretype','JKS','-deststorepass',password]);
}

async function javaServer(host,home,classes,release,address,mode,record) {
  const [command,...args] = launch(host,home,classes,release,address,mode,0);
  // The listener chooses its own port. Start the independent TLS client
  // only after the guest has published the verified loopback bind.
  const child = spawn(command,args,{cwd:folder,stdio:['ignore','pipe','pipe'],timeout:timeoutMs});
  let stdout = '', stderr = '', socket, done;
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stderr.on('data',s=>{stderr+=s;});
  child.stdout.on('data',s=>{
    stdout += s;
    if (socket) return;
    const match = /^ready=([1-9][0-9]{0,4})\n/.exec(stdout);
    if (!match || Number(match[1]) > 65535) return;
    const options = peerOptions();
    if (mode === 'client-auth') {
      delete options.cert;
      delete options.key;
    }
    socket = tls.connect({...options,host:address,port:Number(match[1])},
      ()=>{
        if (modern && mode === 'client-auth') return;
        transfer(socket,address,record,true);
      });
    socket.once('connect',()=>{record.connections++;});
    socket.on('error',error=>{
      record.handshakeErrors.push(error.code || error.name);
      if (/certificate required/i.test(error.reason || '')) record.certificateRequired = true;
    });
    socket.setTimeout(120000,()=>socket.destroy());
    done = new Promise(resolve=>socket.once('close',resolve));
  });
  try {
    const [exitCode,signal] = await once(child,'close');
    if (done) await done;
    return {exitCode,signal,stdout,stderr,status:exitCode===0?'passed':'failed'};
  } finally {
    if (socket) socket.destroy();
  }
}

try {
  createMaterial(material,path.join(marker.toolchains.find(t=>t.feature===21).home,'bin/keytool'));
  for (const release of [21,25]) {
    const classes = path.join(folder,String(release));
    fs.mkdirSync(classes);
    const home = marker.toolchains.find(t=>t.feature===release).home;
    execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-proc:none','-g','-d',classes,source],
      {cwd:folder,timeout:60000});
    const tree = treeDigest(classes);
    for (const [mode,address] of [['client','127.0.0.1'],['server','::1'],['identity','127.0.0.1'],
                                  ['trust','::1'],['client-auth','127.0.0.1'],['denied','127.0.0.1'],
                                  ...(modern ? [['alpn','::1'],['disabled','127.0.0.1'],
                                              ['server-auth','::1'],['configured-unused','127.0.0.1'],
                                              ['timeout','127.0.0.1'],['cache','127.0.0.1'],
                                              ['resume','127.0.0.1'],['resume6','::1'],['rotate','::1']] : [])]) {
      for (const host of mode === 'denied' || mode === 'disabled' ? ['node'] : ['native','node']) {
        const peer = {connections:0,connected:0,verified:false,bytes:0,handshakeErrors:[]};
        if (mode === 'resume' || mode === 'resume6' || mode === 'rotate') Object.assign(peer,{reused:[],sizes:[]});
        const run = listens(mode) ? javaServer : javaClient;
        const result = await run(host,home,classes,release,address,mode,peer);
        ledger.rows.push({release,host,mode,address,tree,peer,result});
        save();
        console.log(release,host,mode,address,result.status,peer.connected,peer.bytes,result.stderr.slice(0,400));
        assert.equal(result.status,'passed');
        assert.equal(result.exitCode,0);
        assert.equal(result.stderr,'');
        if (mode === 'rotate') {
          assert.equal(result.stdout,'rotate=fresh,reverify,reject\n');
          assert.equal(peer.connections,3);
          assert.equal(peer.connected,2);
          assert.equal(peer.verified,true);
          assert.deepEqual(peer.reused,[false,false]);
          assert.deepEqual(peer.sizes,Array(2).fill(request(address).length));
          assert.equal(treeDigest(classes),tree);
          continue;
        }
        if (mode === 'resume' || mode === 'resume6') {
          assert.equal(result.stdout,'resume=ticket,reuse,consume,invalidate,expire,isolate,miss\n');
          assert.equal(peer.connections,7);
          assert.equal(peer.connected,6);
          assert.equal(peer.verified,true);
          assert.deepEqual(peer.reused,[false,true,false,false,false,true]);
          assert.deepEqual(peer.sizes,Array(6).fill(request(address).length));
          assert.equal(treeDigest(classes),tree);
          continue;
        }
        if (mode === 'cache') {
          assert.equal(result.stdout,'cache=access,evict,resize,invalidate\n');
          assert.equal(peer.connections,3);
          assert.equal(peer.connected,3);
          assert.equal(peer.verified,true);
          assert.equal(peer.bytes,0);
          assert.deepEqual(peer.handshakeErrors,[]);
          assert.equal(treeDigest(classes),tree);
          continue;
        }
        const accepted = mode === 'client' || mode === 'server' || serverOnly(mode);
        const positive = serverOnly(mode) ? success.replace('mutual-auth','server-auth') : success;
        const output = listens(mode) ? result.stdout.replace(/^ready=[1-9][0-9]{0,4}\n/,'') : result.stdout;
        assert.equal(output,accepted ? positive : mode === 'denied' || mode === 'disabled' ? 'tls='+mode+'\n' : 'rejected='+mode+'\n');
        assert.equal(peer.connections,mode==='denied'||mode==='disabled'?0:1);
        assert.equal(peer.connected,accepted?1:0);
        assert.equal(peer.verified,accepted && !serverOnly(mode));
        if (modern && mode === 'client-auth') {
          // OpenSSL uses different library prefixes for the same TLS
          // certificate_required alert. Accept only that specific alert.
          assert.ok(peer.certificateRequired || peer.handshakeErrors.some(code=>/_ALERT_CERTIFICATE_REQUIRED$/.test(code)));
        }
        const count = modern ? (listens(mode) ? response.length : request(address).length) : bytes.length;
        assert.equal(peer.bytes,accepted ? count : 0);
        if (accepted || mode==='denied') assert.deepEqual(peer.handshakeErrors,[]);
        assert.equal(treeDigest(classes),tree);
      }
    }
  }
  assert.equal(ledger.rows.length,modern ? 56 : 22);
  assert.equal(hash(fs.readFileSync(source)),ledger.source);
  assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
  assert.equal(revision(),ledger.commit);
  ledger.status='passed';
  save();
} finally {
  cleanup();
  process.removeListener('exit',cleanup);
}
