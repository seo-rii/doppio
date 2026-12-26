import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {checkCompilation, checkExecution, checkLedger, createLedger, driverInventory,
  parseOutcomes, validateMode} from './java_concurrent_libraries_test.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = driver => path.join(root,'classes/modern_fixture',driver+'.java');
const runner = path.join(root,'build/release-cli/console/runner.js');
const common = 'ConcurrentRegression';
const scoped = 'ScopedValueRegression';
const reports = {
  executor:['EXECUTOR|worker=distinct|value=identical|cause=identical|cancelled=2|rejected=1'],
  flow:['FLOW|delivered=3|dropped=1|cancelled=1|completed=1'],
  terminal:['TERMINAL|invalid=2|exception=identical|late=1|consume=cancelled'],
  scoped:[
    'SCOPED|unbound|fallback=identity|missing=NoSuchElementException',
    'SCOPED|null|bound=true|fallbackCalls=0|nullArguments=rejected',
    'SCOPED|composition|keys=2|latest=inner|result=identity|restored=true',
    'SCOPED|failure|checked=identical|error=identical|restored=true',
    'SCOPED|isolation|inherited=false|carrier=reused|parent=restored',
    'SCOPED_VALUE_OK|5'
  ]
};
const output = group => reports[group].join('\n')+'\n';
const hosts = ['native','node','chromium'];
const inventory = [21,25].flatMap(release =>
  (release===21?['executor','flow','terminal']:Object.keys(reports)).flatMap(group =>
    hosts.map(host => ({release,driver:group==='scoped'?scoped:common,group,host}))));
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

test('the selected D3 gate requires all releases, groups and hosts', () => {
  validateMode(['--browser']);
  for (const args of [[],['--diagnostic'],['--browser','--diagnostic'],['--browser','--host','node'],
    ['--browser','--group','flow'],['--browser','--release','25'],['--browser','--skip-native']]) {
    assert.throws(() => validateMode(args));
  }
  const ledger = createLedger();
  assert.equal(ledger.phaseId,'D3');
  assert.equal(ledger.officialGate,true);
  assert.equal(ledger.executions.length,21);
  assert.deepEqual(ledger.executions,inventory.map(e => ({...e,status:'not-run'})));
  assert.deepEqual(Object.values(ledger.broaderClaims),Array(6).fill(false));
  rejectEach(ledger,[
    l => l.officialGate=false, l => l.phaseId='D1', l => l.fixtureSha256[common]='0'.repeat(64), l => delete l.fixtureSha256[scoped],
    l => l.status='passed', l => l.executions.pop(), l => l.executions.push(l.executions[0]),
    l => l.executions.reverse(), l => l.executions[1].host='native', l => l.executions[1].status='passed',
    ...Object.keys(ledger.broaderClaims).map(key => l => l.broaderClaims[key]=true),
    ...inventory.map((_,i) => l => l.executions.splice(i,1))
  ], l => checkLedger(l,true));
  assert.throws(() => checkLedger({...ledger,status:'passed',summary:{cells:21,passed:21,outcomes:33}}));
});

test('publication, cancellation and scoped effects are exact and ordered', () => {
  for (const group of Object.keys(reports)) {
    const text=output(group), lines=reports[group];
    const expected=group==='scoped' ? ['unbound','null','composition','failure','isolation'] : [group];
    assert.deepEqual(parseOutcomes(group,text).map(r=>r.id),expected);
    assert.deepEqual(parseOutcomes(group,text.replaceAll('\n','\r\n')),parseOutcomes(group,text));
    const malformed=[text.trimEnd(),text+text,text+'\n',text+'extra',text.replace('|','\0'),
      ...Object.keys(reports).filter(other => other!==group).map(output)];
    for (const line of lines) {
      malformed.push(text.replace(line+'\n',''),text.replace(line,line+'\n'+line));
      for (const part of line.split('|')) malformed.push(text.replace(part,part+'!'));
    }
    for (const bad of malformed) assert.throws(() => parseOutcomes(group,bad));
  }
  assert.throws(() => parseOutcomes('scoped',reports.scoped.slice().reverse().join('\n')+'\n'));
  assert.throws(() => parseOutcomes('unknown',output('flow')));
});

