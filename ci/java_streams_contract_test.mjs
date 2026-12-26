import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {checkComparisons, checkCompilation, checkExecution, checkLedger, createLedger, driverInventory,
  parseOutcomes, validateMode} from './java_streams_test.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = driver => path.join(root,'classes/modern_fixture',driver+'.java');
const runner = path.join(root,'build/release-cli/console/runner.js');
const common = 'StreamContracts';
const gatherer = 'GathererContracts';
const reports = {
  pipeline:'PIPELINE|reverse=live|distinct=first|mapMulti=4|null=2|frozen=true|unordered=3',
  shortcircuit:'SHORT|prefix=5|result=true|limit0=0|reuse=rejected',
  close:'CLOSE|primary=identical|suppressed=inner,outer|nested=once|terminal=kept-open',
  collector:'COLLECTOR|combiner=ordered|groups=3|filtered=empty|finished=4|closed=2',
  characteristics:'CHARACTERISTICS|common=CONCURRENT,UNORDERED|mixed=empty|identity=false|sum=3',
  splitting:'SPLITTING|concat=4|subsized=true|unordered=preserved',
  parallel:'PARALLEL|even=32|ordered=true|first=7',
  builtins:'BUILTINS|fixed=3,2|sliding=2|emptyFold=7|composed=1,3,6|immutable=true',
  lifecycle:'LIFECYCLE|initialize=2|integrate=3|finish=2|close=1|failure=identical'
};
const output = group => reports[group]+'\n';
const hosts = ['native','node','chromium'];
const inventory = [21,25].flatMap(release => Object.keys(reports).flatMap(group => {
  const driver = ['builtins','lifecycle'].includes(group) ? gatherer : common;
  if (release===21 && driver===gatherer) return [];
  return hosts.map(host => ({release,driver,group,host}));
}));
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

test('the selected E2 gate requires all releases, groups and hosts', () => {
  validateMode(['--browser']);
  for (const args of [[],['--diagnostic'],['--browser','--diagnostic'],['--browser','--host','node'],
    ['--browser','--group','collector'],['--browser','--release','25'],['--browser','--skip-native']]) {
    assert.throws(() => validateMode(args));
  }
  const ledger = createLedger();
  assert.equal(ledger.phaseId,'E2');
  assert.equal(ledger.officialGate,true);
  assert.equal(ledger.packageId,'LIB-002');
  assert.equal(ledger.executions.length,48);
  assert.deepEqual(ledger.executions,inventory.map(e => ({...e,status:'not-run'})));
  assert.deepEqual(Object.values(ledger.broaderClaims),Array(6).fill(false));
  rejectEach(ledger,[
    l => l.officialGate=false, l => l.phaseId='D1', l => l.fixtureSha256[common]='0'.repeat(64), l => delete l.fixtureSha256[gatherer],
    l => l.status='passed', l => l.executions.pop(), l => l.executions.push(l.executions[0]),
    l => l.executions.reverse(), l => l.executions[1].host='native', l => l.executions[1].status='passed',
    ...Object.keys(ledger.broaderClaims).map(key => l => l.broaderClaims[key]=true),
    ...inventory.map((_,i) => l => l.executions.splice(i,1))
  ], l => checkLedger(l,true));
  assert.throws(() => checkLedger({...ledger,status:'passed',summary:{cells:48,passed:48,outcomes:48}}));
});

test('all nine stream reports bind every effect and reject extra output', () => {
  for (const group of Object.keys(reports)) {
    const text=output(group);
    const expected=[{id:group,observed:reports[group]}];
    assert.deepEqual(parseOutcomes(group,text),expected);
    assert.deepEqual(parseOutcomes(group,text.replaceAll('\n','\r\n')),expected);
    const malformed=['',text.trimEnd(),text+text,text+'\n',text+'extra',text.replace('|','\0'),
      ...Object.keys(reports).filter(other => other!==group).map(output),
      ...reports[group].split('|').map(part => text.replace(part,part+'!'))];
    for (const bad of malformed) assert.throws(() => parseOutcomes(group,bad));
  }
  assert.throws(() => parseOutcomes('unknown',output('parallel')));
});

