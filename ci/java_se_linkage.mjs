import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync, gunzipSync} from 'node:zlib';
import {JAVA_SE_MODULES} from './check_java_se_api_census.mjs';
import {readStructureLayout} from './java_class_structure_test.mjs';
import {projectCensus} from './java_se_api_projection.mjs';
import {runtimeSnapshot, validateToolchains} from './run_java_compatibility.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const runtime = path.join(root, 'build/release-cli');
const work = path.join(root, 'build/java-se-linkage');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const file = name => fs.readFileSync(path.join(root, name));
const json = name => JSON.parse(file(name));
const revision = () => execFileSync('git', ['rev-parse', 'HEAD'], {cwd:root, encoding:'utf8'}).trim();
const PUBLIC = 1, PRIVATE = 2, PROTECTED = 4, STATIC = 8, FINAL = 16;
const INTERFACE = 0x200, ABSTRACT = 0x400, ANNOTATION = 0x2000, ENUM = 0x4000;
const typeKind = (flags, record) => flags & ANNOTATION ? 'ANNOTATION_TYPE' :
  flags & INTERFACE ? 'INTERFACE' : flags & ENUM ? 'ENUM' : record ? 'RECORD' : 'CLASS';

// Read declarations after the same bootstrap transformations used by the VM.
// In particular, nested visibility/static bits belong to InnerClasses.
export function readClass(bytes, name) {
  const cls = readStructureLayout(bytes);
  const u2 = at => bytes.readUInt16BE(at);
  const ref = index => index ? cls.pool[cls.pool[index].first].value : null;
  assert.equal(ref(cls.thisClass), name);
  let flags = cls.flags;
  const attributes = cls.attributes.entries;
  const inner = attributes.find(a => a.name === 'InnerClasses');
  if (inner) {
    const count = u2(inner.body);
    assert.equal(inner.length, 2 + 8 * count);
    for (let i = 0; i < count; i++) {
      const at = inner.body + 2 + 8 * i;
      if (ref(u2(at)) === name) flags = u2(at + 6);
    }
  }
  const members = new Map();
  for (const [kind, list] of [['field', cls.fields.entries], ['method', cls.methods.entries]]) {
    for (const member of list) {
      const key = kind + ':' + member.name;
      if (!members.has(key)) members.set(key, new Map());
      const variants = members.get(key);
      assert.ok(!variants.has(member.descriptor), 'Duplicate member ' + name + '.' + key);
      variants.set(member.descriptor, member.flags);
    }
  }
  return {
    name, flags, members, kind:typeKind(flags, attributes.some(a => a.name === 'Record')),
    parent:ref(u2(cls.superClassOffset)),
    interfaces:Array.from({length:cls.interfaceCount}, (_, i) => ref(u2(cls.interfacesOffset + 2 * i))),
  };
}

async function bootstrap(feature) {
  const require = createRequire(import.meta.url);
  const JVM = require(path.join(runtime,'src/jvm.js')).default;
  const {applyModernBootstrapOverlays} = require(path.join(runtime,'src/ClassLoader.js'));
  const {ClasspathFactory} = require(path.join(runtime,'src/classpath.js'));
  const {TriState} = require(path.join(runtime,'src/enums.js'));
  const {bootstrapClasspath, javaHomePath} = JVM.getDefaultOptions(runtime);
  const items = await new Promise(resolve => ClasspathFactory(javaHomePath, bootstrapClasspath, resolve));
  items.reverse();
  // Search in BootstrapClassLoader order. Indexed archives defer loading
  // until first access, so a synchronous read alone can miss an entire JAR.
  async function load(name) {
    for (const item of items) {
      const state = item.hasClass(name);
      if (state === TriState.FALSE) continue;
      const data = await new Promise(resolve => item.loadClass(name, (error, bytes) => resolve(error ? null : bytes)));
      if (data) return readClass(Buffer.from(applyModernBootstrapOverlays('L' + name + ';', data, feature, feature)), name);
      assert.notEqual(state, TriState.TRUE, 'Unreadable indexed entry ' + name);
    }
    return null;
  }
  const classes = new Map();
  async function include(name) {
    if (!name || classes.has(name)) return;
    const cls = await load(name);
    classes.set(name, cls);
    if (!cls) return;
    await include(cls.parent);
    for (const itf of cls.interfaces) await include(itf);
  }
  return {classes, include};
}

