import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {checkExecution, checkLedger, createLedger, parseOutcomes, validateMode} from './java_execution_memory_test.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const main = 'classes.modern_test.JavaExecutionMemory';
const memory = (winner=1) => [
  'CASE|start-join|result=42',
  'CASE|volatile|rounds=16|sum=2312',
  'CASE|release-acquire|rounds=16|sum=2312',
  'CASE|atomic-tickets|winner=' + winner + '|successes=1|tickets=48',
  'CASE|mutual-exclusion|workers=7|updates=48',
  'CASE|long-cas|reject-high=true|reject-low=true|restored=123456789abcde1',
  'CASE|reference-cas|distinct=true|stale=rejected|null=restored',
  'EXECUTION_MEMORY_OK|memory|7',''
].join('\n');
const control = [
  'CASE|wait-notify|depth=2|result=42',
  'CASE|wait-interrupt|result=42|finally=1',
  'CASE|task-cancel|result=cancelled|finally=1',
  'CASE|task-completion|result=42|cause=identical',
  'CASE|pre-interrupted-sleep|cleared=true|finally=1',
  'EXECUTION_MEMORY_OK|control|5',''
].join('\n');
const progress='CASE|call-free-progress|rounds=4|sum=30\nEXECUTION_MEMORY_OK|progress|1\n';

test('the mandatory mode cannot silently select fewer hosts, groups or releases', () => {
  validateMode(['--browser']);
  for (const args of [[], ['--node-only'], ['--native-only'], ['--browser','--release','25'],
    ['--browser','--skip-native'], ['--browser','--group','memory'], ['--browser','--diagnostic']]) {
    assert.throws(()=>validateMode(args));
  }
});

test('both releases register all three hosts and the interpreter progress profile before compilation', () => {
  const ledger = createLedger();
  checkLedger(ledger,true);
  assert.equal(ledger.executions.length,20);
  assert.equal(new Set(ledger.executions.map(c=>[c.release,c.group,c.host].join('/'))).size,20);
  const groups={memory:memory(),control,progress};
  assert.equal(ledger.executions.reduce((n,c)=>n+parseOutcomes(c.group,groups[c.group]).length,0),80);
  for (const release of [21,25]) {
    const cells=ledger.executions.filter(c=>c.release===release);
    for (const group of ['memory','control','progress']) {
      assert.deepEqual(cells.filter(c=>c.group===group).map(c=>c.host),
        group==='progress'?['native','node','chromium','node-int']:['native','node','chromium']);
    }
  }
  for (const change of [l=>l.executions.pop(),l=>l.executions.push({...l.executions[0]}),
    l=>l.executions.reverse(),l=>l.executions[0].status='passed',l=>l.executions[0].release=17,
    l=>l.broaderClaims.fullMemoryModelConformance=true,l=>l.broaderClaims.virtualThreads=true]) {
    const copy = structuredClone(ledger);
    change(copy);
    assert.throws(()=>checkLedger(copy,true));
  }
});

test('every allowed worker may win a CAS, without matching the native schedule', () => {
  for (const id of [1,2,3]) {
    const events = parseOutcomes('memory',memory(id).replaceAll('\n','\r\n'));
    assert.equal(events.length,7);
    assert.match(events[3].observed,new RegExp('winner='+id+'\\|'));
  }
  for (const id of [-1,0,4,'01','1|winner=2']) assert.throws(()=>parseOutcomes('memory',memory(id)));
});

test('missing effects, stale reads, duplicate winners and spurious output cannot pass', () => {
  for (const [group,text] of [['memory',memory()],['control',control],['progress',progress]]) {
    const lines = text.trimEnd().split('\n');
    parseOutcomes(group,text);
    for (let i=0;i<lines.length;i++) {
      const changed=lines.slice();
      changed.splice(i,1);
      assert.throws(()=>parseOutcomes(group,changed.join('\n')+'\n'));
      changed.splice(i,0,lines[i],lines[i]);
      assert.throws(()=>parseOutcomes(group,changed.join('\n')+'\n'));
    }
    for (const extra of ['\n','\u0000','unexpected\n']) assert.throws(()=>parseOutcomes(group,text+extra));
  }
  for (const [a,b] of [['result=42','result=0'],['sum=2312','sum=2295'],['successes=1','successes=2'],
    ['tickets=48','tickets=47'],['workers=7','workers=3'],['updates=48','updates=47'],
    ['reject-high=true','reject-high=false'],['reject-low=true','reject-low=false'],
    ['123456789abcde1','123456789abcde0'],['distinct=true','distinct=false'],['stale=rejected','stale=accepted']]) {
    assert.throws(()=>parseOutcomes('memory',memory().replace(a,b)));
  }
  for (const [a,b] of [['depth=2','depth=1'],['finally=1','finally=0'],['cancelled','returned'],['identical','lost'],
    ['cleared=true','cleared=false']]) {
    assert.throws(()=>parseOutcomes('control',control.replace(a,b)));
  }
});

