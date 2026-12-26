import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {checkCompilation, checkExecution, checkLedger, createLedger, driverInventory,
  parseOutcomes, validateMode} from './java_reference_lifecycle_test.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = path.join(root,'classes/modern_fixture/ReferenceLifecycle.java');
const runner = path.join(root,'build/release-cli/console/runner.js');
const main = 'classes.modern_test.ReferenceLifecycle';
const reports = {
  explicit:'CLEANER|explicit|recursive=once|failure=identical|retries=0',
  concurrent:'CLEANER|concurrent|callers=4|actions=1|owner=caller',
  queue:'REFERENCE|queue|clear=detached|weak=once|phantom=once',
  enqueue:'REFERENCE|enqueue|identity=true|weak=cleared|phantom=cleared|unregistered=cleared',
  cancellation:'REFERENCE|cancellation|interrupted=true|flag=cleared|queue=reused',
  factory:'CLEANER|factory|created=1|daemon=true|started=true'
};
const output = group => reports[group] + '\n';
const releases = [21,25];
const hosts = ['native','node','chromium'];
const inventory = releases.flatMap(release => Object.keys(reports).flatMap(group =>
  hosts.map(host => ({release,group,host}))));
const successful = (command,cwd,timeoutMs,stdout) => ({
  command,cwd,timeoutMs,stdout,stderr:'',status:'passed',exitCode:0,error:null,signal:null,
  timedOut:false,outputLimitExceeded:false
});
function rejectEach(original, changes, check) {
  check(original);
  for (const change of changes) {
    const copy = structuredClone(original);
    change(copy);
    assert.notDeepEqual(copy,original);
    assert.throws(() => check(copy));
  }
}

test('the selected D4 gate requires all releases, groups and hosts', () => {
  validateMode(['--browser']);
  for (const args of [[],['--diagnostic'],['--browser','--diagnostic'],['--browser','--host','node'],
    ['--browser','--group','enqueue'],['--browser','--release','25'],['--browser','--skip-native']]) {
    assert.throws(() => validateMode(args));
  }
  const ledger = createLedger();
  assert.equal(ledger.phaseId,'D4');
  assert.equal(ledger.officialGate,true);
  assert.equal(ledger.packageId,'LIB-004');
  assert.equal(ledger.executions.length,36);
  assert.deepEqual(ledger.executions,inventory.map(e => ({...e,status:'not-run'})));
  assert.deepEqual(ledger.broaderClaims,{
    automaticGC:false,automaticReferenceProcessing:false,automaticCleanerExecution:false,
    fullReachabilitySemantics:false,ioResourceLifetime:false,completeJavaSe:false
  });
  rejectEach(ledger,[
    l => l.officialGate=false, l => l.phaseId='D1', l => l.fixtureSha256='0'.repeat(64),
    l => l.status='passed', l => l.executions.pop(), l => l.executions.push(l.executions[0]),
    l => l.executions.reverse(), l => l.executions[1].host='native', l => l.executions[1].status='passed',
    ...Object.keys(ledger.broaderClaims).map(key => l => l.broaderClaims[key]=true),
    ...inventory.map((_,i) => l => l.executions.splice(i,1))
  ], l => checkLedger(l,true));
  assert.throws(() => checkLedger({...ledger,status:'passed',summary:{cells:36,passed:36,outcomes:36}}));
});

test('each outcome binds its effects, exact terminator and group', () => {
  for (const group of Object.keys(reports)) {
    const text = output(group);
    const expected = [{id:group,observed:reports[group]}];
    assert.deepEqual(parseOutcomes(group,text),expected);
    assert.deepEqual(parseOutcomes(group,text.replaceAll('\n','\r\n')),expected);
    for (const bad of [text.trimEnd(),text + text,text + '\n',text + 'extra',text+'AUTOMATIC_GC_OK\n',
      text.slice(text.indexOf('\n')+1),text.replace(group,'unknown'),text.replace('|','\0'),
      ...reports[group].split('|').slice(1).map(part => text.replace(part,part+'!')),
      ...Object.keys(reports).filter(other => other!==group).map(output)]) {
      assert.throws(() => parseOutcomes(group,bad));
    }
  }
  assert.throws(() => parseOutcomes('unknown',output('queue')));
});