function flagDifference(flags, expected, type) {
  const mods = new Set(expected.split(','));
  if (mods.has('PUBLIC') && !(flags & PUBLIC) ||
      mods.has('PROTECTED') && !(flags & (PUBLIC | PROTECTED))) return 'visibility';
  if (mods.has('STATIC') !== Boolean(flags & STATIC)) return 'static';
  if (!mods.has('FINAL') && (flags & FINAL)) return 'added-final';
  if (!mods.has('ABSTRACT') && (flags & ABSTRACT)) return 'added-abstract';
  if (!type && mods.has('FINAL') && !(flags & FINAL)) return 'removed-final';
  return null;
}

// This is a conservative declaration search, not VM method resolution.
// A matching descriptor is never counted as behavioral verification.
export function assess(classes, unit, target, reference) {
  const {binary, descriptor} = target;
  const cls = classes.get(binary);
  if (!cls) return {state:'missing-type'};
  const [, kind, name, , expected] = unit.declaration;
  if (unit.kind === 'type') {
    if (cls.kind !== kind) return {state:'type-kind', actual:cls.kind};
    return {state:flagDifference(cls.flags, name, true) || 'shape-present'};
  }
  const field = kind === 'FIELD' || kind === 'ENUM_CONSTANT';
  const key = (field ? 'field:' : 'method:') + name;
  const seen = new Set();
  let incomplete = false, variants = false;
  function lookup(owner) {
    if (!owner || seen.has(owner)) return null;
    seen.add(owner);
    const type = classes.get(owner);
    if (!type) { incomplete = true; return null; }
    const members = type.members.get(key);
    if (members) {
      variants = true;
      const flags = members.get(descriptor);
      const inheritedStatic = !field && (flags & STATIC) && (type.flags & INTERFACE);
      if (flags !== undefined && (owner === binary || (!(flags & PRIVATE) && !inheritedStatic))) {
        return {foundOn:owner, state:flagDifference(flags, expected, false) || 'shape-present'};
      }
    }
    if (kind === 'CONSTRUCTOR') return null;
    // Fields search superinterfaces before the superclass. Methods first
    // inspect the class chain, then its implemented interfaces.
    if (!field && type.parent) {
      const found = lookup(type.parent);
      if (found) return found;
    }
    for (const itf of type.interfaces) {
      const found = lookup(itf);
      if (found) return found;
    }
    return field ? lookup(type.parent) : null;
  }
  const match = lookup(binary);
  // javac can report several distinct inherited views of one descriptor.
  // A less visible field may shadow the inherited field, or a final class
  // implementation may satisfy a non-final interface method. Check BOTH
  // declarations before accepting this: the inherited owner must still be
  // reachable with the requested flags, and the intervening declaration
  // must resolve identically in the pinned native image.
  if (reference && match && target.owner !== binary && match.foundOn !== target.owner &&
      (match.state === 'visibility' || match.state === 'added-final')) {
    const native = assess(reference, unit, target);
    const flags = (image, owner) => image.get(owner)?.members.get(key)?.get(descriptor);
    const declared = flags(classes, target.owner);
    const reachable = new Set();
    function reaches(name) {
      if (!name || reachable.has(name)) return false;
      if (name === target.owner) return true;
      reachable.add(name);
      const type = classes.get(name);
      return !!type && (reaches(type.parent) || type.interfaces.some(reaches));
    }
    if (native.foundOn === match.foundOn && native.state === match.state &&
        flags(classes, match.foundOn) === flags(reference, native.foundOn) &&
        declared !== undefined && declared === flags(reference, target.owner) &&
        !flagDifference(declared, expected, false) && reaches(binary)) {
      return {state:'shape-present', foundOn:target.owner, nativeShadow:match.foundOn};
    }
  }
  return match || {state:incomplete ? 'incomplete-hierarchy' :
    variants ? 'descriptor-mismatch' : 'missing-member'};
}

