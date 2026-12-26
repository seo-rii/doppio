import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {readStructureLayout} from './java_class_structure_test.mjs';
import {runCommand, runtimeSnapshot, inspectClassFiles, validateToolchains} from './run_java_compatibility.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {createBrowserSession} from './java_compatibility_browser.mjs';

const file = fileURLToPath(import.meta.url), root = path.resolve(path.dirname(file),'..');
const local = name => path.join(root,name);
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = file => sha(fs.readFileSync(file));
const prefix = 'java.lang.classfile.';
const runner = local('build/release-cli/console/runner.js');
const main = 'classes.modern_test.ClassFileSealingRegression';
const template = local('ci/ClassFileSealingRegression.java.in');
const byName = (a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
const hosts = ['native','node','chromium'];
const openClasses = new Set([prefix+'CustomAttribute',prefix+'constantpool.ConstantPoolException']);
const productTypes = ['ClassFile','ClassFile$AttributeMapperOption','ClassFile$ClassHierarchyResolverOption',
  'constantpool.ConstantPoolBuilder','constantpool.Utf8Entry','constantpool.ClassEntry','constantpool.StringEntry',
  'constantpool.IntegerEntry','Interfaces','Superclass','instruction.NopInstruction','instruction.InvokeDynamicInstruction',
  'attribute.SourceFileAttribute','ClassModel','AccessFlags','FieldModel','MethodModel','CodeModel'].map(n=>prefix+n);

function unit(bytes) {
  const l = readStructureLayout(bytes);
  function name(index) {
    const entry = l.pool[index];
    assert.equal(entry?.tag,7);
    assert.equal(l.pool[entry.first]?.tag,1);
    return l.pool[entry.first].value.replaceAll('/','.');
  }
  const ref = offset => name(bytes.readUInt16BE(offset));
  const parents = Array.from({length:l.interfaceCount},(_,i)=>ref(l.interfacesOffset+2*i));
  if (bytes.readUInt16BE(l.superClassOffset)) parents.push(ref(l.superClassOffset));
  const attrs = l.attributes.entries.filter(a=>a.name==='PermittedSubclasses');
  assert.ok(attrs.length<=1,'Duplicate PermittedSubclasses');
  let permits = null;
  if (attrs.length) {
    const {body,length} = attrs[0], count = bytes.readUInt16BE(body);
    assert.ok(count>0 && length===2+2*count);
    permits = Array.from({length:count},(_,i)=>ref(body+2+2*i)).sort();
    assert.equal(new Set(permits).size,count,'Duplicate permitted child');
  }
  const api = (members, mask) => members.entries.filter(m=>m.flags&1)
    .map(m=>[m.name,m.descriptor,m.flags & mask].join(' ')).sort();
  return {name:name(l.thisClass), version:bytes.readUInt32BE(4), flags:l.flags, parents, permits,
    methods:api(l.methods,1|8|16|64|128|1024|4096), fields:api(l.fields,1|8|16|64|128|4096|16384), sha256:sha(bytes)};
}

export function readSealingGraph(directory) {
  const graph = new Map();
  for (const relative of fs.readdirSync(directory,{recursive:true}).sort()) {
    const filename = path.join(directory,relative), stat = fs.lstatSync(filename);
    assert.ok(!stat.isSymbolicLink());
    if (stat.isDirectory() || !relative.endsWith('.class')) continue;
    assert.ok(stat.isFile());
    const type = unit(fs.readFileSync(filename));
    assert.equal(type.name,relative.slice(0,-6).split(path.sep).join('.'));
    assert.ok(!graph.has(type.name));
    graph.set(type.name,type);
  }
  return graph;
}

const publicTypes = graph => [...graph.values()].filter(t=>t.name.startsWith(prefix) && (t.flags&1)).sort(byName);

/** Public edges are fixed by the SDK. Internal edges must equal the reverse
 * direct-parent relation in each implementation, including every intermediate seal. */
export function checkSealingGraph(reference,graph,{native=false}={}) {
  const exported = publicTypes(reference), types = publicTypes(graph);
  assert.equal(exported.length,220);
  const names = exported.map(t=>t.name), visible = name=>names.includes(name);
  assert.deepEqual(types.map(t=>t.name),names,'Exact exported types, without public helper leakage');
  const actual = new Map();
  for (const child of graph.values()) for (const name of child.parents) {
    if (!actual.has(name)) actual.set(name,[]);
    actual.get(name).push(child.name);
  }
  let edges=0, publicEdges=0;
  const closed = new Set();
  for (const expected of exported) {
    const type = graph.get(expected.name);
    assert.equal(type.version,native ? 69 : 61,type.name);
    assert.equal(type.flags,expected.flags,type.name);
    for (const key of ['parents','methods','fields'])
      assert.deepEqual(type[key],expected[key],type.name+' '+key);
    assert.equal(!!type.permits,!!expected.permits,type.name+' sealing');
    if (type.permits) {
      assert.ok(type.flags&512,type.name);
      const publicChildren = type.permits.filter(visible);
      assert.deepEqual(publicChildren,expected.permits.filter(visible),type.name+' public permits');
      closed.add(type.name);
      edges += type.permits.length;
      publicEdges += publicChildren.length;
    }
  }
  assert.equal(closed.size,195);
  assert.equal(publicEdges,241);
  assert.equal(edges,native ? 481 : 428);
  assert.equal(types.filter(t=>(t.flags&512) && !t.permits).length,6);
  for (const name of closed) {
    const owner = graph.get(name);
    assert.ok(owner.permits.length && !(owner.flags&16),name+' nonempty seal');
    assert.deepEqual(owner.permits,(actual.get(name)||[]).sort(),name+' declared vs actual direct children');
    for (const child of owner.permits) {
      const target = graph.get(child);
      assert.ok(target,child+' missing from implementing archive');
      if (visible(child)) continue;
      assert.equal(target.version,native ? 69 : 61,child);
      // Some stock intermediary implementations leave an internal grandchild open.
      // Doppio's private hierarchy is fully closed, including those descendants.
      if (!native || visible(name))
        assert.ok((target.flags&16) || target.permits,child+' open internal implementation');
      if (target.permits) closed.add(child);
    }
  }
  return {types:types.length,sealed:195,edges,publicEdges,internalSeals:closed.size-195,
    closure:[...closed].sort().map(name=>[name,graph.get(name).permits])};
}

export function checkSealingOutput(stdout,graph) {
  const lines = stdout.replaceAll('\r\n','\n').split('\n');
  const types = publicTypes(graph);
  let index=0, edges=0;
  for (const t of types) {
    const action = t.permits ? 'blocked' : (t.flags&512) || openClasses.has(t.name) ? 'allowed' : 'skip';
    assert.equal(lines[index++],['SEAL',t.name,!!t.permits,action,(t.permits||[]).join(',')].join('|'),t.name);
    edges += t.permits?.length || 0;
  }
  const products = [];
  for (const type of productTypes) {
    const [kind,owner,name,...extra] = lines[index++].split('|');
    assert.deepEqual([kind,owner,...extra],['PRODUCT',type]);
    assert.ok(graph.has(name) && !(graph.get(name).flags & (512|1024)),type+' concrete product');
    const ancestry = new Set([name]);
    for (const entry of ancestry)
      for (const parent of graph.get(entry)?.parents || []) ancestry.add(parent);
    assert.ok(graph.get(type).permits.some(child=>ancestry.has(child)),type+' permitted product ancestry');
    products.push({type,name});
  }
  assert.deepEqual(lines.slice(index),['SEALING_OK|types=220|sealed=195|edges='+edges+
    '|blocked=195|allowed=8|factories=18','']);
  return products;
}

const sourceName = t => t.name.replaceAll('$','.');
function consumers(types) {
  return types.filter(t=>t.flags&512).map((t,i)=>'interface Child'+i+' extends '+sourceName(t)+' {}').join('\n')+'\n';
}
export function checkSealingDiagnostics(result,types,patch) {
  assert.equal(result.exitCode,1);
  assert.equal(result.status,'failed');
  assert.equal(result.stdout,'');
  assert.equal(result.signal,null);
  assert.equal(result.error,null);
  assert.equal(result.timedOut,false);
  assert.equal(result.outputLimitExceeded,false);
  const lines = result.stderr.replaceAll('\r\n','\n').split('\n');
  const interfaces = types.filter(t=>t.flags&512);
  assert.equal(interfaces.length,201);
  const expected = interfaces.flatMap((t,i)=>t.permits ?
    ['Consumer.java:'+(i+1)+':1: compiler.err.cant.inherit.from.sealed: '+sourceName(t)] : []);
  assert.equal(expected.length,195);
  if (patch) for (const t of interfaces) {
    const filename = path.join(patch,t.name.replaceAll('.','/')+'.class');
    assert.ok(lines.includes('[loading '+filename+']'),'javac did not read the patched '+t.name);
  }
  const verbose = /^\[(?:parsing |loading |search path for |checking |total ).+\]$/;
  assert.deepEqual(lines.filter(line=>!patch || !verbose.test(line)),[...expected,'195 errors','']);
}

function sdk25() {
  const lockFile = local('ci/java_compatibility_toolchains.lock.json');
  const lock = JSON.parse(fs.readFileSync(lockFile));
  const marker = JSON.parse(fs.readFileSync(local('build/java-compatibility-toolchains/toolchains.json')));
  validateToolchains(marker,lock,hash(lockFile),[21,25]);
  const jdk = marker.toolchains.find(item=>item.feature===25);
  assert.equal(treeDigest(jdk.home),lock.toolchains.find(t=>t.feature===25).treeSha256);
  return jdk;
}

function cleanHead() {
  const git = (...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',timeout:10000}).trim();
  assert.equal(git('status','--porcelain=v1','--untracked-files=no'),'','Tracked checkout changed');
  return git('rev-parse','--verify','HEAD');
}
function inputs(home) {
  const jmod = path.join(home,'jmods/java.base.jmod');
  const jar = local('vendor/java_home/lib/doppio.jar');
  const cliJar = local('build/release-cli/vendor/java_home/lib/doppio.jar');
  assert.equal(hash(jar),hash(cliJar),'CLI and Chromium need identical runtime class definitions');
  const files = [file,template,process.execPath,jmod,jar,cliJar,...[
    'ci/java_classfile_sealing_contract_test.mjs','ci/java_compatibility_toolchains.lock.json',
    'build/java-compatibility-toolchains/toolchains.json','ci/run_java_compatibility.mjs',
    'ci/java_compatibility_browser.mjs','ci/java_class_structure_test.mjs','ci/prepare_java_compatibility_toolchains.mjs',
    'tasks/modern_java.ts','ci/compile_classfile_metadata.cjs','package.json','yarn.lock','.github/workflows/modern-java.yml'
  ].map(local)];
  return {commit:cleanHead(),files:files.map(path=>({path,sha256:hash(path)})),runtime:runtimeSnapshot(root,runner)};
}

function assertSuccess(result,command,cwd,timeoutMs) {
  assert.deepEqual(result.command,command);
  assert.equal(result.cwd,cwd);
  assert.equal(result.timeoutMs,timeoutMs);
  assert.equal(result.status,'passed',result.stderr || result.error || result.status);
  assert.equal(result.exitCode,0);
  assert.equal(result.error,null);
  assert.equal(result.signal,null);
  assert.equal(result.timedOut,false);
  assert.equal(result.outputLimitExceeded,false);
  assert.equal(result.stderr,'');
  if (command[0]==='chromium') assert.deepEqual(result.browserErrors,[]);
}

async function execute(ledger,checkpoint) {
  const jdk = ledger.toolchain = sdk25(), home = jdk.home;
  const tool = name => path.join(home,'bin',name);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-sealing-'));
  let browser;
  try {
    ledger.inputs = inputs(home);
    const folder = name => {
      const dir = path.join(scratch,name);
      fs.mkdirSync(dir);
      return dir;
    };
    const empty = folder('empty'), stock = folder('stock'), patch = folder('candidate'), output = folder('classes');
    async function run(label,command,cwd=scratch,rejections=false) {
      const result = await runCommand(command[0],command.slice(1),{cwd,timeoutMs:60000});
      ledger.operations.push({label,result});
      if (!rejections) {
        assertSuccess(result,command,cwd,60000);
        assert.equal(result.stdout,'');
      }
      return result;
    }
    const jmod = path.join(home,'jmods/java.base.jmod'), jar = local('vendor/java_home/lib/doppio.jar');
    await run('stock Java 25 definitions',[tool('jar'),'--extract','--file',jmod,
      'classes/java/lang/classfile/','classes/jdk/internal/classfile/'],stock);
    await run('production guest definitions',[tool('jar'),'--extract','--file',jar],patch);
    const native = readSealingGraph(path.join(stock,'classes')), guest = readSealingGraph(patch);
    const compiled = readSealingGraph(local('classes/modern_classlib/out'));
    const apiHashes = graph => [...graph.values()].filter(t=>t.name.startsWith(prefix) ||
      t.name.startsWith('jdk.internal.doppio.classfile.')).sort(byName).map(t=>[t.name,t.sha256]);
    assert.deepEqual(apiHashes(guest),apiHashes(compiled),'Production JAR must contain the complete compiled facade');
    ledger.graphs = {native:checkSealingGraph(native,native,{native:true}),guest:checkSealingGraph(native,guest)};
    ledger.classDigests = {native:[...native.values()].sort(byName).map(t=>[t.name,t.sha256]),guest:apiHashes(guest)};
    const types = publicTypes(native);
    const javac = [tool('javac'),'-J-XX:-UsePerfData','--release','25','-encoding','UTF-8','-proc:none',
      '-sourcepath',empty,'-classpath',empty,'-g','-parameters'];
    const negative = path.join(scratch,'Consumer.java'), positive = path.join(scratch,'OpenControls.java');
    fs.writeFileSync(negative,consumers(types));
    fs.writeFileSync(positive,consumers(types.filter(t=>!t.permits))+
      'abstract class Custom<T extends java.lang.classfile.CustomAttribute<T>> extends java.lang.classfile.CustomAttribute<T> {\n'+
      '  Custom(java.lang.classfile.AttributeMapper<T> mapper) { super(mapper); }\n}\n'+
      'class PoolError extends java.lang.classfile.constantpool.ConstantPoolException {}\n');
    ledger.consumers = {negative:hash(negative),positive:hash(positive)};
    for (const [label,dir] of [['native',null],['patched',patch]]) {
      const extra = dir ? ['--patch-module','java.base='+dir] : [];
      const target = folder(label+'-positive');
      await run(label+' open consumers',[...javac,...extra,'-d',target,positive]);
      assert.deepEqual(fs.readdirSync(target).sort(),
        ['Child0','Child1','Child2','Child3','Child4','Child5','Custom','PoolError'].map(s=>s+'.class'));
      const result = await run(label+' sealed consumers',[...javac,...extra,'-Xmaxerrs','500','-XDrawDiagnostics',
        ...(dir ? ['-verbose'] : []),'-d',folder(label+'-negative'),negative],scratch,true);
      checkSealingDiagnostics(result,types,dir);
    }
    const source = path.join(scratch,'ClassFileSealingRegression.java');
    const names = types.map(t=>JSON.stringify(t.name)).join(',\n    ');
    const text = fs.readFileSync(template,'utf8');
    assert.equal(text.split('// PUBLIC_NAMES').length,2);
    fs.writeFileSync(source,text.replace('// PUBLIC_NAMES',()=>names));
    ledger.driverSource = hash(source);
    await run('unchanged host driver',[...javac,'-d',output,source]);
    const inspect = ()=>inspectClassFiles(output,25,main);
    ledger.classes = inspect();
    // Untouched stock javac 25.0.3.9.1 output, including the loader's real defineClass call.
    assert.deepEqual(ledger.classes.map(t=>[t.path,t.sha256]),[
      ['classes/modern_test/ClassFileSealingRegression$Loader.class','a2c2ec62432d9ac545ef00de35b1975a031e2c3cf3ab20d416562dbdfd6f0a15'],
      ['classes/modern_test/ClassFileSealingRegression.class','62b082d2c0524a0c67dad4964607fa3837f1be340e1014c78fa46fc73153c0d5']
    ]);
    browser = await createBrowserSession({repoRoot:root});
    ledger.browserProvenance = browser.provenance;
    const unchanged = ()=>{
      assert.deepEqual(inspect(),ledger.classes);
      assert.deepEqual({negative:hash(negative),positive:hash(positive)},ledger.consumers);
      assert.equal(hash(source),ledger.driverSource);
      assert.deepEqual(inputs(home),ledger.inputs);
      ledger.browserIntegrity = browser.verifyIntegrity();
    };
    for (const cell of ledger.executions) {
      unchanged();
      cell.status='running';
      checkpoint();
      try {
        const host = cell.host, timeoutMs = host==='native' ? 30000 : 60000;
        const command = host==='native' ? [tool('java'),'-XX:-UsePerfData','-Xverify:all','-cp',output,main] :
          host==='node' ? [process.execPath,'--no-deprecation',runner,'-cp',output,main] :
          ['chromium','Doppio.VM.CLI','-cp','/classes',main];
        const cwd = host==='chromium' ? '/work' : scratch;
        cell.result = host==='chromium' ? await browser.execute({classesPath:output,mainClass:main,timeoutMs}) :
          await runCommand(command[0],command.slice(1),{cwd,timeoutMs});
        assertSuccess(cell.result,command,cwd,timeoutMs);
        cell.products = checkSealingOutput(cell.result.stdout,host==='native' ? native : guest);
        cell.status='passed';
      } catch (error) {
        cell.status='failed'; cell.error=error.stack;
      }
      checkpoint();
      unchanged();
    }
    assert.deepEqual(ledger.executions.map(cell=>cell.status),['passed','passed','passed']);
    assert.deepEqual(ledger.executions[1].products,ledger.executions[2].products);
    assert.deepEqual(sdk25(),jdk);
  } finally {
    try { await browser?.close(); }
    finally { fs.rmSync(scratch,{recursive:true,force:true}); }
  }
}

if (process.argv[1] && path.resolve(process.argv[1])===file) {
  assert.deepEqual(process.argv.slice(2),['--browser']);
  const destination = local('build/java-classfile-sealing-results.json');
  assert.ok(fs.lstatSync(path.dirname(destination)).isDirectory());
  if (fs.existsSync(destination)) {
    const stat = fs.lstatSync(destination);
    assert.ok(stat.isFile() && stat.nlink===1);
    assert.equal(JSON.parse(fs.readFileSync(destination)).phaseId,'C7e3');
  }
  const ledger = {schemaVersion:1,phaseId:'C7e3',officialGate:true,release:25,completeJavaSe:false,completeClassFileApi:false,
    status:'running',startedAt:new Date().toISOString(),operations:[],executions:hosts.map(host=>({host,status:'not-run'}))};
  function checkpoint() {
    const staged = destination+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(staged,JSON.stringify(ledger,null,2)+'\n',{flag:'wx',mode:0o600});
    fs.renameSync(staged,destination);
  }
  checkpoint();
  try { await execute(ledger,checkpoint); ledger.status='passed'; }
  catch (error) { ledger.status='failed'; ledger.error=error.stack; process.exitCode=1; console.error(error); }
  finally { ledger.finishedAt=new Date().toISOString(); checkpoint(); }
}