test('every host cell binds its command, class path, timeout and actual result', () => {
  for (const {release,driver,host,group} of inventory) {
    const home=path.resolve('jdk'+release), cwd=path.resolve('driver',String(release));
    const compilation={release,driver,home,output:path.join(cwd,'classes')};
    const main='classes.modern_test.'+driver;
    const args=driver===common?[group]:[];
    const browser=host==='chromium';
    const prefix=browser ? ['chromium','Doppio.VM.CLI'] : host==='native' ?
      [path.join(home,'bin/java'),'-XX:-UsePerfData','-Xverify:all'] : [process.execPath,'--no-deprecation',runner];
    const result=successful([...prefix,'-cp',browser?'/classes':compilation.output,main,...args],
      browser?'/work':cwd,host==='native'?30000:60000,output(group));
    if (browser) result.browserErrors=[];
    const cell={release,driver,host,group,result};
    rejectEach(cell,[
      c => c.driver=driver===common?scoped:common, c => c.group=group==='scoped'?'executor':'scoped',
      c => c.host=browser?'node':'chromium', c => c.release=release===21?25:21,
      c => c.result.command[0]='echo', c => c.result.command.splice(c.result.command.indexOf('-cp')+1,1,'other-classes'),
      c => c.result.command.pop(), c => c.result.command.push('--skip'), c => c.result.cwd='.',
      c => c.result.timeoutMs++, c => c.result.error='failed', c => c.result.signal='SIGTERM',
      c => c.result.exitCode=1, c => c.result.timedOut=true, c => c.result.outputLimitExceeded=true,
      c => c.result.status='failed', c => c.result.stderr='unexpected', c => c.result.stdout='',
      ...(browser?[c => c.result.browserErrors.push('pageerror')]:[])
    ], c => checkExecution(c,compilation));
  }
});

test('three exact compiler trees bind all seven classes and prevent Java 21 preview substitutions', () => {
  const plans=[
    [21,common,'14a185dd31f781c5a58a0e7e5ac6a60306b24082ba5b5a6eab93c75e4c749fe2'],
    [25,common,'76a96bf0ff84971ba96fcf827f5e935b689b1e2b958fdaf24314279b34b72305'],
    [25,scoped,'fc931f97d69c27429ef666047dce4f302ec9fd31ff5bd740a0ec8ce0a9318ed7']
  ];
  assert.throws(() => driverInventory(21,scoped));
  for (const [release,driver,tree] of plans) {
    const home=path.resolve('jdk'+release),cwd=path.resolve('driver',String(release),driver);
    const empty=path.resolve('empty'),out=path.join(cwd,'classes');
    const command=[path.join(home,'bin/javac'),'--release',String(release),'-encoding','UTF-8',
      '-proc:none','-g','-sourcepath',empty,'-classpath',empty,'-d',out,source(driver)];
    const {files,treeSha256}=driverInventory(release,driver);
    assert.equal(files.length,driver===common?3:1);
    assert.equal(treeSha256,tree);
    const entries=[['classes','directory'],['classes/modern_test','directory'],
      ...files.map(f => [f.path,'file',false,f.sha256])];
    assert.equal(crypto.createHash('sha256').update(JSON.stringify(entries)).digest('hex'),tree);
    for (const f of files) {
      assert.equal(f.major,release+44);
      assert.equal(f.minor,0);
    }
    const record={release,driver,home,empty,output:out,treeSha256,files,result:successful(command,cwd,60000,'')};
    rejectEach(record,[
      r => r.result.command.splice(1,2,'--enable-preview'), r => r.result.command.pop(),
      r => r.result.command[2]='17', r => r.result.command.push('-parameters'), r => r.result.stderr='warning',
      r => r.files.pop(), r => r.files.push(r.files[0]), r => r.files[0].major=53,
      r => r.files[0].minor=65535, r => r.files[0].size++, r => r.treeSha256='a'.repeat(64),
      ...files.map((_,i) => r => r.files[i].sha256='0'.repeat(64))
    ],checkCompilation);
  }
});

test('both original sources require identities, real cancellation, demand and restoration', () => {
  const fragments={
    [common]:['worker != caller','success.get() == token','error.getCause() == cause','queued.cancel(false)',
      'running.cancel(true)','!effects[1]','first.subscription.request(1)','second.subscription.cancel()',
      'invalid.error instanceof IllegalArgumentException','waiting.error == cause','consumption.cancel(false)'],
    [scoped]:['single.where(B,','pair.where(A, INNER)','A.orElseThrow(','A.get() == OUTER',
      'require(e == checked','require(e == abrupt','Thread child = new Thread','child.join()','observed[0] == INNER']
  };
  for (const driver of [common,scoped]) {
    const bytes=fs.readFileSync(source(driver));
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),createLedger().fixtureSha256[driver]);
    const text=bytes.toString('utf8');
    for (const fragment of fragments[driver]) assert.ok(text.includes(fragment),fragment);
    assert.doesNotMatch(text,/System\.(nanoTime|currentTimeMillis)\(|Thread\.sleep\(/);
  }
});
