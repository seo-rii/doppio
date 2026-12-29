// A numeric, random IPv4 loopback endpoint with an exact path. Use the
// package's test server only here. Both VM hosts use their built-in client.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import ws from 'ws';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

assert.equal(typeof WebSocket,'function','Run with a Node version providing the built-in WebSocket client');
const root = process.cwd(), runner = path.resolve('build/release-cli/console/runner.js');
const mainClass = 'classes.modern_test.WebSocketProbe';
const source = path.resolve('ci/library_probes/WebSocketProbe.java');
const hash = data => createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision = () => execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const folder = fs.mkdtempSync(path.resolve('build/websocket-loopback-'));
const ledger = {commit:revision(),runtime:runtimeSnapshot(root,runner),source:hash(fs.readFileSync(source)),rows:[]};
const save = () => fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(folder);
const expected = [
  'validation=demand,code,reason,control-size',
  'echo=subprotocol,unicode,binary,slices,demand=1+1',
  'closed=1000/done,both,late-send-denied',
  'listener-error=throw,once',
  'listener-stage=next-message',
  'abort=both,late-send-denied',
  'default=automatic-demand,peer-close',
  ''
].join('\n');

const peers = new Set(), attempts = [], messages = [], handshakes = [], closes = [];
const server = http.createServer((request,response)=>{
  attempts.push('non-upgrade');
  response.writeHead(404).end();
});
const echo = new ws.Server({noServer:true,perMessageDeflate:false});
server.on('upgrade',(request,socket,head)=>{
  attempts.push(request.url);
  if (request.url !== '/echo' || socket.remoteAddress !== '127.0.0.1' ||
      request.headers.cookie || request.headers.authorization) {
    socket.destroy();
    return;
  }
  echo.handleUpgrade(request,socket,head,peer=>{
    handshakes.push(peer.protocol || '');
    peers.add(peer);
    peer.on('message',(data,flags)=>{
      if (data.length > 4096) return peer.terminate();
      const binary = !!flags.binary;
      messages.push(binary ? 'bytes:'+Buffer.from(data).toString('hex') : String(data));
      peer.send(data,{binary});
      if (!binary && String(data) === 'default') {
        peer.send('follow');
        peer.close(3001,'remote');
      }
    });
    peer.on('error',error=>{
      if (error.code !== 'ECONNRESET') messages.push('error:'+error.message);
    });
    peer.on('close',(code,reason)=>{
      peers.delete(peer);
      closes.push([code,String(reason)]);
    });
  });
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
const uri = 'ws://127.0.0.1:'+server.address().port+'/echo';
let browser;
try {
  browser = await createBrowserSession({repoRoot:root});
  for (const release of [21,25]) {
    const classesPath = path.join(folder,String(release));
    fs.mkdirSync(classesPath);
    const home = marker.toolchains.find(t=>t.feature===release).home;
    execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-proc:none','-g','-encoding','UTF-8',
      '-d',classesPath,source],{cwd:folder,timeout:60000});
    const tree = treeDigest(classesPath);
    for (const host of ['native','node','chromium','node-disabled','chromium-disabled']) {
      const web = host.startsWith('chromium'), disabled = host.endsWith('-disabled');
      const args = [uri,disabled ? 'denied' : host];
      attempts.length = messages.length = handshakes.length = closes.length = 0;
      const grants = disabled ? [] : ['-Ddoppio.websocket.uri='+uri];
      const result = web
        ? await browser.execute({classesPath,mainClass,arguments:args,javaRelease:release,
          webSocketURI:disabled ? undefined : uri,timeoutMs:120000})
        : await runCommand(host === 'native' ? path.join(home,'bin/java') : process.execPath,[
          ...(host === 'native' ? ['-Xverify:all','-XX:-UsePerfData'] :
            ['--no-deprecation',runner,'-Ddoppio.java.release='+release,...grants]),
          '-cp',classesPath,mainClass,...args],{cwd:folder,timeoutMs:120000});
      for (let i=0; i<200 && peers.size; i++) await delay(25);
      ledger.rows.push({release,host,tree,result,attempts:[...attempts],messages:[...messages],
        handshakes:[...handshakes],closes:[...closes],live:peers.size});
      save();
      console.log(release,host,result.status,'connections',attempts.length,'messages',messages.length,
        'live',peers.size,result.stderr.slice(0,400));
      assert.equal(result.status,'passed');
      assert.equal(result.exitCode,0);
      assert.equal(result.stderr,'');
      if (web) assert.deepEqual(result.browserErrors,[]);
      assert.equal(result.stdout,disabled ? 'websocket=denied\n' : expected);
      assert.equal(treeDigest(classesPath),tree);
      assert.equal(peers.size,0);
      assert.deepEqual(attempts,disabled ? [] : Array(5).fill('/echo'));
      assert.deepEqual(handshakes,disabled ? [] : [...Array(4).fill('doppio.v1'),'']);
      assert.deepEqual(messages,disabled ? [] : ['local-한글-🚀','bytes:0001ff807f2a','throw','stage','next','default']);
      assert.equal(closes.length,attempts.length);
      if (!disabled) assert.deepEqual(closes[0],[1000,'done']);
    }
  }
  assert.equal(ledger.rows.length,10);
  assert.equal(hash(fs.readFileSync(source)),ledger.source);
  assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
  assert.equal(revision(),ledger.commit);
  ledger.status = 'passed';
  save();
} finally {
  if (browser) await browser.close();
  for (const peer of peers) peer.terminate();
  echo.close();
  server.closeAllConnections();
  server.close();
}
