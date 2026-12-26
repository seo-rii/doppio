import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {before,test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {readSealingGraph,checkSealingGraph,checkSealingDiagnostics,checkSealingOutput} from './java_classfile_sealing_test.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const prefix = 'java.lang.classfile.';
let reference, guest, types;
before(()=>{
  const marker = JSON.parse(fs.readFileSync(path.join(root,'build/java-compatibility-toolchains/toolchains.json')));
  const home = marker.toolchains.find(t=>t.feature===25).home;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-seal-contract-'));
  try {
    execFileSync(path.join(home,'bin/jar'),['--extract','--file',path.join(home,'jmods/java.base.jmod'),
      'classes/java/lang/classfile/','classes/jdk/internal/classfile/'],{cwd:dir,timeout:60000});
    reference = readSealingGraph(path.join(dir,'classes'));
    guest = readSealingGraph(path.join(root,'classes/modern_classlib/out'));
    types = [...reference.values()].filter(t=>t.name.startsWith(prefix) && (t.flags&1))
      .sort((a,b)=>a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
});

test('reference and actual guest have identical public parents, members and exported permits',()=>{
  const stock = checkSealingGraph(reference,reference,{native:true});
  const own = checkSealingGraph(reference,guest);
  assert.deepEqual([own.types,own.sealed,own.publicEdges,own.edges,own.internalSeals],[220,195,241,428,18]);
  assert.deepEqual([stock.types,stock.sealed,stock.publicEdges,stock.edges],[220,195,241,481]);
});

function reject(change) {
  const changed = structuredClone(guest);
  change(changed);
  assert.throws(()=>checkSealingGraph(reference,changed),assert.AssertionError);
}
test('reject changed sealing, method shape, stale class version and public helper leaks',()=>{
  const owner = prefix+'ClassFile';
  reject(graph=>{graph.get(owner).permits=null;});
  reject(graph=>{graph.get(owner).version=53;});
  reject(graph=>{graph.get(owner).methods.pop();});
  reject(graph=>{graph.get(prefix+'AttributeMapper').permits=[owner];});
  reject(graph=>{graph.set(prefix+'Extra',{...graph.get(owner),name:prefix+'Extra'});});
});
test('closed internal children must be real listed derivations, including nested seals',()=>{
  const internal = [...guest.values()].find(t=>t.name.startsWith('jdk.internal.doppio.classfile.') && t.permits);
  assert.ok(internal);
  const owner = prefix+'ClassFile', child = guest.get(owner).permits[0];
  assert.ok(guest.get(child).flags & 16);
  reject(graph=>{graph.delete(child);});
  reject(graph=>{graph.get(child).parents=[];});
  reject(graph=>{graph.get(child).flags&=~16;});
  reject(graph=>{graph.get(internal.name).permits.pop();});
  reject(graph=>{graph.set('Unlisted',{...graph.get(child),name:'Unlisted'});});
});
test('a javac exit alone cannot satisfy the source test or substitute platform classes',()=>{
  const interfaces = types.filter(t=>t.flags&512);
  const diagnostics = interfaces.flatMap((t,i)=>t.permits ? [
    'Consumer.java:'+(i+1)+':1: compiler.err.cant.inherit.from.sealed: '+t.name.replaceAll('$','.')
  ] : []);
  const result = {status:'failed',exitCode:1,error:null,signal:null,timedOut:false,outputLimitExceeded:false,
    stdout:'',stderr:[...diagnostics,'195 errors',''].join('\n')};
  checkSealingDiagnostics(result,types,null);
  for (const mutation of [{timedOut:true},{exitCode:0},{stderr:result.stderr.replace('Consumer.java:1:','Consumer.java:2:')},
    {stderr:result.stderr.replace('cant.inherit.from.sealed','cant.resolve')},{stderr:result.stderr+'warning\n'},
    {stderr:'[warning] unexpected host message\n'+result.stderr}])
    assert.throws(()=>checkSealingDiagnostics({...result,...mutation},types,null));
  assert.throws(()=>checkSealingDiagnostics(result,types,'/missing/patch'));
});
test('a summary, forged open extension or omitted permitted class fails reflection replay',()=>{
  const first = types[0];
  assert.ok(first.permits);
  const summary = 'SEALING_OK|types=220|sealed=195|edges=428|blocked=195|allowed=8|factories=18\n';
  for (const line of ['', 'SEAL|'+first.name+'|false|allowed|\n', 'SEAL|'+first.name+'|true|blocked|\n'])
    assert.throws(()=>checkSealingOutput(line+summary,guest),error=>error instanceof assert.AssertionError &&
      error.message.includes(first.name));
});
