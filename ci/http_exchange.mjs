import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

const root=process.cwd(), runner=path.resolve('build/release-cli/console/runner.js');
const source=path.resolve('ci/library_probes/HttpExchangeProbe.java');
const demandSource=path.resolve('ci/library_probes/HttpDemandProbe.java');
const uploadSource=path.resolve('ci/library_probes/HttpUploadProbe.java');
const expected='HTTP|GET=200|header=request|POST=201|binary=5|timeout=true|cancel=true\n';
const hash=b=>createHash('sha256').update(b).digest('hex');
const marker=JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock=fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision=()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const ledger={commit:revision(),runtime:runtimeSnapshot(root,runner),source:hash(fs.readFileSync(source)),demandSource:hash(fs.readFileSync(demandSource)),uploadSource:hash(fs.readFileSync(uploadSource)),rows:[],controls:[],uploads:[]};
const folder=fs.mkdtempSync(path.join(root,'build/http-probe-'));
const save=()=>fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(folder);
execFileSync(process.execPath,['--test','ci/http_lifecycle_test.cjs'],{cwd:root,stdio:'inherit',timeout:30000});
const seen=[];
let stream, upload;

// A second GET observes only bytes already received by the loopback server.
// Cancelled writes and the interrupted virtual thread must also close their
// sockets before the corresponding status GET can return.
function uploadFixture(host) {
  const buffered = host === 'chromium';
  const events = [];
  const signals = new Map();
  function signal(key) {
    if (!signals.has(key)) {
      let notify;
      const wait = new Promise(resolve => {notify=resolve;});
      signals.set(key,{notify,wait});
    }
    return signals.get(key);
  }
  function handle(req,res) {
    const url = req.url;
    if (req.method==='POST' && ['/upload','/cancel-true','/cancel-false','/idle'].includes(url)) {
      let text = '';
      req.on('data',chunk=>{
        text+=chunk.toString();
        if (text.length>16) req.destroy();
        signal(url).notify(text);
      });
      req.once('end',()=>{
        events.push(url+' end '+text);
        res.end(text);
      });
      res.once('close',()=>{
        if (!res.writableEnded) {
          events.push(url+' closed '+text);
          signal(url+' closed').notify('closed');
        }
      });
      return;
    }
    if (req.method!=='GET') return res.writeHead(404).end();
    if (url==='/held') {
      signal('/held').notify('held');
      res.once('close',()=>{
        events.push('/held closed');
        signal('/released').notify('closed');
      });
    } else if (url==='/tick' || url==='/released') {
      signal(url==='/tick'?'/held':url).wait.then(value=>res.end(value));
    } else if (url==='/prefix' || /^\/(?:progress|closed)-(?:true|false)$/.test(url)) {
      const key = url==='/prefix'?'/upload':'/cancel-'+url.split('-')[1];
      const state = url.startsWith('/closed-') ? key+' closed' : key;
      const wait = buffered ? Promise.resolve(signals.has(key)?'unexpected':'pending') : signal(state).wait;
      wait.then(value=>{events.push(url+' '+value);res.end(value);});
    } else res.writeHead(404).end();
  }
  return {events,handle};
}

