import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {checkComparisons, checkCompilation, checkExecution, checkLedger, createLedger, driverInventory,
  parseOutcomes, validateMode} from './java_sequenced_collections_test.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = path.join(root,'classes/modern_fixture/SequencedRegression.java');
const runner = path.join(root,'build/release-cli/console/runner.js');
const main = 'classes.modern_test.SequencedRegression';
const reports = {
  list:'LIST|reverse=live|random=true|iterator=write-through|sublist=clear|immutable=3',
  deque:'DEQUE|reverse=live|occurrence=first|descending=remove|empty=true',
  linked:'LINKED|bridges=list,deque,collection|indexed=remove|empty=true',
  sorted:'SORTED|range=live|ordered=true|positioning=unsupported|empty=true',
  set:'SET|duplicate=repositioned|identity=original|null=removed|iterator=write-through',
  map:'MAP|reverse=live|snapshot=detached|null=preserved|poll=ordered',
  views:'VIEWS|keys=live|values=reverse-duplicate|entry=setValue|add=unsupported|empty=true',
  readonly:'READONLY|live=3|mutations=10|entries=protected'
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

test('the selected E1 gate requires all releases, groups and hosts', () => {
  validateMode(['--browser']);
  for (const args of [[],['--diagnostic'],['--browser','--diagnostic'],['--browser','--host','node'],
    ['--browser','--group','map'],['--browser','--release','25'],['--browser','--skip-native']]) {
    assert.throws(() => validateMode(args));
  }
  const ledger = createLedger();
  assert.equal(ledger.phaseId,'E1');
  assert.equal(ledger.officialGate,true);
  assert.equal(ledger.packageId,'LIB-001');
  assert.equal(ledger.executions.length,48);
  assert.deepEqual(ledger.executions,inventory.map(e => ({...e,status:'not-run'})));
  assert.deepEqual(ledger.broaderClaims,{
    allSequencedCollections:false, fullListContract:false, fullDequeContract:false,
    fullSetContract:false, fullMapContract:false, completeJavaSe:false
  });
  rejectEach(ledger,[
    l => l.officialGate=false, l => l.phaseId='D1', l => l.fixtureSha256='0'.repeat(64),
    l => l.status='passed', l => l.executions.pop(), l => l.executions.push(l.executions[0]),
    l => l.executions.reverse(), l => l.executions[1].host='native', l => l.executions[1].status='passed',
    ...Object.keys(ledger.broaderClaims).map(key => l => l.broaderClaims[key]=true),
    ...inventory.map((_,i) => l => l.executions.splice(i,1))
  ], l => checkLedger(l,true));
  assert.throws(() => checkLedger({...ledger,status:'passed',summary:{cells:48,passed:48,outcomes:48}}));
});

test('each outcome binds its effects, exact terminator and group', () => {
  for (const group of Object.keys(reports)) {
    const text = output(group);
    const expected = [{id:group,observed:reports[group]}];
    assert.deepEqual(parseOutcomes(group,text),expected);
    assert.deepEqual(parseOutcomes(group,text.replaceAll('\n','\r\n')),expected);
    for (const bad of [text.trimEnd(),text + text,text + '\n',text + 'extra',text+'SEQUENCED_OK\n',
      text.slice(text.indexOf('\n')+1),text.replace(group.toUpperCase(),'UNKNOWN'),text.replace('|','\0'),
      ...reports[group].split('|').slice(1).map(part => text.replace(part,part+'!')),
      ...Object.keys(reports).filter(other => other!==group).map(output)]) {
      assert.throws(() => parseOutcomes(group,bad));
    }
  }
  assert.throws(() => parseOutcomes('unknown',output('list')));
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
    21:'346f55af8aa0eb526e3baec59783dfc1c2f4228e8856b5143d016f88c989182b',
    25:'47938ce5208141e9a04f289ed1caf2d064e6a3279a040a7dcbb3fcd3732dad84'
  };
  for (const release of releases) {
    const home=path.resolve('jdk'+release),cwd=path.resolve('driver',String(release));
    const empty=path.resolve('empty'),out=path.join(cwd,'classes');
    const command=[path.join(home,'bin/javac'),'--release',String(release),'-encoding','UTF-8',
      '-proc:none','-g','-sourcepath',empty,'-classpath',empty,'-d',out,source];
    const {files,treeSha256}=driverInventory(release);
    assert.equal(files.length,9);
    for (const file of files) {
      assert.equal(file.major,release+44);
      assert.equal(file.minor,0);
    }
    assert.equal(treeSha256,trees[release]);
    const tree=[['classes','directory'],['classes/modern_test','directory'],
      ...files.map(f=>[f.path,'file',false,f.sha256])];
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

test('all eight groups compare to the same-release oracle for each host', () => {
  const cells = inventory.map(cell => ({...cell,status:'passed',
    outcomes:parseOutcomes(cell.group,output(cell.group)),treeSha256:driverInventory(cell.release).treeSha256}));
  rejectEach(cells,[
    cs => cs.splice(0,3), cs => cs.push(cs[0]), cs => cs.reverse(),
    cs => cs[1].treeSha256=cs[25].treeSha256, cs => cs[2].status='failed',
    cs => { for (const c of cs.slice(0,3)) c.outcomes[0].observed='forged'; },
    ...cells.map((_,i) => cs => cs[i].outcomes[0].observed+='!')
  ],checkComparisons);
});

test('the original fixture asserts actual order, identity, view updates and exceptions', () => {
  const bytes=fs.readFileSync(source);
  assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),createLedger().fixtureSha256);
  const text=bytes.toString('utf8');
  for (const fragment of ['it.next() == item','error.getClass() == expected','reverse.reversed() == base',
    'reverse.subList(1, 3).clear()', 'reverse.removeFirstOccurrence(a)', 'sequence.reversed().addFirst(c)',
    'reverse.subSet(c, true, a, false).removeLast() == b', 'base.removeFirst() == null',
    'snapshot.getValue() == y && base.get(b) == z','live.setValue(x) == y && base.get(b) == x',
    'Collections.unmodifiableSequencedCollection(list)', 'Collections.unmodifiableSequencedSet(set)',
    'Collections.unmodifiableSequencedMap(map)', 'entries.reversed().iterator().next().setValue(x)']) {
    assert.ok(text.includes(fragment),fragment);
  }
});