test('failure, changed commands, a stalled host and browser errors override successful markers', () => {
  const compilation = {release:21,home:path.join(root,'sdk'),output:path.join(root,'temp','classes')};
  const cell = {host:'chromium',group:'control',release:21,result:{
    command:['chromium','Doppio.VM.CLI','-cp','/classes',main,'control'],
    cwd:'/work',status:'passed',timeoutMs:60000,exitCode:0,error:null,signal:null,timedOut:false,
    outputLimitExceeded:false,stdout:control,stderr:'',browserErrors:[]
  }};
  assert.equal(checkExecution(cell,compilation).length,5);
  for (const changes of [{status:'failed'},{timedOut:true},{exitCode:1},{outputLimitExceeded:true},
    {signal:'SIGKILL'},{browserErrors:['request failure']},{error:'stream'},{stderr:'warning'},
    {timeoutMs:60001},{cwd:'/different'},{command:cell.result.command.slice(0,-1)}]) {
    assert.throws(()=>checkExecution({...cell,result:{...cell.result,...changes}},compilation));
  }
});

test('the interpreter cell requires -Xint before -cp and all call-free effects', () => {
  const output=path.join(root,'temp','classes');
  const compilation={release:25,output};
  const command=[process.execPath,'--no-deprecation',path.join(root,'build/release-cli/console/runner.js'),
    '-Xint','-cp',output,main,'progress'];
  const result={command,cwd:path.dirname(output),status:'passed',timeoutMs:60000,exitCode:0,error:null,
    signal:null,timedOut:false,outputLimitExceeded:false,stdout:progress,stderr:''};
  const cell={release:25,host:'node-int',group:'progress',result};
  assert.equal(checkExecution(cell,compilation).length,1);
  assert.throws(()=>checkExecution({...cell,host:'node'},compilation));
  for (const changed of [{command:command.filter(v=>v!=='-Xint')},{stdout:progress.replace('sum=30','sum=0')},
    {stdout:progress.replace('rounds=4','rounds=3')},{timedOut:true}]) {
    assert.throws(()=>checkExecution({...cell,result:{...result,...changed}},compilation));
  }
});

test('the reviewed source contains real concurrency effects and no timing assertions', () => {
  const bytes=fs.readFileSync(path.join(root,'classes/modern_fixture/JavaExecutionMemory.java'));
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),createLedger().fixtureSha256);
  const text=bytes.toString('utf8');
  assert.doesNotMatch(text,/Thread\.sleep\((?!0L\))|System\.(?:nanoTime|currentTimeMillis)\(|\.join\(\d|\.wait\(\d/);
  for (const method of ['produce','consume']) {
    const body=text.split('private void '+method+'() {')[1].split('\n    }')[0];
    assert.doesNotMatch(body,/\b(?!for\b|while\b)\w+\s*\(/);
    assert.match(body,/while \((?:signal|acknowledgement) != i\) \{ \}/);
  }
  for (const fragment of ['synchronized (lock)','lock.wait()','lock.notify()','lock.notifyAll()',
    'worker.interrupt()','cancelled.cancel(true)','ok.get() == value','expected.getCause() == cause',
    'CHANNEL.getAcquire(this)','CHANNEL.setRelease(this, i)','winner.compareAndSet(0, worker + 1)',
    'COUNTER.getAndAdd(this, 1)','volatile int signal','volatile int acknowledgement','join();',
    'AtomicLong slot','words(0x01234566, 0x89abcde1)','words(0x01234567, 0x89abcde0)',
    'AtomicReference<String> ref','first != other && first.equals(other)','Thread.sleep(0L)']) {
    assert.ok(text.includes(fragment),fragment);
  }
});
