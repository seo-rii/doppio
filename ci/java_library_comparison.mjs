import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {inspectClassFiles,runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const runner = path.join(root,'build/release-cli/console/runner.js');

/** Compile original Java, then compare the same immutable class tree across all hosts. */
export async function compareLibrary({name, phase, inventory, only25, summary, services = {}, javaRelease = false}) {
  const ledgerFile = path.join(root,'build',name+'-results.json');
  const contract = path.join(root,'ci',name.replaceAll('-','_')+'_contracts.json');
  const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const ledger = {schemaVersion:1, phase, officialGate:false, completeJavaSe:false, status:'running',
    contractSha256:sha(contract),runtime:runtimeSnapshot(root,runner),compilations:[],executions:[]};
  const save = () => fs.writeFileSync(ledgerFile,JSON.stringify(ledger,null,2)+'\n');
  const timeoutMs = 120000;
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-'+name+'-'));
  const empty = path.join(scratch,'empty');

  function check(result, command, expected) {
    assert.equal(result.status,'passed',JSON.stringify(result));
    assert.deepEqual(result.command,command);
    assert.equal(result.cwd,command[0] === 'chromium' ? '/work' : scratch);
    assert.equal(result.timeoutMs,timeoutMs);
    assert.equal(result.timedOut,false);
    assert.equal(result.outputLimitExceeded,false);
    assert.equal(result.exitCode,0);
    assert.equal(result.signal,null);
    assert.equal(result.error,null);
    assert.equal(result.stderr,'');
    if (command[0] === 'chromium') assert.deepEqual(result.browserErrors,[]);
    assert.deepEqual(result.stdout.replaceAll('\r\n','\n').split('\n'),[...expected,'']);
  }

  let browser;
  try {
    save();
    assert.deepEqual(process.argv.slice(2),[]);
    fs.mkdirSync(empty);
    const lock = path.join(root,'ci/java_compatibility_toolchains.lock.json');
    const marker = JSON.parse(fs.readFileSync(path.join(root,'build/java-compatibility-toolchains/toolchains.json')));
    ledger.toolchainLockSha256 = sha(lock);
    validateToolchains(marker,JSON.parse(fs.readFileSync(lock)),ledger.toolchainLockSha256,[21,25]);
    const plans = JSON.parse(fs.readFileSync(contract));
    assert.deepEqual(Object.keys(plans),Object.keys(inventory));
    browser = await createBrowserSession({repoRoot:root});
    ledger.browser = browser.provenance;
    for (const [name,count] of Object.entries(inventory)) {
      const mainClass = 'classes.modern_test.'+name;
      const source = path.join(root,'classes/modern_fixture',name+'.java');
      const plan = plans[name];
      assert.equal(sha(source),plan.source);
      const releases = only25.includes(name) ? [25] : [21,25];
      for (const data of [plan.trees,plan.output]) assert.deepEqual(Object.keys(data),releases.map(String));
      for (const release of releases) {
        const expected = plan.output[release];
        assert.equal(expected.length,count);
        const home = marker.toolchains.find(tool => tool.feature === release).home;
        const classesPath = path.join(scratch,release+'-'+name);
        fs.mkdirSync(classesPath);
        const javac = [path.join(home,'bin/javac'),'--release',String(release),'-g','-proc:none',
          '-encoding','UTF-8','-sourcepath',empty,'-classpath',empty,'-d',classesPath,source];
        const compiled = {name,release,sourceSha256:plan.source,
          result:await runCommand(javac[0],javac.slice(1),{cwd:scratch,timeoutMs})};
        ledger.compilations.push(compiled);
        save();
        check(compiled.result,javac,[]);
        compiled.files = inspectClassFiles(classesPath,release,mainClass);
        // Class-path service descriptors are part of the same locked, read-only
        // tree as the javac outputs for all three executions.
        for (const [service,provider] of Object.entries(services[name] || {})) {
          for (const type of [service,provider]) assert.match(type,/^[a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*$/);
          assert.ok(compiled.files.some(file => file.path === provider.replaceAll('.', '/') + '.class'));
          const directory = path.join(classesPath,'META-INF','services');
          fs.mkdirSync(directory,{recursive:true});
          fs.writeFileSync(path.join(directory,service),provider+'\n',{flag:'wx'});
        }
        compiled.treeSha256 = treeDigest(classesPath);
        assert.equal(compiled.treeSha256,plan.trees[release]);
        const profile = ['-Ddoppio.unicode.release='+release];
        if (javaRelease) profile.push('-Ddoppio.java.release='+release);
        for (const host of ['native','node','chromium']) {
          const prefix = host === 'native' ? [path.join(home,'bin/java'),'-XX:-UsePerfData','-Xverify:all'] :
            host === 'node' ? [process.execPath,'--no-deprecation',runner,...profile] : ['chromium','Doppio.VM.CLI',...profile];
          const command = [...prefix,'-cp',host === 'chromium' ? '/classes' : classesPath,mainClass];
          const cell = {name,release,host};
          ledger.executions.push(cell);
          cell.result = host === 'chromium' ? await browser.execute({classesPath,mainClass,timeoutMs,unicodeRelease:release,
              javaRelease:javaRelease ? release : undefined}) :
            await runCommand(command[0],command.slice(1),{cwd:scratch,timeoutMs});
          save();
          check(cell.result,command,expected);
          assert.equal(treeDigest(classesPath),compiled.treeSha256);
          cell.outcomes = count;
          console.log(name,release,host,count,'outcomes');
        }
      }
      assert.equal(sha(source),plan.source);
    }
    assert.deepEqual(fs.readdirSync(empty),[]);
    assert.equal(sha(contract),ledger.contractSha256);
    assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
    ledger.browserIntegrity = await browser.verifyIntegrity();
    ledger.summary = {cells:ledger.executions.length,outcomes:ledger.executions.reduce((sum,x)=>sum+x.outcomes,0)};
    assert.deepEqual(ledger.summary,summary);
    ledger.status = 'passed';
  } catch (error) {
    ledger.status = 'failed';
    ledger.error = String(error);
    throw error;
  } finally {
    save();
    if (browser) await browser.close();
    fs.rmSync(scratch,{recursive:true,force:true});
  }
}
