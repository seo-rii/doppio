import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

const root=process.cwd(), runner=path.resolve('build/release-cli/console/runner.js');
const revision=()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=f=>JSON.parse(fs.readFileSync(f));
const marker=json('build/java-compatibility-toolchains/toolchains.json');
const lock=fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),sha(lock),[21,25]);
const temp=fs.mkdtempSync(path.resolve('build/jni-'));
const helper=path.join(temp,'jni-bridge'), library=path.join(temp,'libdoppio_test.so'), bad=path.join(temp,'bad.so');
const include=path.join(marker.toolchains.find(x=>x.feature===25).home,'include');
const cc=(...args)=>execFileSync(process.env.CC||'cc',['-Wall','-Werror','-O2','-I'+include,
  '-I'+path.join(include,'linux'),...args],{stdio:'inherit'});
const source='ci/library_probes/NativeProbe.c';
cc('native/jni_bridge.c','-lffi','-ldl','-pthread','-o',helper);
cc('-fPIC','-shared',source,'-o',library);
cc('-fPIC','-shared','-DBAD_VERSION',source,'-o',bad);
const nodeInclude=process.env.NODE_INCLUDE_DIR || path.resolve(path.dirname(process.execPath),'../include/node');
const binding=path.join(temp,'doppio.node'), shared=path.join(temp,'libshared.so');
cc('-fPIC','-shared','-I'+nodeInclude,'native/jni_node.c','-lffi','-ldl','-pthread','-o',binding);
cc('-fPIC','-shared','ci/library_probes/NativeSharing.c','-pthread','-o',shared);
const layouts=path.join(temp,'liblayouts.so');
cc('-fPIC','-shared','ci/library_probes/NativeLayouts.c','-o',layouts);
const hashFiles=()=>[helper,library,bad,binding,shared,layouts,'ci/library_probes/NativeLayouts.c','ci/ffi_host.cjs',
  'native/jni_node.c','native/ffi_binding.h',
  'ci/library_probes/NativeSharing.c','ci/jni_sharing_host.cjs','native/jni_bridge.c',source,'ci/jni_host.cjs'].map(f=>sha(fs.readFileSync(f)));
