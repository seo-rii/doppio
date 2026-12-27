import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {inspectClassFiles, runCommand, runtimeSnapshot, validateToolchains} from './run_java_compatibility.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const runner = path.join(root, 'build/release-cli/console/runner.js');
const filename = path.join(root, 'build/java-library-extensions-results.json');
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const timeoutMs = 120000;
const drivers = {
  ArrayAtomicBuffers: {
    phase:'D3/E1/F1',
    profile:true,
    source:'06d8527dddc2fcf21b8aa238231ddf48bb432173957e18a33d7ab03a5c5924cd',
    trees:{
      21:'12b1085d590dc07c136abee33dd71398fd68a6b1a017ba07759c5f74afb2ef5e',
      25:'bb431c789d6656f89bf2f0125ab6fa97e4f255cbf7f206f94ebe10f38923b1be'
    },
    output:[
      'ARRAYS|primitives=8|unsigned=4|nulls=true|ranges=true|float=total-order',
      'ATOMIC|classes=7|witness=true|identity=true|long=exact|bounds=true',
      'BUFFERS|typed=7|heap=true|direct=true|marks=true|overlap=true|bounds=true'
    ],
    byRelease:{21:'ALIGN|heap=8|invalid=rejected',25:'ALIGN|heap=1|invalid=rejected'}
  },
  ClassFormatHistory: {
    phase:'C7',
    profile:true,
    source:'d787ea19bc00b27f0eb587a79f3998fbb141eb78a0799de588b495eaadeda4b6',
    trees:{
      21:'13731a485f0ffa398e9291b1f00f99ce4ca744752ddc220354d76a27ffde6580',
      25:'db7e69e402ccaa9f7d42af5dd5a7fefb35853f71c886e88240efca72a421102d'
    },
    output:['HISTORY|major=checked|bounds=4|immutable=true|strict=checked'],
    byRelease:{
      21:'FLAGS|release=21|entries=506|locations=2078303831|masks=-266254686',
      25:'FLAGS|release=25|entries=598|locations=1168831095|masks=539181602'
    }
  },
  StageRecovery: {
    phase:'D3',
    source:'b20b556d15bc23eb4c0ec4d0d1e73f3ba3d8c2ade81e7b79ce4a4238ce3476fa',
    trees:{
      21:'804cf05a8bfaf7ee3edf906a2c799972f5e94e9c8719cb466283c1c75669dbb0',
      25:'033c7d7e30d7147847abac48a602f3a48be75f5a7c025d02dfbb56b1b42c14f6'
    },
    output:[
      'LINKAGE|defaults=true|covariant=true|generic=true',
      'RECOVERY|source=true|subclass=true|executor=true|flattened=true',
      'COPY|wrapped=true|lateSupplier=skipped'
    ]
  },
  FutureObservations: {
    phase:'D3',
    source:'8ecf67bc457ac1b39842e9a1c5ba6f42205bb2f509ae67a107518db6bf70f549',
    trees:{
      21:'1d32508a5a2ea7d4ace081c30d6a8738a3241856aadd6460d00e46df9e848076',
      25:'ff30a5efa3963e3cd3606649392a389cf89d4e4da7aa45124f78c9d5a588b6f9'
    },
    output:[
      'TASK|states=4|defaults=3|identity=true|concrete=true',
      'STAGE|states=4|null=true|unwrapped=true|minimal=3',
      'DEFAULTS|pendingReads=0|interruptRestored=3|completedReads=6',
      'EXECUTOR|virtual=true|success=identical|failure=identical'
    ]
  },
  SequencedMapSet: {
    phase:'E1',
    source:'c027d96f91332cde30ce8ec195cb11b22414b20eea974dc15723d00f66c2613e',
    trees:{
      21:'fc81fdfe6e94554d15d5da14efce1b9f6db06af6017732c5fb6748a7eba39dfb',
      25:'e566e1ea308b4d11a04b5fafe47ebdb8f9014cd594c882b44f1aa673688de304'
    },
    output:[
      'FACTORY|generic=true|null=rejected|nonempty=unchanged|empty=4|nullKey=true',
      'LINKED|order=live|identity=true|reversed=true|ordered=2|iterator=fail-fast|bulk=3',
      'POLICY|tree=ordered|positionRejected=2|unmodifiable=9',
      'SERIAL|order=restored|independent=true|reverse=rejected'
    ]
  }
};
const releases = [21,25];
const hosts = ['native','node','chromium'];
const ledger = {schemaVersion:1, officialGate:false, completeJavaSe:false, status:'running',
  runtime:runtimeSnapshot(root,runner), compilations:[], executions:[]};