const denied=[];
const other=http.createServer((req,res)=>{
  denied.push(req.url);
  res.setHeader('Access-Control-Allow-Origin','*');
  res.end('unexpected');
});
const server=http.createServer((req,res)=>{
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Headers','x-example,content-type');
  res.setHeader('Access-Control-Expose-Headers','X-Reply');
  res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
  if (req.method==='OPTIONS') {res.writeHead(204).end();return;}
  seen.push(req.method+' '+req.url);
  if (upload) return upload.handle(req,res);
  if (req.method==='GET' && req.url==='/value') {
    res.setHeader('X-Reply',req.headers['x-example']||'absent');
    res.end('Hi \u2603');
  } else if (req.method==='POST' && req.url==='/echo') {
    res.writeHead(201);
    req.pipe(res);
  } else if (req.url==='/stream' && !stream) {
    res.setHeader('Content-Type','application/octet-stream');
    res.write('a');
    stream=res;
    res.once('close',()=>{if (stream===res) stream=undefined;});
  } else if (req.url==='/continue' && stream) {
    stream.end('b');
    stream=undefined;
    res.end("ack");
  } else if (req.url==='/slow') {
    const timer=setTimeout(()=>res.end('late'),4000);
    res.once('close',()=>clearTimeout(timer));
  } else res.writeHead(404).end();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
await new Promise(resolve=>other.listen(0,'127.0.0.1',resolve));
const blocked='http://127.0.0.1:'+other.address().port;
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'doppio-http-'));
let browser;
try {
  browser=await createBrowserSession({repoRoot:root});
  const mainClass='classes.modern_test.HttpExchangeProbe';
  for(const release of [21,25]){
    const home=marker.toolchains.find(t=>t.feature===release).home;
    const out=path.join(tmp,String(release));fs.mkdirSync(out);
    execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-proc:none','-g','-d',out,source,demandSource,uploadSource],{cwd:tmp});
    const readDriver=()=>hash(fs.readFileSync(path.join(out,'classes/modern_test/HttpExchangeProbe.class')));
    const driver=readDriver();
    for(const host of ['native','node','chromium']){
      seen.length=0;
      const result=host==='chromium'?await browser.execute({classesPath:out,mainClass,httpOrigin:origin,arguments:[origin],timeoutMs:60000}):
        await runCommand(host==='native'?path.join(home,'bin/java'):process.execPath,[
          ...(host==='native'?['-Xverify:all','-XX:-UsePerfData']:['--no-deprecation',runner,'-Ddoppio.http.origin='+origin]),
          '-cp',out,mainClass,origin],{cwd:tmp,timeoutMs:60000});
      ledger.rows.push({release,host,driver,result,requests:[...seen]});
      save();
      console.log(release,host,result.exitCode,result.stdout.trim(),result.stderr.slice(0,390),result.browserErrors);
      assert.equal(readDriver(),driver);
    }

    const controlClass='classes.modern_test.HttpDemandProbe';
    const readControl=()=>hash(fs.readFileSync(path.join(out,'classes/modern_test/HttpDemandProbe.class')));
    const controlDriver=readControl();
    const readDeferred=()=>hash(fs.readFileSync(path.join(out,'classes/modern_test/HttpDemandProbe$DeferredRequest.class')));
    const deferredDriver=readDeferred();
    for(const scenario of ['demand','disabled','different','cancel']){
      // The startup grant and pre-Fetch scheduling point are specific to
      // Doppio. Demand and response ordering have a native JDK oracle.
      const hosts=scenario==='demand'?['native','node','chromium']:['node','chromium'];
      const args=scenario==='demand'?[origin]:[scenario,scenario==='cancel'?origin:blocked];
      const httpOrigin=scenario==='disabled'?undefined:origin;
      for(const host of hosts){
        seen.length=0;
        const result=host==='chromium'?await browser.execute({
          classesPath:out,mainClass:controlClass,httpOrigin,arguments:args,timeoutMs:90000
        }):await runCommand(host==='native'?path.join(home,'bin/java'):process.execPath,[
          ...(host==='native'?['-Xverify:all','-XX:-UsePerfData']:
            ['--no-deprecation',runner,...(httpOrigin?['-Ddoppio.http.origin='+origin]:[])]),
          '-cp',out,controlClass,...args],{cwd:tmp,timeoutMs:90000});
        ledger.controls.push({release,scenario,host,driver:controlDriver,deferredDriver,result,requests:[...seen],denied:[...denied]});
        save();
        console.log(release,scenario,host,result.exitCode,result.stdout.trim(),result.stderr.slice(0,390),result.browserErrors);
        assert.equal(readControl(),controlDriver);
        assert.equal(readDeferred(),deferredDriver);
        assert.equal(result.exitCode,0);
        assert.equal(result.stdout,scenario==='demand'?'demand 1+1\n':scenario==='cancel'?'cancel before fetch\n':'grant denied\n');
        assert.equal(result.stderr,'');
        assert.ok(!result.error && !result.timedOut && !result.outputLimitExceeded);
        assert.deepEqual(result.browserErrors||[],[]);
        assert.deepEqual(result.httpAborts||[],[]);
        assert.deepEqual(seen,scenario==='demand'?['GET /stream','GET /continue']:[]);
        assert.deepEqual(denied,[]);
      }
    }

    const uploadClass='classes.modern_test.HttpUploadProbe';
    const readUpload=()=>hash(fs.readFileSync(path.join(out,'classes/modern_test/HttpUploadProbe.class')));
    const uploadDriver=readUpload();
    for (const host of ['native','node','chromium']) {
      seen.length=0;
      upload=uploadFixture(host);
      const args=[origin,host];
      const result=host==='chromium'?await browser.execute({
        classesPath:out,mainClass:uploadClass,httpOrigin:origin,arguments:args,timeoutMs:90000
      }):await runCommand(host==='native'?path.join(home,'bin/java'):process.execPath,[
        ...(host==='native'?['-Xverify:all','-XX:-UsePerfData']:['--no-deprecation',runner,'-Ddoppio.http.origin='+origin]),
        '-cp',out,uploadClass,...args],{cwd:tmp,timeoutMs:90000});
      const events=[...upload.events];
      upload=undefined;
      ledger.uploads.push({release,host,driver:uploadDriver,result,requests:[...seen],events});
      save();
      console.log(release,'upload',host,result.exitCode,result.stdout.trim(),result.stderr.slice(0,500),result.browserErrors,events);
      assert.equal(readUpload(),uploadDriver);
      assert.equal(result.exitCode,0);
      const buffered=host==='chromium';
      assert.equal(result.stdout,'upload '+(buffered?'buffered':'streamed')+' | demand | virtual interrupt | released'+
        (host==='native'?'':' | cancel | timeout | limit')+'\n');
      assert.equal(result.stderr,'');
      assert.ok(!result.error && !result.timedOut && !result.outputLimitExceeded);
      assert.deepEqual(result.browserErrors||[],[]);
      for (const cancelled of result.httpAborts||[]) {
        assert.deepEqual(cancelled,{url:origin+'/held',reason:'net::ERR_ABORTED'});
      }
      const expectedRequests=['GET /prefix','POST /upload','GET /held','GET /tick','GET /released'];
      const expectedEvents=['/prefix '+(buffered?'pending':'a'),'/upload end abc','/held closed'];
      if (host!=='native') {
        for (const flag of ['false','true']) {
          expectedRequests.push('GET /progress-'+flag,'GET /closed-'+flag);
          expectedEvents.push('/progress-'+flag+(buffered?' pending':' a'));
          if (!buffered) {
            expectedRequests.push('POST /cancel-'+flag);
            expectedEvents.push('/cancel-'+flag+' closed a');
          }
          expectedEvents.push('/closed-'+flag+(buffered?' pending':' closed'));
        }
      }
      assert.deepEqual(events,expectedEvents);
      assert.deepEqual([...seen].sort(),expectedRequests.sort());
      assert.deepEqual(denied,[]);
    }
  }
  assert.equal(ledger.uploads.length,6);
  assert.equal(ledger.uploadSource,hash(fs.readFileSync(uploadSource)));
  assert.equal(ledger.controls.length,18);
  assert.deepEqual(denied,[]);
  assert.equal(ledger.source,hash(fs.readFileSync(source)));
  assert.equal(ledger.demandSource,hash(fs.readFileSync(demandSource)));
  ledger.browserIntegrity=browser.verifyIntegrity();
  assert.equal(revision(),ledger.commit);
  assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
  save();
  for(const {result,requests} of ledger.rows) {
    assert.equal(result.exitCode,0);
    assert.equal(result.stdout,expected);
    assert.equal(result.stderr,'');
    assert.ok(!result.error && !result.timedOut && !result.outputLimitExceeded);
    assert.deepEqual(result.browserErrors||[],[]);
    for (const cancelled of result.httpAborts||[]) {
      assert.deepEqual(cancelled, {url:origin+'/slow',reason:'net::ERR_ABORTED'});
    }
    assert.deepEqual(requests.slice(0,2),['GET /value','POST /echo']);
    assert.ok(requests.length===3 || requests.length===4);
    assert.ok(requests.slice(2).every(request=>request==='GET /slow'));
  }
  assert.equal(ledger.rows.length,6);
} finally {
  if (browser) await browser.close();
  other.closeAllConnections();
  other.close();
  server.closeAllConnections();
  server.close();
  fs.rmSync(tmp,{recursive:true,force:true});
}
