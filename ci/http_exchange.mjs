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
const expected='HTTP|GET=200|header=request|POST=201|binary=5|timeout=true|cancel=true\n';
const hash=b=>createHash('sha256').update(b).digest('hex');
const marker=JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock=fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision=()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const ledger={commit:revision(),runtime:runtimeSnapshot(root,runner),source:hash(fs.readFileSync(source)),demandSource:hash(fs.readFileSync(demandSource)),rows:[],controls:[]};
const folder=fs.mkdtempSync(path.join(root,'build/http-probe-'));
const save=()=>fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(folder);
execFileSync(process.execPath,['--test','ci/http_lifecycle_test.cjs'],{cwd:root,stdio:'inherit',timeout:30000});
const seen=[];
let stream;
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
    execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-proc:none','-g','-d',out,source,demandSource],{cwd:tmp});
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
  }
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
