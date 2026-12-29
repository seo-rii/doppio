// A disposable CA signs two different local peer identities. Neither
// provider is allowed to bypass PKIX or IP endpoint identification.
import assert from 'node:assert/strict';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

assert.equal(process.platform,'linux');
const root = process.cwd(), runner = path.resolve('build/release-cli/console/runner.js');
const mainClass = 'classes.modern_test.TlsLoopbackProbe';
const source = path.resolve('ci/library_probes/TlsLoopbackProbe.java');
const hash = data => createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision = () => execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const folder = fs.mkdtempSync(path.resolve('build/tls-loopback-'));
const ledger = {commit:revision(),runtime:runtimeSnapshot(root,runner),source:hash(fs.readFileSync(source)),rows:[]};
const save = () => fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(folder);
const timeoutMs = 180000;
const cipher = 'DHE-RSA-AES128-GCM-SHA256';
const success = 'handshake=TLSv1.2/TLS_DHE_RSA_WITH_AES_128_GCM_SHA256\n' +
  'session=listener,verified-peer,mutual-auth,metadata\nbinary=513\n';
const bytes = Buffer.from(Array.from({length:513},(_,i)=>(i*91+7)&255));
const material = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-jsse-'));

const cleanup = () => fs.rmSync(material,{recursive:true,force:true});
process.once('exit',cleanup);
const listens = mode => mode === 'server' || mode === 'client-auth';

function peerOptions(name='peer') {
  const read = item => fs.readFileSync(path.join(material,item));
  return {cert:read(name+'.pem'),key:read(name+'.key'),ca:read('trusted.pem'),
    minVersion:'TLSv1.2',maxVersion:'TLSv1.2',ciphers:cipher,rejectUnauthorized:true};
}

function transfer(socket,address,record,client) {
  record.connected++;
  record.verified = socket.authorized && !socket.authorizationError &&
    socket.getPeerCertificate().subject?.CN === 'JavaFixture' &&
    socket.remoteAddress === address && socket.localAddress === address &&
    socket.getProtocol() === 'TLSv1.2' && socket.getCipher().name === cipher;
  if (!record.verified) return socket.destroy();
  let received = Buffer.alloc(0);
  socket.on('data',chunk=>{
    if (received.length + chunk.length > bytes.length) return socket.destroy();
    received = Buffer.concat([received,chunk]);
    if (received.length === bytes.length) {
      record.bytes = received.equals(bytes) ? received.length : -1;
      if (client) socket.end();
      else socket.end(received);
    }
  });
  if (client) socket.write(bytes);
}

function launch(host,home,classes,release,address,mode,port) {
  const server = listens(mode);
  const endpoint = (address === '::1' ? '[::1]:' : '127.0.0.1:') + port;
  const grant = '-Ddoppio.tcp.' + (server ? 'listen' : 'loopback') + '=' + endpoint;
  const cmd = host === 'native' ? [path.join(home,'bin/java'),'-XX:-UsePerfData','-Xverify:all'] :
    [process.execPath,'--no-deprecation',runner,'-Ddoppio.java.release='+release,...(mode==='denied'?[]:[grant])];
  return [...cmd,'-Djdk.tls.ephemeralDHKeySize=2048','-cp',classes,mainClass,address,String(port),mode,material];
}

async function javaClient(host,home,classes,release,address,mode,record) {
  const clients = new Set();
  const server = tls.createServer({...peerOptions(mode === 'identity' ? 'mismatch' : 'peer'),
      requestCert:true,dhparam:'auto',handshakeTimeout:120000},
    socket => transfer(socket,address,record,false));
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
      ()=>transfer(socket,address,record,true));
    socket.once('connect',()=>{record.connections++;});
    socket.on('error',error=>record.handshakeErrors.push(error.code || error.name));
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
                                  ['trust','::1'],['client-auth','127.0.0.1'],['denied','127.0.0.1']]) {
      for (const host of mode === 'denied' ? ['node'] : ['native','node']) {
        const peer = {connections:0,connected:0,verified:false,bytes:0,handshakeErrors:[]};
        const run = listens(mode) ? javaServer : javaClient;
        const result = await run(host,home,classes,release,address,mode,peer);
        ledger.rows.push({release,host,mode,address,tree,peer,result});
        save();
        console.log(release,host,mode,address,result.status,peer.connected,peer.bytes,result.stderr.slice(0,400));
        assert.equal(result.status,'passed');
        assert.equal(result.exitCode,0);
        assert.equal(result.stderr,'');
        const accepted = mode === 'client' || mode === 'server';
        const output = listens(mode) ? result.stdout.replace(/^ready=[1-9][0-9]{0,4}\n/,'') : result.stdout;
        assert.equal(output,accepted ? success : mode === 'denied' ? 'tls=denied\n' : 'rejected='+mode+'\n');
        assert.equal(peer.connections,mode==='denied'?0:1);
        assert.equal(peer.connected,accepted?1:0);
        assert.equal(peer.verified,accepted);
        assert.equal(peer.bytes,accepted?bytes.length:0);
        if (accepted || mode==='denied') assert.deepEqual(peer.handshakeErrors,[]);
        assert.equal(treeDigest(classes),tree);
      }
    }
  }
  assert.equal(ledger.rows.length,22);
  assert.equal(hash(fs.readFileSync(source)),ledger.source);
  assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
  assert.equal(revision(),ledger.commit);
  ledger.status='passed';
  save();
} finally {
  cleanup();
  process.removeListener('exit',cleanup);
}