export function indexDescriptors(text) {
  const rows = new Map();
  assert.ok(text.endsWith('\n'));
  for (const line of text.slice(0, -1).split('\n')) {
    const parts = line.split('\t');
    const [key, binary, owner, descriptor] = parts;
    assert.equal(parts.length, 4);
    assert.ok(binary && owner && descriptor && !rows.has(key), 'Invalid or duplicate JVM descriptor ' + key);
    rows.set(key, {binary, owner, descriptor});
  }
  return rows;
}

export function checkEdition(source, descriptors, baseline, rules) {
  const release = baseline.feature;
  assert.equal(hash(source), baseline.sha256, 'The API source must match the locked census');
  const rows = indexDescriptors(descriptors);
  const units = [];
  const projection = projectCensus(source, release, rules, JAVA_SE_MODULES, {
    onRecord(unit) {
      if (unit.kind !== 'type' && unit.kind !== 'member') return;
      const target = rows.get(unit.id);
      assert.ok(target, 'Unresolved binary identity ' + unit.id);
      rows.delete(unit.id);
      if (unit.classification === 'Java-SE-exported-API') {
        const {id, kind, module, ownerPackage, declaration} = unit;
        units.push({id, kind, module, ownerPackage, declaration, target});
      }
    }
  });
  assert.equal(rows.size, 0, 'Extra binary identities');
  assert.deepEqual(projection, baseline.projection);
  assert.equal(units.length, baseline.projection.byClassification['Java-SE-exported-API']);
  return units;
}

// Digest specific missing API identities and their failure modes. Plain counts
// would silently allow the loss of a method when another was implemented.
export function fingerprint(rows) {
  const gaps = rows.filter(row => row.state !== 'shape-present')
    .map(({id,descriptor,state}) => JSON.stringify([id,descriptor,state])).sort();
  return hash(gaps.join('\n')+'\n');
}

export function summarize(edition, units, classes, emit, reference) {
  const count = () => ({types:{}, declared:{}, inherited:{}});
  const totals = count();
  const modules = Object.fromEntries(JAVA_SE_MODULES.map(name => [name, count()]));
  for (const unit of units) {
    const {id, target, module, ownerPackage} = unit;
    const group = unit.kind === 'type' ? 'types' :
      target.binary === target.owner ? 'declared' : 'inherited';
    const result = assess(classes, unit, target, reference);
    for (const bucket of [totals[group], modules[module][group]]) {
      bucket[result.state] = (bucket[result.state] || 0) + 1;
    }
    emit({edition, id, module, ownerPackage, group, ...target, ...result});
  }
  return {edition, rows:units.length, totals, modules};
}

