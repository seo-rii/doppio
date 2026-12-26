import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {checkCompilation, checkExecution, checkLedger, createLedger, driverInventory,
  parseOutcomes, validateMode} from './java_thread_lifecycle_test.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = path.join(root,'classes/modern_fixture/ThreadLifecycle.java');
const runner = path.join(root,'build/release-cli/console/runner.js');
const main = 'classes.modern_test.ThreadLifecycle';
const reports = {
  platform:'BUILDER|platform|starts=4|factory=7,8',
  virtual:'BUILDER|virtual|starts=4|factory=7,8',
  park:'PARK|resumed=1|interrupted=1|peer=1',
  monitor:'MONITOR|depth=2|sleep=interrupted',
  executor:'EXECUTOR|tasks=2|distinct=true'
};
const output = group => reports[group] + '\nTHREAD_LIFECYCLE_OK|' + group + '\n';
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

test('the selected D2 gate requires all releases, groups and hosts', () => {
  validateMode(['--browser']);
  for (const args of [[],['--diagnostic'],['--browser','--diagnostic'],['--browser','--host','node'],
    ['--browser','--group','park'],['--browser','--release','25'],['--browser','--skip-native']]) {
    assert.throws(() => validateMode(args));
  }
  const ledger = createLedger();
  assert.equal(ledger.phaseId,'D2');
  assert.equal(ledger.officialGate,true);
  assert.equal(ledger.executions.length,30);
  assert.deepEqual(ledger.executions,inventory.map(e => ({...e,status:'not-run'})));
  assert.deepEqual(Object.values(ledger.broaderClaims),Array(6).fill(false));
  rejectEach(ledger,[
    l => l.officialGate=false, l => l.phaseId='D1', l => l.fixtureSha256='0'.repeat(64),
    l => l.status='passed', l => l.executions.pop(), l => l.executions.push(l.executions[0]),
    l => l.executions.reverse(), l => l.executions[1].host='native', l => l.executions[1].status='passed',
    ...Object.keys(ledger.broaderClaims).map(key => l => l.broaderClaims[key]=true),
    ...inventory.map((_,i) => l => l.executions.splice(i,1))
  ], l => checkLedger(l,true));
  assert.throws(() => checkLedger({...ledger,status:'passed',summary:{cells:30,passed:30,outcomes:30}}));
});

test('each outcome binds its effects, exact terminator and group', () => {
  for (const group of Object.keys(reports)) {
    const text = output(group);
    const expected = [{id:group,observed:reports[group]}];
    assert.deepEqual(parseOutcomes(group,text),expected);
    assert.deepEqual(parseOutcomes(group,text.replaceAll('\n','\r\n')),expected);
    for (const bad of [text.trimEnd(),text + text,text + '\n',text + 'extra',reports[group]+'\n',
      text.slice(text.indexOf('\n')+1),text.replace('OK','FAILED'),text.replace('|','\0'),
      ...reports[group].split('|').slice(1).map(part => text.replace(part,part+'!')),
      ...Object.keys(reports).filter(other => other!==group).map(output)]) {
      assert.throws(() => parseOutcomes(group,bad));
    }
  }
  assert.throws(() => parseOutcomes('unknown',output('virtual')));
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

test('both compiler trees require seven original class files and exact javac options', () => {
  const trees = {
    21:'ec2b349617d300bf8c796f79f6273ccbac72df9a44129fd8940957a211c1f257',
    25:'dc0aa490890bcdbd28194c7149cebc187f66cd28b39bfb5189fbb4da6ddbf63b'
  };
  for (const release of releases) {
    const home=path.resolve('jdk'+release),cwd=path.resolve('driver',String(release));
    const empty=path.resolve('empty'),out=path.join(cwd,'classes');
    const command=[path.join(home,'bin/javac'),'--release',String(release),'-encoding','UTF-8',
      '-proc:none','-g','-sourcepath',empty,'-classpath',empty,'-d',out,source];
    const {files,treeSha256}=driverInventory(release);
    assert.equal(files.length,7);
    assert.equal(treeSha256,trees[release]);
    const record={release,home,empty,output:out,treeSha256,result:successful(command,cwd,60000,''),
      files:files.map((f,i)=>({...f,major:release+44,minor:0,size:[4533,2729,1558,1027,2503,951,6107][i]}))};
    rejectEach(record,[
      r => r.result.command.splice(1,2,'--enable-preview'), r => r.result.command.pop(),
      r => r.result.command[2]='17', r => r.result.command.push('-Xlint'), r => r.result.stderr='warning',
      r => r.files.pop(),r => r.files.push(r.files[0]),r => r.files[0].major=53,
      r => r.files[0].minor=65535,r => r.files[0].size=0,r => r.treeSha256='a'.repeat(64),
      ...files.map((_,i) => r => r.files[i].sha256='0'.repeat(64))
    ],checkCompilation);
  }
});

test('the fixture has genuine builders, blocked peers and termination effects', () => {
  const bytes=fs.readFileSync(source);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),createLedger().fixtureSha256);
  const text=bytes.toString('utf8');
  for (const fragment of ['Thread.ofPlatform()', 'Thread.ofVirtual()', 'Thread.startVirtualThread(',
    'Thread.currentThread()', 'inheritInheritableThreadLocals(false)', 'factory.newThread(task)',
    't.join(Duration.ZERO)', 'Thread.State.TERMINATED', 'LockSupport.park(blocker)',
    'LockSupport.unpark(one)', 'two.interrupt()', 'Thread.interrupted()', 'monitor.wait()',
    'Thread.holdsLock(monitor)', 'Thread.sleep(Duration.ofDays(1))', 'Thread.State.TIMED_WAITING',
    'Executors.newVirtualThreadPerTaskExecutor()', 'next != peer', 'LOCAL.get() == this']) {
    assert.ok(text.includes(fragment),fragment);
  }
  assert.doesNotMatch(text,/System\.(nanoTime|currentTimeMillis)\(/);
});