test('every host cell binds its command, class path, timeout and actual result', () => {
  for (const {release,host,group} of inventory) {
    const home=path.resolve('jdk'+release), cwd=path.resolve('driver',String(release));
    const compilation={release,home,output:path.join(cwd,'classes')};
    const browser=host==='chromium';
    const prefix=browser ? ['chromium','Doppio.VM.CLI'] : host==='native' ?
      [path.join(home,'bin/java'),'-XX:-UsePerfData','-Xverify:all'] : [process.execPath,'--no-deprecation',runner];
    const result=successful([...prefix,'-cp',browser?'/classes':compilation.output,main,group],
      browser?'/work':cwd,host==='native'?30000:60000,output(group));
    if (browser) result.browserErrors=[];
    const cell={release,host,group,result};
    rejectEach(cell,[
      c => c.host=browser?'node':'chromium', c => c.release=release===21?25:21,
      c => c.result.command[0]='echo', c => c.result.command.splice(-3,1,'other-classes'),
      c => c.result.command.pop(), c => c.result.command.push('--skip'), c => c.result.cwd='.',
      c => c.result.timeoutMs++, c => c.result.error='failed', c => c.result.signal='SIGTERM',
      c => c.result.exitCode=1, c => c.result.timedOut=true, c => c.result.outputLimitExceeded=true,
      c => c.result.status='failed', c => c.result.stderr='unexpected', c => c.result.stdout='',
      ...(browser?[c => c.result.browserErrors.push('pageerror')]:[])
    ], c => checkExecution(c,compilation));
  }
});

test('both locked compiler trees require the original bytes and exact javac options', () => {
  const trees = {
    21:'f899b0856a7074b50138b2f45df19c34917f66749d03b3e2d21983f2117e40b3',
    25:'12700d41115a062e45880c0f925ebf167ba0284db02658942eb9dfd00eca0c54'
  };
  for (const release of releases) {
    const home=path.resolve('jdk'+release),cwd=path.resolve('driver',String(release));
    const empty=path.resolve('empty'),out=path.join(cwd,'classes');
    const command=[path.join(home,'bin/javac'),'--release',String(release),'-encoding','UTF-8',
      '-proc:none','-g','-sourcepath',empty,'-classpath',empty,'-d',out,source];
    const {files,treeSha256}=driverInventory(release);
    assert.equal(files.length,1);
    assert.equal(files[0].major,release+44);
    assert.equal(files[0].minor,0);
    assert.equal(treeSha256,trees[release]);
    const tree=[['classes','directory'],['classes/modern_test','directory'],[files[0].path,'file',false,files[0].sha256]];
    assert.equal(crypto.createHash('sha256').update(JSON.stringify(tree)).digest('hex'),treeSha256);
    const record={release,home,empty,output:out,treeSha256,result:successful(command,cwd,60000,''),files};
    rejectEach(record,[
      r => r.result.command.splice(1,2,'--enable-preview'), r => r.result.command.pop(),
      r => r.result.command[2]='17', r => r.result.command.push('-Xlint'), r => r.result.stderr='warning',
      r => r.files.pop(),r => r.files.push(r.files[0]),r => r.files[0].major=53,
      r => r.files[0].minor=65535,r => r.files[0].size=0,r => r.treeSha256='a'.repeat(64),
      ...files.map((_,i) => r => r.files[i].sha256='0'.repeat(64))
    ],checkCompilation);
  }
});

test('the original explicit controls never request collection or rely on a GC deadline', () => {
  const bytes=fs.readFileSync(source);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),createLedger().fixtureSha256);
  const text=bytes.toString('utf8');
  for (const fragment of ['cleaner.register(owner', 'ticket[0].clean()', 'actual == failure',
    'Thread[] workers = new Thread[4]', 'owned && calls.get() == 1', 'weak.clear()', 'weak.enqueue()',
    'queue.remove() == weak', 'phantom.refersTo(owner)', 'unregistered.refersTo(null)',
    'waiter.interrupt()', '!Thread.currentThread().isInterrupted()', 'queue.remove() == next',
    'created[0].isDaemon() && created[0].isAlive()', 'Reference.reachabilityFence(owner)']) {
    assert.ok(text.includes(fragment),fragment);
  }
  assert.doesNotMatch(text,/\.(gc|runFinalization|nanoTime|currentTimeMillis|sleep)\(/);
});
