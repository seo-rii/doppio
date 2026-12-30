// Run real IPv4 or IPv6 loopback listeners on the native JDKs and the Linux release VM.
// The browser is denied raw TCP. Both guest-only runs must succeed while
// the same host port is occupied and records zero network contacts.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

assert.equal(process.platform,'linux');
const ipv6 = process.argv.includes('--ipv6');
const literal = ipv6 ? '::1' : '127.0.0.1';
const address = ipv6 ? '[::1]:' : '127.0.0.1:';
const root = process.cwd(), runner = path.resolve('build/release-cli/console/runner.js');
const asynchronous = process.argv.includes('--async');
const probe = asynchronous ? 'TcpAsyncProbe' : 'TcpChannelProbe';
const mainClass = 'classes.modern_test.' + probe;
const source = path.resolve('ci/library_probes/' + probe + '.java');
const hash = data => createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision = () => execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const folder = fs.mkdtempSync(path.resolve(asynchronous ?
    (ipv6 ? 'build/tcp-async6-' : 'build/tcp-async4-') : ipv6 ? 'build/tcp-ipv6-' : 'build/tcp-channels-'));
const ledger = {commit:revision(),runtime:runtimeSnapshot(root,runner),source:hash(fs.readFileSync(source)),rows:[]};
const save = () => fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(folder);
const expected = (asynchronous ? [
  'open=provider,accept,connect,addresses,pending',
  'io=future,handler,scatter,gather,direct,half-close,EOF',
  'lifecycle=timeout,cancel,other-direction-open',
  'default=interrupt-cancel,asynchronous-read-close,EOF',
  'group=custom-pool,graceful,shutdown-now,asynchronous-close',
  ''
] : [
  'selector=accept,connect,write,cancel,nonblocking',
  'buffers=gather,scatter,direct,half-close,EOF',
  'adapters=classic,channel,timeout,stream-close',
  'blocking=virtual-worker,90003-bytes',
  'flow=65537-bytes,ordered,drain',
  'async-close=read-closed',
  'interrupt=accept-closed',
  ''
]).join('\n');

async function reserve(port = 0) {
  const listener = net.createServer(socket=>socket.destroy());
  listener.listen({host:literal,ipv6Only:ipv6,port,exclusive:true});
  await once(listener,'listening');
  const assigned = listener.address().port;
  await new Promise(resolve=>listener.close(resolve));
  return assigned;
}

let browser, guard;
try {
  for (const release of [21,25]) {
    const classesPath = path.join(folder,String(release));
    fs.mkdirSync(classesPath);
    const home = marker.toolchains.find(t=>t.feature===release).home;
    execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-proc:none','-g','-d',classesPath,source],
      {cwd:folder,timeout:60000});
    const tree = treeDigest(classesPath);
    for (const [host,mode] of [
      ['native','serve'],['node','serve'],['node-guest','guest'],['chromium-guest','guest'],
      ['node','listen-only'],['node','client-only'],['node','denied'],['chromium','denied']
    ]) {
      const guest = host.endsWith('-guest'), web = host.startsWith('chromium');
      let contacts = 0;
      if (guest || mode === 'denied') {
        guard = net.createServer(socket=>{contacts++;socket.destroy();});
        guard.listen({host:literal,ipv6Only:ipv6,port:0});
        await once(guard,'listening');
      }
      const port = String(guard ? guard.address().port : await reserve());
      const grants = guest ? ['-Ddoppio.tcp.guest='+address+port] : [];
      if (host === 'node' && (mode === 'listen-only' || mode === 'serve')) {
        grants.push('-Ddoppio.tcp.listen='+address+port);
      }
      if (host === 'node' && (mode === 'client-only' || mode === 'serve')) {
        grants.push('-Ddoppio.tcp.loopback='+address+port);
      }
      if (web && !browser) browser = await createBrowserSession({repoRoot:root});
      const args = [port,mode,literal];
      const result = web
        ? await browser.execute({classesPath,mainClass,arguments:args,javaRelease:release,
          guestTcpPort:guest ? Number(port) : undefined,guestTcpIPv6:ipv6,timeoutMs:120000})
        : await runCommand(host === 'native' ? path.join(home,'bin/java') : process.execPath,[
          ...(host === 'native' ? ['-Xverify:all','-XX:-UsePerfData'] :
            ['--no-deprecation',runner,'-Ddoppio.java.release='+release,...grants]),
          '-cp',classesPath,mainClass,...args],{cwd:folder,timeoutMs:120000});
      if (guard) {
        await new Promise(resolve=>guard.close(resolve));
        guard = null;
      }
      ledger.rows.push({release,host,mode,tree,literal,port,contacts,result});
      save();
      console.log(release,host,mode,result.status,result.stdout.trim(),result.stderr.slice(0,350));
      assert.equal(result.status,'passed');
      assert.equal(result.exitCode,0);
      assert.equal(result.stderr,'');
      if (web) assert.deepEqual(result.browserErrors,[]);
      assert.equal(contacts,0);
      assert.equal(result.stdout,guest || mode === 'serve' ? expected : 'channels=denied\n');
      assert.equal(treeDigest(classesPath),tree);
    }
  }
  assert.equal(ledger.rows.length,16);
  assert.equal(hash(fs.readFileSync(source)),ledger.source);
  assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
  assert.equal(revision(),ledger.commit);
  ledger.status = 'passed';
  save();
} finally {
  if (guard) guard.close();
  if (browser) await browser.close();
}