const save = () => fs.writeFileSync(filename, JSON.stringify(ledger,null,2) + '\n');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-library-extensions-'));

function check(result, command, cwd, lines) {
  assert.equal(result.status,'passed', JSON.stringify(result));
  assert.equal(result.exitCode,0);
  assert.equal(result.timeoutMs,timeoutMs);
  assert.equal(result.error,null);
  assert.equal(result.signal,null);
  assert.equal(result.timedOut,false);
  assert.equal(result.outputLimitExceeded,false);
  assert.equal(result.stderr,'');
  assert.deepEqual(result.command, command);
  assert.equal(result.cwd,cwd);
  assert.deepEqual(result.stdout.replaceAll('\r\n','\n').split('\n'),[...lines,'']);
}

let browser;
try {
  save();
  assert.deepEqual(process.argv.slice(2),[]);
  const lock = path.join(root,'ci/java_compatibility_toolchains.lock.json');
  const marker = JSON.parse(fs.readFileSync(path.join(root,'build/java-compatibility-toolchains/toolchains.json')));
  ledger.toolchainLockSha256 = sha(lock);
  validateToolchains(marker, JSON.parse(fs.readFileSync(lock)), ledger.toolchainLockSha256, releases);
  const empty = path.join(scratch,'empty');
  fs.mkdirSync(empty);
  browser = await createBrowserSession({repoRoot:root});
  ledger.browser = browser.provenance;
  for (const [name, plan] of Object.entries(drivers)) {
    const mainClass = 'classes.modern_test.' + name;
    const source = path.join(root, 'classes/modern_fixture', name + '.java');
    assert.equal(sha(source),plan.source);
    for (const release of releases) {
      const home = marker.toolchains.find(tool => tool.feature === release).home;
      const classesPath = path.join(scratch,name + '-' + release);
      fs.mkdirSync(classesPath);
      const javac = path.join(home,'bin/javac');
      const args = ['--release',String(release),'-proc:none','-g','-encoding','UTF-8',
        '-sourcepath',empty,'-classpath',empty,'-d',classesPath,source];
      const result = await runCommand(javac,args,{cwd:scratch,timeoutMs});
      const compiled = {name,release,sourceSha256:plan.source,result};
      ledger.compilations.push(compiled);
      save();
      check(result,[javac,...args],scratch,[]);
      compiled.files = inspectClassFiles(classesPath,release,mainClass);
      compiled.treeSha256 = treeDigest(classesPath);
      assert.equal(compiled.treeSha256,plan.trees[release]);
      for (const host of hosts) {
        const prefix = host === 'chromium' ? ['chromium','Doppio.VM.CLI'] :
          host === 'node' ? [process.execPath,'--no-deprecation',runner] :
            [path.join(home,'bin/java'),'-XX:-UsePerfData','-Xverify:all'];
        const javaRelease = plan.profile ? release : undefined;
        const expected = plan.byRelease ? [...plan.output,plan.byRelease[release]] : plan.output;
        if (javaRelease && host !== 'native') prefix.push('-Ddoppio.java.release=' + release);
        const command = [...prefix,'-cp',host === 'chromium' ? '/classes' : classesPath,mainClass];
        const cell = {phase:plan.phase,name,release,host};
        ledger.executions.push(cell);
        cell.result = host === 'chromium' ? await browser.execute({classesPath,mainClass,timeoutMs,javaRelease}) :
          await runCommand(command[0],command.slice(1),{cwd:scratch,timeoutMs});
        save();
        check(cell.result,command,host === 'chromium' ? '/work' : scratch,expected);
        if (host === 'chromium') assert.deepEqual(cell.result.browserErrors,[]);
        assert.equal(treeDigest(classesPath),compiled.treeSha256);
        cell.outcomes = expected.length;
        console.log(name,release,host,cell.outcomes,'outcomes');
      }
    }
    assert.equal(sha(source),plan.source);
  }
  assert.deepEqual(fs.readdirSync(empty),[]);
  assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
  ledger.browserIntegrity = await browser.verifyIntegrity();
  ledger.summary = {cells:ledger.executions.length,
    outcomes:ledger.executions.reduce((sum,row) => sum + row.outcomes,0)};
  assert.equal(ledger.summary.cells,Object.keys(drivers).length * releases.length * hosts.length);
  ledger.status = 'passed';
} catch (error) {
  ledger.status = 'failed';
  ledger.failure = String(error);
  throw error;
} finally {
  save();
  if (browser) await browser.close();
  fs.rmSync(scratch,{recursive:true,force:true});
}