test('both guests must match the native observation for every release and driver', () => {
  const compilations = [], cells = [];
  for (const {release,driver,host,group} of inventory) {
    const home=path.resolve('jdk'+release), cwd=path.resolve('driver',String(release),driver);
    const compilation={release,driver,home,output:path.join(cwd,'classes'),...driverInventory(release,driver)};
    if (!compilations.some(c=>c.driver===driver && c.release===release)) compilations.push(compilation);
    const main='classes.modern_test.'+driver;
    const browser=host==='chromium';
    const prefix=browser ? ['chromium','Doppio.VM.CLI'] : host==='native' ?
      [path.join(home,'bin/java'),'-XX:-UsePerfData','-Xverify:all'] : [process.execPath,'--no-deprecation',runner];
    const result=successful([...prefix,'-cp',browser?'/classes':compilation.output,main,group],
      browser?'/work':cwd,host==='native'?30000:60000,output(group));
    if (browser) result.browserErrors=[];
    const cell={release,driver,host,group,result};
    cells.push({...cell,status:'passed',treeSha256:compilation.treeSha256,outcomes:parseOutcomes(group,output(group))});
    rejectEach(cell,[
      c => c.driver=driver===common?gatherer:common, c => c.group=group==='pipeline'?'close':'pipeline',
      c => c.host=browser?'node':'chromium', c => c.release=release===21?25:21,
      c => c.result.command[0]='echo', c => c.result.command.splice(c.result.command.indexOf('-cp')+1,1,'other-classes'),
      c => c.result.command.pop(), c => c.result.command.push('--skip'), c => c.result.cwd='.',
      c => c.result.timeoutMs++, c => c.result.error='failed', c => c.result.signal='SIGTERM',
      c => c.result.exitCode=1, c => c.result.timedOut=true, c => c.result.outputLimitExceeded=true,
      c => c.result.status='failed', c => c.result.stderr='unexpected', c => c.result.stdout='',
      ...(browser?[c => c.result.browserErrors.push('pageerror')]:[])
    ], c => checkExecution(c,compilation));
  }
  rejectEach(cells,[
    cs => cs.pop(), cs => cs.reverse(), cs => cs[2].status='failed', cs => cs[0].error='timeout',
    cs => cs[1].treeSha256=cs[22].treeSha256, cs => cs[0].outcomes=[],
    cs => { for (const c of cs.slice(-3)) c.outcomes[0].observed='forged'; },
    ...cells.map((_,i) => cs => cs[i].result.stdout+='!')
  ], cs => checkComparisons(cs,compilations));
});

test('the three output trees keep Java 25 gatherers separate and pin compiler options', () => {
  const plans=[
    [21,common,'5bee0b2c68b7e701c7b2ee418cfab5c1e84bd3dc6f3838f5b2ee687deb99c666'],
    [25,common,'c697b8fe5b11e493cea507ae49acbc884ff29196e624e83e8bc662efc9f8ed6f'],
    [25,gatherer,'1b7464a5306c3dd97c498deae9c81f19a064210bf8856f0def415a4fb3449166']
  ];
  assert.throws(() => driverInventory(21,gatherer));
  for (const [release,driver,tree] of plans) {
    const home=path.resolve('jdk'+release),cwd=path.resolve('driver',String(release),driver);
    const empty=path.resolve('empty'),out=path.join(cwd,'classes');
    const command=[path.join(home,'bin/javac'),'--release',String(release),'-encoding','UTF-8',
      '-proc:none','-g','-parameters','-sourcepath',empty,'-classpath',empty,'-d',out,source(driver)];
    const {files,treeSha256}=driverInventory(release,driver);
    assert.equal(files.length,1);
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
      r => r.result.command[2]='17', r => r.result.command.splice(7,1), r => r.result.stderr='warning',
      r => r.files.pop(), r => r.files.push(r.files[0]), r => r.files[0].major=53,
      r => r.files[0].minor=65535, r => r.files[0].size++, r => r.treeSha256='a'.repeat(64),
      ...files.map((_,i) => r => r.files[i].sha256='0'.repeat(64))
    ],checkCompilation);
  }
});

test('original sources exercise identity, short-circuiting, closure and gatherer lifecycle', () => {
  const fragments={
    [common]:['items.get(0) == other','visited.isEmpty()','observed == failure','suppressed[0] == nested',
      'first != second','Collector.Characteristics.CONCURRENT','Spliterator.SUBSIZED',
      'unordered().takeWhile','unordered().dropWhile','.parallel().filter','findFirst().getAsInt() == 7'],
    [gatherer]:['Gatherers.windowSliding(3)','Gatherers.fold(() -> 7','prefix.andThen(Gatherers.windowFixed(2))',
      'started[0] == 0','hit[0] == 3','ended[0] == 2','actual == expected']
  };
  for (const driver of [common,gatherer]) {
    const bytes=fs.readFileSync(source(driver));
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),createLedger().fixtureSha256[driver]);
    for (const fragment of fragments[driver]) assert.ok(bytes.toString('utf8').includes(fragment),fragment);
  }
});
