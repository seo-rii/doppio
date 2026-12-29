import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

const root = process.cwd();
const runner = path.resolve('build/release-cli/console/runner.js');
const hash = data=>createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision = ()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();

export async function runFileMatrix({prefix,cases,matched,skipped = 0,generator,headless = false}) {
  const folder = fs.mkdtempSync(path.resolve('build/'+prefix+'-'));
  const sources = cases.map(({name})=>path.resolve('ci/library_probes',name+'.java'));
  const extra = generator && path.resolve('ci/library_probes',generator+'.java');
  const digests = ()=>(extra?[...sources,extra]:sources).map(file=>hash(fs.readFileSync(file)));
  const ledger = {commit:revision(), runtime:runtimeSnapshot(root,runner), sources:digests(), rows:[]};
  const save = ()=>fs.writeFileSync(path.join(folder,'results.json'),JSON.stringify(ledger,null,2)+'\n');
  console.log(folder);
  const browser = await createBrowserSession({repoRoot:root});
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-file-probes-'));
  try {
    for (const release of [21,25]) {
      const home = marker.toolchains.find(t=>t.feature===release).home;
      const out = path.join(tmp,String(release));
      fs.mkdirSync(out);
      const eligible = ({since = 21})=>release>=since;
      const inputs = sources.filter((_,i)=>eligible(cases[i]));
      if (extra) {
        const body = execFileSync(path.join(home,'bin/java'),['-XX:-UsePerfData',extra],{cwd:out,timeout:60000});
        const generated = path.join(out,'Adapters.java');
        fs.writeFileSync(generated,body);
        (ledger.generated ||= {})[release] = hash(body);
        inputs.push(generated);
      }
      execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-proc:none','-g','-d',out,...inputs],
        {cwd:out,timeout:60000});
      for (const {name,expected,nativeOptions = [],unsupported = {}} of cases.filter(eligible)) {
        const mainClass = 'classes.modern_test.'+name;
        const classFile = path.join(out,'classes/modern_test',name+'.class');
        const driver = hash(fs.readFileSync(classFile));
        assert.equal(fs.readFileSync(classFile).readUInt16BE(6),release+44);
        for (const host of ['native','node','chromium']) {
          const options={cwd:out,timeoutMs:90000};
          const result = host==='chromium'
            ? await browser.execute({classesPath:out,mainClass,timeoutMs:options.timeoutMs,
                ...(headless ? {javaRelease:release, unicodeRelease:release} : {})})
            : await runCommand(host==='native'?path.join(home,'bin/java'):process.execPath,[
              ...(host==='native'?['-XX:-UsePerfData','-Xverify:all',...nativeOptions]:['--no-deprecation',runner,
                ...(headless ? ['-Ddoppio.java.release='+release,'-Ddoppio.unicode.release='+release] : [])]),
              ...(headless ? ['-Djava.awt.headless=true'] : []),
              '-Djava.io.tmpdir='+out,'-cp',out,mainClass],options);
          const limited = Object.hasOwn(unsupported,host);
          const row={release,name,host,driver,result,verdict:'failed'};
          ledger.rows.push(row);
          save();
          console.log(release,name,host,result.exitCode,result.stdout.trim(),result.stderr.slice(0,520),result.browserErrors);
          assert.equal(hash(fs.readFileSync(classFile)),driver);
          assert.equal(result.exitCode,0);
          assert.equal(result.stdout,limited?unsupported[host]:expected);
          assert.equal(result.stderr,'');
          assert.ok(!result.error && !result.timedOut && !result.outputLimitExceeded);
          assert.deepEqual(result.browserErrors||[],[]);
          row.verdict=limited?'unsupported':'matched';
          save();
        }
      }
    }
    assert.equal(ledger.rows.filter(row=>row.verdict==='matched').length,matched);
    assert.equal(ledger.rows.filter(row=>row.verdict==='unsupported').length,skipped);
    assert.equal(ledger.commit,revision());
    assert.deepEqual(ledger.sources,digests());
    assert.deepEqual(ledger.runtime,runtimeSnapshot(root,runner));
    ledger.browserIntegrity=browser.verifyIntegrity();
    save();
  } finally {
    await browser.close();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
