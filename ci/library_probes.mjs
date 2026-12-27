// Run from the repository root. These diagnostics retain mismatches and exit
// nonzero until every selected effect agrees with the matching native JDK.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {runCommand, runtimeSnapshot, validateToolchains} from './run_java_compatibility.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sources = path.join(root, 'ci/library_probes');
const runner = path.join(root, 'build/release-cli/console/runner.js');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = file => sha(fs.readFileSync(file));
const profiles = {
  E3: {
    driver: 'CoreData', groups: ['math','time','locale','utf','unicode','random','secure','serialization'],
    sourceSha256: 'ed1529a9e806ba0b546818edf4c72ba7ea6e710b8ebce548aa798356edc255a0',
    expected: release => 'expected-' + release + '.txt',
    hashes: {
      21: {'CoreData$Operation.class': 'e42a6aa59ad81e89848394f7340a13f9259308294724ff6e15a29178d43de7a5',
        'CoreData.class': 'b742996a98fa983009299c335fca3185a87732ebca65a113c2238bd1afaa96b7'},
      25: {'CoreData$Operation.class': '906b53dd03c8dc652f0dd87cba3f5984bfac3c82d94068e574f70e5460cf6e3f',
        'CoreData.class': '7515f1196532a697af4faf3179b62b27625337d7a0b5e84c7b701509e3ec14d1'}
    }
  },
  F1: {
    driver: 'FileProviderSmoke', groups: ['transfer','walk','attributes','hardlink','symlink'],
    sourceSha256: '51b72b315987913fcd0b07aeaffade6139f67b873f2b6e4dcd7f96a816d30f45',
    expected: () => 'FileProviderSmoke.expected.txt',
    hashes: {
      21: {'FileProviderSmoke.class': 'e9b85150bb889bf7900f10f19198f6210120eb1ff3b9d3a331ab9983a2d1b4e3'},
      25: {'FileProviderSmoke.class': '2e19ef129df82207bdefb1aa58d3c15511c68d48b7226fae5acb1e3c08f6e974'}
    }
  }
};
const releases = [21,25];
const hosts = ['native','node','chromium'];
function oracle(profile, release) {
  const lines = fs.readFileSync(path.join(sources,profile.expected(release)),'utf8').trim().split(/\r?\n/);
  assert.equal(lines.length,profile.groups.length);
  return lines.map(line => line + '\n');
}
function agrees(result, expected) {
  return result.status === 'passed' && result.exitCode === 0 && result.stderr === '' &&
    result.stdout === expected && !result.browserErrors?.length;
}

export function replay(data) {
  const profile = profiles[data.phase];
  assert.ok(profile);
  assert.equal(data.officialGate,false);
  assert.equal(data.sourceSha256,profile.sourceSha256);
  assert.equal(digest(path.join(sources,profile.driver+'.java')),profile.sourceSha256);
  assert.deepEqual(data.driverHashes,profile.hashes);
  assert.equal(data.browserIntegrity.status,'verified');
  let index = 0, matches = 0;
  for (const release of releases) {
    const lines = oracle(profile,release);
    for (const [i,group] of profile.groups.entries()) {
      for (const host of hosts) {
        const row = data.rows[index++];
        assert.deepEqual([row.release,row.group,row.host],[release,group,host]);
        assert.equal(row.match,agrees(row.result,lines[i]));
        if (host === 'native') assert.ok(row.match, 'Unexpected native output for '+group);
        if (row.match) matches++;
      }
    }
  }
  assert.equal(data.rows.length,index);
  assert.equal(data.equal,matches);
  return {matches,total:index};
}

async function run(phase) {
  assert.ok(Object.hasOwn(profiles,phase));
  const profile = profiles[phase];
  const mainClass = 'classes.modern_test.' + profile.driver;
  const source = path.join(sources,profile.driver + '.java');
  assert.equal(digest(source),profile.sourceSha256);
  const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
  const revision = () => {
    assert.equal(git('status','--porcelain=v1','--untracked-files=no'),'');
    return git('rev-parse','HEAD');
  };
  const marker = JSON.parse(fs.readFileSync(path.join(root,'build/java-compatibility-toolchains/toolchains.json')));
  const lock = fs.readFileSync(path.join(root,'ci/java_compatibility_toolchains.lock.json'));
  const reference = JSON.parse(lock);
  validateToolchains(marker,reference,sha(lock),releases);
  const tools = marker.toolchains;
  function verifyTools() {
    for (const tool of tools) assert.equal(treeDigest(tool.home),reference.toolchains.find(t=>t.id===tool.id).treeSha256);
  }
  verifyTools();
  const data = {commit:revision(),officialGate:false,phase,sourceSha256:digest(source),
    driverHashes:{},runtime:runtimeSnapshot(root,runner),rows:[]};
  const destination = fs.mkdtempSync(path.join(root,'build',phase+'-diagnostic-'));
  const file = path.join(destination,'results.json');
  console.log(file);
  const save = () => fs.writeFileSync(file,JSON.stringify(data,null,2)+'\n');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-library-'));
  let browser;
  try {
    const empty = path.join(tmp,'empty');
    fs.mkdirSync(empty);
    browser = await createBrowserSession({repoRoot:root});
    for (const release of releases) {
      const home = tools.find(t=>t.feature===release).home;
      const out = path.join(tmp,String(release));
      fs.mkdirSync(out);
      execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-encoding','UTF-8','-proc:none',
        '-g',...(phase==='E3'?['-parameters']:[]),'-sourcepath',empty,'-classpath',empty,'-d',out,source],
        {cwd:tmp,timeout:60000});
      const base = path.join(out,'classes','modern_test');
      const hashes = () => Object.fromEntries(fs.readdirSync(base).map(f=>[f,digest(path.join(base,f))]));
      assert.deepEqual(hashes(),profile.hashes[release]);
      data.driverHashes[release] = hashes();
      const expected = oracle(profile,release);
      for (const [i,group] of profile.groups.entries()) {
        for (const host of hosts) {
          const timeoutMs = host==='native' ? 30000 : 60000;
          const result = host==='chromium' ?
            await browser.execute({classesPath:out,mainClass,arguments:[group],timeoutMs,unicodeRelease:release}) :
            await runCommand(host==='native'?path.join(home,'bin/java'):process.execPath,[
              ...(host==='native'?['-XX:-UsePerfData','-Xverify:all','-Djava.io.tmpdir='+tmp]:['--no-deprecation',runner,'-Ddoppio.unicode.release='+release]),
              '-cp',out,mainClass,group],{cwd:tmp,timeoutMs});
          const match = agrees(result,expected[i]);
          data.rows.push({host,group,release,match,result});
          save();
          if (host==='native') assert.ok(match, group);
          if (!match) console.error('Mismatch',release,group,host);
          assert.deepEqual(hashes(),profile.hashes[release]);
        }
      }
    }
    data.browserIntegrity = browser.verifyIntegrity();
    assert.equal(revision(),data.commit);
    assert.deepEqual(runtimeSnapshot(root,runner),data.runtime);
    verifyTools();
    data.equal = data.rows.filter(row=>row.match).length;
    save();
    const summary = replay(data);
    console.log(summary);
    if (summary.matches !== summary.total) process.exitCode = 1;
  } finally {
    try { if (browser) await browser.close(); }
    finally { fs.rmSync(tmp,{recursive:true,force:true}); }
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  assert.equal(process.argv.length,3,'Expected one diagnostic profile, E3 or F1');
  await run(process.argv[2]);
}
