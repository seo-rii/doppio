import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {controlledEnvironment,runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

const root = process.cwd();
const runner = path.resolve('build/release-cli/console/runner.js');
const hash = data=>createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision = ()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();

// Logical fonts depend on the installed faces. In particular, a real italic
// may keep the vertical bar upright, whereas the JDK synthesizes a slant
// when only regular and bold exist. Give the reference JVM the same input
// as both guests, without inheriting its cached platform font choices.
export function referenceFonts(tmp) {
  const directory = path.resolve('classes/fonts');
  const xml = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const config = path.join(tmp,'fonts.conf');
  const families = {'sans-serif':'DejaVu Sans',serif:'DejaVu Serif',monospace:'DejaVu Sans Mono'};
  const aliases = Object.entries(families).map(([alias,family]) =>
    '<alias binding="strong"><family>'+alias+'</family><prefer><family>'+family+'</family></prefer></alias>');
  fs.writeFileSync(config,[
    '<?xml version="1.0"?>','<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">','<fontconfig>',
    '<dir>'+xml(directory)+'</dir>','<cachedir>'+xml(path.join(tmp,'cache'))+'</cachedir>',
    ...aliases,'</fontconfig>',''
  ].join('\n'));
  const files = fs.readdirSync(directory).filter(name => name.endsWith('.ttf')).sort();
  assert.equal(files.length,6);
  const snapshot = () => Object.fromEntries(files.map(name => [name,hash(fs.readFileSync(path.join(directory,name)))]));
  return {config,snapshot};
}

export async function runFileMatrix({prefix,cases,matched,skipped = 0,generator,headless = false,bundledFonts = false}) {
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
    const fonts = bundledFonts && referenceFonts(tmp);
    if (fonts) ledger.referenceFonts = fonts.snapshot();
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
          if (host==='native' && fonts) {
            options.environment = {...controlledEnvironment(),FONTCONFIG_FILE:fonts.config};
          }
          const result = host==='chromium'
            ? await browser.execute({classesPath:out,mainClass,timeoutMs:options.timeoutMs,
                ...(headless ? {javaRelease:release, unicodeRelease:release} : {})})
            : await runCommand(host==='native'?path.join(home,'bin/java'):process.execPath,[
              ...(host==='native'?['-XX:-UsePerfData','-Xverify:all',
                ...(fonts ? ['-Duser.home='+out] : []),...nativeOptions]:['--no-deprecation',runner,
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
    if (fonts) assert.deepEqual(ledger.referenceFonts,fonts.snapshot());
    assert.deepEqual(ledger.runtime,runtimeSnapshot(root,runner));
    ledger.browserIntegrity=browser.verifyIntegrity();
    save();
  } finally {
    await browser.close();
    fs.rmSync(tmp,{recursive:true,force:true});
  }
}
