// Run real IPv4 loopback listeners on the native JDKs and the Linux release VM.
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
const root = process.cwd(), runner = path.resolve('build/release-cli/console/runner.js');
const mainClass = 'classes.modern_test.TcpServerProbe';
const source = path.resolve('ci/library_probes/TcpServerProbe.java');
const hash = data => createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision = () => execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const folder = fs.mkdtempSync(path.resolve('build/tcp-server-'));
const ledger = {commit:revision(),runtime:runtimeSnapshot(root,runner),source:hash(fs.readFileSync(source)),rows:[]};
const save = () => fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(folder);
execFileSync(process.execPath,['--test','ci/server_socket_host_test.cjs'],{cwd:root,stdio:'inherit',timeout:60000});

const expected = {
  serve: [
    'SERVER|address|duplicate|timeout|retry',
    'SERVER|queued|peer-address|read-timeout',
    'SERVER|virtual-worker|binary=65537|half-close|EOF',
    'SERVER|close-wakes-accept|accepted-survives',
    ''
  ].join('\n'),
  ephemeral:'SERVER|ephemeral|loopback|timeout\n',
  halt:'SERVER|halt\n',
  denied:'SERVER|denied\n'
};

async function reserve(port = 0) {
  const listener = net.createServer(socket=>socket.destroy());
  listener.listen({host:'127.0.0.1',port,exclusive:true});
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
      ['native','serve'],['node','serve'],['native','ephemeral'],['node','listen-only'],
      ['native','halt'],['node','halt'],['node','denied'],['client-only','denied'],['chromium','denied'],
      ['node-guest','serve'],['chromium-guest','serve']
    ]) {
      const guest = host.endsWith('-guest'), web = host.startsWith('chromium');
      let contacts = 0;
      if (guest) {
        guard = net.createServer(socket=>{contacts++;socket.destroy();});
        guard.listen(0,'127.0.0.1');
        await once(guard,'listening');
      }
      const port = String(guest ? guard.address().port : await reserve());
      const grants = guest ? ['-Ddoppio.tcp.guest=127.0.0.1:'+port] : [];
      if (host === 'node') {
        if (mode === 'listen-only') grants.push('-Ddoppio.tcp.listen=127.0.0.1:0');
        if (mode === 'halt' || mode === 'serve') grants.push('-Ddoppio.tcp.listen=127.0.0.1:'+port);
      }
      if (host === 'client-only' || (host === 'node' && mode === 'serve')) {
        grants.push('-Ddoppio.tcp.loopback=127.0.0.1:'+port);
      }
      if (web && !browser) browser = await createBrowserSession({repoRoot:root});
      const result = web
        ? await browser.execute({classesPath,mainClass,arguments:[port,mode],javaRelease:release,
          guestTcpPort:guest ? Number(port) : undefined,timeoutMs:120000})
        : await runCommand(host === 'native' ? path.join(home,'bin/java') : process.execPath,[
          ...(host === 'native' ? ['-Xverify:all','-XX:-UsePerfData'] :
            ['--no-deprecation',runner,'-Ddoppio.java.release='+release,...grants]),
          '-cp',classesPath,mainClass,port,mode],{cwd:folder,timeoutMs:120000});
      if (guard) {
        await new Promise(resolve=>guard.close(resolve));
        guard = null;
      }
      ledger.rows.push({release,host,mode,tree,port,contacts,result});
      save();
      console.log(release,host,mode,result.status,result.stdout.trim(),result.stderr.slice(0,350));
      assert.equal(result.status,'passed');
      assert.equal(result.exitCode,0);
      assert.equal(result.stderr,'');
      if (web) assert.deepEqual(result.browserErrors,[]);
      assert.equal(contacts,0);
      assert.equal(result.stdout,expected[mode === 'listen-only' ? 'ephemeral' : mode]);
      assert.equal(treeDigest(classesPath),tree);
      if (mode === 'halt') assert.equal(await reserve(Number(port)),Number(port));
    }
  }
  assert.equal(ledger.rows.length,22);
  assert.equal(hash(fs.readFileSync(source)),ledger.source);
  assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
  assert.equal(revision(),ledger.commit);
  ledger.status = 'passed';
  save();
} finally {
  if (guard) guard.close();
  if (browser) await browser.close();
}