function nativeViews(toolchain, baseline, folder) {
  const {home, id} = toolchain;
  const run = (tool, args) => {
    const env = {...process.env, LC_ALL:'C', TZ:'UTC', JAVA_HOME:home};
    for (const name of ['JAVA_TOOL_OPTIONS','_JAVA_OPTIONS','JDK_JAVA_OPTIONS','CLASSPATH']) delete env[name];
    execFileSync(path.join(home, 'bin', tool), args, {cwd:folder, env, timeout:600000});
  };
  const classes = path.join(folder, id);
  fs.mkdirSync(classes);
  run('javac', ['-proc:none','-d',classes,...['JavaSeApiCensus','JavaSeBinaryNames']
      .map(n => path.join(root,'ci',n+'.java'))]);
  const args = ['-Xmx2048m','-cp',classes];
  const tsv = path.join(classes,'census.tsv'), views = path.join(classes,'views.tsv');
  const cached = path.join(root, 'build/java-se-api-census', id+'.tsv.gz');
  if (fs.existsSync(cached)) fs.writeFileSync(tsv, gunzipSync(fs.readFileSync(cached)));
  else run('java', [...args, 'JavaSeApiCensus', tsv]);
  const source = fs.readFileSync(tsv,'utf8');
  assert.equal(hash(source), baseline.sha256, 'Unexpected census for ' + id);
  const image = path.join(classes,'image');
  run('java', [...args, 'JavaSeBinaryNames', tsv, views, image]);
  const reference = new Map();
  for (const file of fs.readdirSync(image, {recursive:true})) {
    if (!file.endsWith('.class')) continue;
    const name = file.slice(0,-6).split(path.sep).join('/');
    reference.set(name,readClass(fs.readFileSync(path.join(image,file)),name));
  }
  return {source, reference, descriptors:fs.readFileSync(views,'utf8')};
}

async function check() {
  const args = process.argv.slice(2);
  const write = args[0] === '--write-baseline';
  assert.deepEqual(args,write ? ['--write-baseline'] : []);
  const marker = json('build/java-compatibility-toolchains/toolchains.json');
  const lock = file('ci/java_compatibility_toolchains.lock.json');
  validateToolchains(marker, JSON.parse(lock), hash(lock), [21,25]);
  const baseline = json('ci/java_se_api_census.lock.json');
  const rules = json('ci/java_se_api_owner_rules.json');
  const snapshot = () => runtimeSnapshot(root, path.join(runtime,'console/runner.js'));
  const report = {schemaVersion:1, commit:revision(), runtime:snapshot(), completeJavaSe:false,
    scope:'Exported Java SE type and member declarations in the transformed release CLI bootstrap image',
    behavioralVerification:false, editions:[]};
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(),'doppio-linkage-'));
  fs.mkdirSync(work,{recursive:true});
  try {
    for (const feature of [21,25]) {
      const image = await bootstrap(feature);
      const tc = marker.toolchains.find(t=>t.feature===feature);
      const ref = baseline.toolchains.find(t=>t.feature===feature);
      const {source, descriptors, reference} = nativeViews(tc, ref, tmp);
      const units = checkEdition(source, descriptors, ref, rules);
      for (const u of units) if (u.kind === 'type') await image.include(u.target.binary);
      const rows = [];
      const summary = summarize(feature, units, image.classes, row => rows.push(row), reference);
      const data = gzipSync(rows.map(row => JSON.stringify(row)).join('\n')+'\n');
      const ledger = tc.id+'.jsonl.gz';
      fs.writeFileSync(path.join(work,ledger),data);
      console.log(feature,summary.rows,summary.totals);
      report.editions.push({...summary, gapsSha256:fingerprint(rows), ledger, ledgerSha256:hash(data),
        censusSha256:hash(source), descriptorsSha256:hash(descriptors)});
    }
    assert.equal(revision(),report.commit);
    assert.deepEqual(snapshot(),report.runtime);
    fs.writeFileSync(path.join(work,'results.json'),JSON.stringify(report,null,2)+'\n');
    const observed = report.editions.map(({edition,rows,totals,censusSha256,descriptorsSha256,gapsSha256}) =>
      ({edition,rows,totals,censusSha256,descriptorsSha256,gapsSha256}));
    const expected = 'ci/java_se_linkage.lock.json';
    if (write) fs.writeFileSync(path.join(root,expected),JSON.stringify(observed,null,2)+'\n');
    else assert.deepEqual(observed,json(expected),
      'The Java SE declaration profile changed. Compare the per-ID ledgers before updating the baseline.');
  } finally { fs.rmSync(tmp,{recursive:true,force:true}); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await check();