const ledger={commit:revision(),runtime:runtimeSnapshot(root,runner),files:hashFiles(),rows:[]};
const save=()=>fs.writeFileSync(path.join(temp,'results.json'),JSON.stringify(ledger,null,2)+'\n');
console.log(temp);
const denied='denied\ndenied\nnull\nnull\ndenied\ndenied\ndenied\n';
const timeoutMs=60000;
const browser=await createBrowserSession({repoRoot:root});
try {
  for (const {home,feature:release} of marker.toolchains) {
    const classesPath=path.join(temp,String(release));
    execFileSync(path.join(home,'bin/javac'),['--release',String(release),'-g','-encoding','UTF-8','-proc:none',
      '-d',classesPath,'ci/library_probes/NativeProbe.java','ci/library_probes/NativeSharing.java','ci/library_probes/NativeAccess.java',
      ...(release===25?['ci/library_probes/NativeForeign.java','ci/library_probes/NativeLayouts.java',
        'ci/library_probes/NativeSharedSegments.java']:[])]);
    const tree=treeDigest(classesPath);
    let reference;
    for (const [host,mode] of [['jdk','native'],['node','native'],['node','bound'],['node','denied'],['node','restricted'],
        ['node','bad-version'],['chromium','denied']]) {
      const result=host==='chromium' ? await browser.execute({
        classesPath,mainClass:'probes.NativeAccess',arguments:[mode,'/libdoppio_test.so'],javaRelease:release,timeoutMs
      }) : host==='jdk' ? await runCommand(path.join(home,'bin/java'),[
        '-Xverify:all','--enable-native-access=ALL-UNNAMED','-Djava.library.path='+temp,
        '-cp',classesPath,'probes.NativeProbe',library],{cwd:root,timeoutMs}) :
        await runCommand(process.execPath,['--no-deprecation','ci/jni_host.cjs',String(release),classesPath,
          mode==='bound'?binding:helper,mode==='bad-version'?bad:library,mode],{cwd:root,timeoutMs});
      ledger.rows.push({release,host,mode,tree,result});
      save();
      console.log(release,host,mode,result.status);
      assert.equal(result.status,'passed',result.stderr);
      assert.equal(result.exitCode,0);
      assert.equal(result.stderr,'');
      assert.deepEqual(result.browserErrors||[],[]);
      assert.equal(treeDigest(classesPath),tree);
      if (host==='jdk') {
        assert.match(result.stdout,/modified=true\|true/);
        assert.match(result.stdout,/metadata=127\ncallback=9007199254740997\|10/);
        assert.match(result.stdout,/define=named\|inferred\|duplicate/);
        assert.equal(result.stdout.trim().split('\n').length,14);
        reference=result.stdout;
      }
      const expected=mode==='native'||mode==='bound'?reference:mode==='denied'?denied:mode==='restricted'?'denied\n':'denied\ndenied\n';
      assert.equal(result.stdout,expected);
    }
    const sharing='native|direct|shared|alias|bulk\nguest|slice|int-view|heap-denied|reentrant\n'+
      'detach|pending|uncaught-handler|nested|reattach\n'+
      'pthread|4 callbacks|group|daemon|nested|detached|joined|unlocked\n';
    const sharedSegments='confined|segment|slice|int-view|alias\nshared|segment|slice|int-view|alias\n';
    const sharedRuns=[['jdk','sharing'],['node','sharing'],['node','helper']];
    if (release===25) sharedRuns.push(['jdk','segments'],['node','segments']);
    for (const [host,mode] of sharedRuns) {
      const result=host==='jdk' ? await runCommand(path.join(home,'bin/java'),[
        '-Xverify:all','--enable-native-access=ALL-UNNAMED','-Djava.library.path='+temp,
        '-cp',classesPath,mode==='segments'?'probes.NativeSharedSegments':'probes.NativeSharing'],{cwd:root,timeoutMs}) :
        await runCommand(process.execPath,['--no-deprecation','ci/jni_sharing_host.cjs',String(release),
          classesPath,mode==='helper'?helper:binding,shared,mode],{cwd:root,timeoutMs});
      ledger.rows.push({release,host,mode,tree,result});
      save();
      console.log(release,host,mode,result.status);
      assert.equal(result.status,'passed',result.stderr);
      assert.equal(result.exitCode,0);
      assert.equal(result.stderr,'');
      assert.equal(result.stdout,mode==='helper'?'isolated|no-address|no-attach|alive\n':
          mode==='segments'?sharedSegments:sharing);
      assert.equal(treeDigest(classesPath),tree);
    }
    if (release===25) {
      const output=[
        'struct|argument|return|padding|allocator|errno','nested|unbound|union|array',
        'union|narrow-member|struct|array|mixed-registers','descriptor|carriers|invalid',
        'pointer|interior|alias|null','critical|heap|alias|long|direct','heap-struct|by-value',
        'variadic|promoted','reject-throwing','upcall|nested-native|callback',
        'callback|pointer-args|pointer-result|alias','callback|struct|nested|register-and-memory',
        'struct|pointer-fields|interior|alias|null','callback|nested-pointer-fields|alias|null','closed',''
      ].join('\n');
      for (const [host,mode] of [['jdk','layouts'],['node','layouts'],['node','restricted-layouts']]) {
        const result=host==='jdk' ? await runCommand(path.join(home,'bin/java'),[
          '-Xverify:all','--enable-native-access=ALL-UNNAMED','-cp',classesPath,'probes.NativeLayouts',layouts],
          {cwd:root,timeoutMs}) : await runCommand(process.execPath,['--no-deprecation','ci/ffi_host.cjs',
          classesPath,binding,layouts,mode==='layouts'?'reference':'restricted'],{cwd:root,timeoutMs});
        ledger.rows.push({release,host,mode,tree,result});
        save();
        console.log(release,host,mode,result.status);
        assert.equal(result.status,'passed',result.stderr);
        assert.equal(result.exitCode,0);
        assert.equal(result.stderr,'');
        assert.equal(result.stdout,mode==='layouts'?output:'mismatch\nraw-denied\nnumeric-overwrite-denied\nstruct-pointer-denied\ncallback-input-denied\ncallback-output-denied\n');
        assert.equal(treeDigest(classesPath),tree);
      }
      const mainClass='probes.NativeForeign';
      const expected='wide=9007199254740991\nreal=-0.0|-3.125\nshort=-39\nerrno=123\nshared=123\nclosed\n';
      for (const [host,mode] of [['jdk','scalar'],['node','scalar'],['node','scalar-restricted'],
          ['node','scalar-denied'],['chromium','scalar-denied']]) {
        const result=host==='chromium' ? await browser.execute({
          classesPath,mainClass,arguments:['/libdoppio_test.so','denied'],javaRelease:release,timeoutMs
        }) : host==='jdk' ? await runCommand(path.join(home,'bin/java'),[
          '-Xverify:all','--enable-native-access=ALL-UNNAMED','-cp',classesPath,mainClass,library],
          {cwd:root,timeoutMs}) : await runCommand(process.execPath,['--no-deprecation','ci/jni_host.cjs',
          String(release),classesPath,helper,library,mode],{cwd:root,timeoutMs});
        ledger.rows.push({release,host,mode,tree,result});
        save();
        console.log(release,host,mode,result.status);
        assert.equal(result.status,'passed',result.stderr);
        assert.equal(result.exitCode,0);
        assert.equal(result.stderr,'');
        assert.deepEqual(result.browserErrors||[],[]);
        assert.equal(treeDigest(classesPath),tree);
        assert.equal(result.stdout,mode==='scalar'?expected:'denied\n');
      }
    }
  }
  ledger.browserIntegrity=await browser.verifyIntegrity();
  assert.equal(revision(),ledger.commit);
  assert.deepEqual(hashFiles(),ledger.files);
  assert.deepEqual(runtimeSnapshot(root,runner),ledger.runtime);
  ledger.status='passed';
  save();
} finally {
  await browser.close();
}
