'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {before, test} = require('node:test');
const repoRoot = path.resolve(__dirname, '..');
const runtimeRoot = process.env.DOPPIO_RELEASE_CLI_ROOT || path.join(repoRoot, 'build/release-cli');
const {ReferenceClassData} = require(path.join(runtimeRoot, 'src/ClassData'));
const {StackMapTableEntryType} = require(path.join(runtimeRoot, 'src/enums'));
const {Code} = require(path.join(runtimeRoot, 'src/attributes'));
const cache = {};

// Source mode does not replace shared build artifacts while the verifier and
// bootstrap overlays are developed independently. CI uses compiled modules.
function load(name) {
  const filename = path.join(runtimeRoot, 'src', name + '.js');
  if (process.env.DOPPIO_VERIFY_SOURCE !== '1') return require(filename);
  if (cache[name]) return cache[name].exports;
  const Module = require('node:module');
  const ts = require('typescript');
  const loaded = new Module(filename, module);
  cache[name] = loaded;
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  const originalRequire = loaded.require.bind(loaded);
  loaded.require = id => /^\.\/Bytecode(?:Type)?Verifier$/.test(id) ? load(id.slice(2)) : originalRequire(id);
  const source = fs.readFileSync(path.join(repoRoot, 'src', name + '.ts'), 'utf8');
  loaded._compile(ts.transpileModule(source, {compilerOptions: {
    target: ts.ScriptTarget.ES5, module: ts.ModuleKind.CommonJS
  }}).outputText, filename);
  return loaded.exports;
}

const {applyModernBootstrapOverlays, ClassLoader} = load('ClassLoader');
const {decodeMethodCode, BytecodeVerificationError} = load('BytecodeVerifier');
const {verifyMethodTypes} = load('BytecodeTypeVerifier');
const rtJar = path.join(repoRoot, 'vendor/java_home/lib/rt.jar');
const primitiveOwners = ['Byte', 'Short', 'Integer', 'Long', 'Float', 'Double'].map(n => 'java/lang/' + n);
const numericDelegates = new Map([
  ['java/lang/StrictMath', ['incrementExact', 'decrementExact', 'negateExact'].flatMap(name =>
    [name+'(I)I', name+'(J)J'])],
  ['java/lang/Byte', ['compareUnsigned(BB)I']],
  ['java/lang/Short', ['compareUnsigned(SS)I']],
  ['java/lang/Integer', ['compress(II)I', 'expand(II)I', 'parseInt(Ljava/lang/CharSequence;III)I',
    'parseUnsignedInt(Ljava/lang/CharSequence;III)I']],
  ['java/lang/Long', ['compress(JJ)J', 'expand(JJ)J', 'parseLong(Ljava/lang/CharSequence;III)J',
    'parseUnsignedLong(Ljava/lang/CharSequence;III)J']],
  ['java/lang/Float', ['float16ToFloat(S)F', 'floatToFloat16(F)S']]
]);
const numericMethod = (owner, name, desc) => numericDelegates.get(owner)?.includes(name + desc);

test('numeric wrapper and StrictMath methods use the exact static targets', () => {
  const seen = new Set();
  for (const {className, member, input} of inventory.generated) {
    if (!numericMethod(className, member.name, member.descriptor)) continue;
    assert.equal(member.flags, 9);
    const invoke = decodeMethodCode(input).instructions.at(-2);
    assert.equal(invoke.opcode, 0xb8);
    const target = input.constantPool.get(invoke.cpIndex);
    assert.equal(target.classInfo.name, className === 'java/lang/StrictMath' ?
      'Ljava/lang/Math;' : 'Ljava/lang/DoppioNumbers;');
    assert.equal(target.nameAndTypeInfo.name, member.name);
    assert.equal(target.nameAndTypeInfo.descriptor, member.descriptor);
    seen.add(className + '.' + member.name + member.descriptor);
  }
  assert.equal(seen.size, 18);
});

const additions = [
  'java/nio/Buffer',
  'java/nio/ByteBuffer',
  'java/nio/CharBuffer',
  'java/nio/DoubleBuffer',
  'java/nio/FloatBuffer',
  'java/nio/IntBuffer',
  'java/nio/LongBuffer',
  'java/nio/ShortBuffer',
  'java/util/Arrays',
  'java/util/concurrent/CompletableFuture',
  'java/util/concurrent/CompletionStage',
  'java/util/concurrent/atomic/AtomicBoolean',
  'java/util/concurrent/atomic/AtomicInteger',
  'java/util/concurrent/atomic/AtomicIntegerArray',
  'java/util/concurrent/atomic/AtomicLong',
  'java/util/concurrent/atomic/AtomicLongArray',
  'java/util/concurrent/atomic/AtomicReference',
  'java/util/concurrent/atomic/AtomicReferenceArray'
];
const outputClasses = ['java/io/ByteArrayOutputStream', 'java/io/OutputStreamWriter',
  'java/io/PrintStream', 'java/io/PrintWriter', 'java/util/Formatter', 'sun/nio/cs/StreamEncoder'];
const exactClasses = [
  ...outputClasses,
  ...additions, ...primitiveOwners, 'java/io/Console', 'java/lang/Enum', 'java/lang/Boolean',
  'java/lang/Thread', 'java/lang/ref/Reference', 'java/lang/Class', 'java/lang/reflect/Executable',
  'java/lang/reflect/Constructor', 'java/lang/reflect/AccessibleObject', 'java/lang/reflect/Field',
  'sun/reflect/annotation/TypeAnnotation$LocationInfo', 'sun/reflect/annotation/AnnotatedTypeFactory',
  'sun/reflect/generics/reflectiveObjects/ParameterizedTypeImpl', 'java/lang/ClassLoader',
  'java/security/SecureClassLoader', 'java/net/URLClassLoader',
  'java/lang/System', 'java/lang/Runtime', 'java/lang/Character', 'java/lang/Math', 'java/lang/StrictMath',
  'java/lang/AbstractStringBuilder', 'java/lang/StringBuilder', 'java/lang/StringBuffer', 'java/lang/String',
  'java/util/regex/Matcher', 'java/util/regex/Pattern', 'java/util/concurrent/TimeUnit', 'java/time/Duration',
  'java/util/concurrent/ExecutorService', 'java/util/concurrent/Executors',
  'java/util/ServiceLoader', 'java/util/Collections', 'java/util/LinkedHashMap', 'java/util/LinkedHashSet', 'java/util/LinkedList',
  'java/lang/invoke/MethodHandles', 'java/lang/invoke/MethodHandle', 'java/lang/invoke/MethodHandleImpl', 'java/lang/invoke/MethodType',
  'java/lang/invoke/MethodHandles$Lookup',
  'java/nio/MappedByteBuffer'
];
const frameKey = (owner, member) => owner + '.' + member.name + (member.name === '<init>' ? member.descriptor : '');
const expectedFrames = new Map([
  ['java/io/OutputStreamWriter.doppioOutputCharset', [15]],
  ['java/io/PrintWriter.<init>(Ljava/io/OutputStream;ZLjava/nio/charset/Charset;)V', [36]],
  ['java/lang/Thread.setDaemon', [19]],
  ['java/lang/ref/Reference.refersTo', [10]],
  ['java/lang/reflect/Executable.getAnnotatedReceiverType', [12]],
  ['java/lang/reflect/Constructor.getAnnotatedReceiverType', [16, 27, 39]],
  ['java/lang/reflect/Executable.parameterize', [24, 31, 38, 60]],
  ['java/lang/reflect/AccessibleObject.canAccess', [14, 57, 70, 78, 84, 96, 99, 108, 133]],
  ['java/lang/reflect/AccessibleObject.trySetAccessible', [17, 41]],
  ['sun/reflect/annotation/AnnotatedTypeFactory$AnnotatedTypeBaseImpl.getAnnotatedOwnerType', [23, 37, 67, 81]],
  ['sun/reflect/annotation/AnnotatedTypeFactory$AnnotatedParameterizedTypeImpl.getAnnotatedOwnerType', [21, 51, 65, 93]],
  ['sun/reflect/annotation/AnnotatedTypeFactory$AnnotatedWildcardTypeImpl.getAnnotatedUpperBounds', [36]],
  ['sun/reflect/annotation/TypeAnnotation$LocationInfo.popLocation', [25, 27]],
  ['sun/reflect/annotation/AnnotatedTypeFactory.addNesting', [9, 30, 42, 54, 77, 109, 123]],
  ['sun/reflect/generics/reflectiveObjects/ParameterizedTypeImpl.toString', [97, 112, 124, 164, 195, 204]],
  ['java/lang/invoke/MethodHandleImpl.checkSpreadArgument', [9, 31, 34, 45, 68]]
]);
let inventory;
let referenceOverlay;
const filterArgumentsDescriptor = '(Ljava/lang/invoke/MethodHandle;I[Ljava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;';
let filterArgumentsOverlay;
let stockFilterArgument;
const withVarargsDescriptor = '(Z)Ljava/lang/invoke/MethodHandle;';
let withVarargsOverlay;
const spreadArgumentDescriptor = '(Ljava/lang/Object;I)V';
let spreadArgumentOverlay;
const varHandleFactories = [
  ['java/lang/invoke/MethodHandles', 'arrayElementVarHandle', '(Ljava/lang/Class;)Ljava/lang/invoke/VarHandle;', 1,
    '(Ljava/lang/Class<*>;)Ljava/lang/invoke/VarHandle;', []],
  ['java/lang/invoke/MethodHandles', 'varHandleInvoker', '(Ljava/lang/invoke/VarHandle$AccessMode;Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;', 2, null, []],
  ['java/lang/invoke/MethodHandles', 'varHandleExactInvoker', '(Ljava/lang/invoke/VarHandle$AccessMode;Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;', 2, null, []],
  ['java/lang/invoke/MethodHandles$Lookup', 'findVarHandle', '(Ljava/lang/Class;Ljava/lang/String;Ljava/lang/Class;)Ljava/lang/invoke/VarHandle;', 4,
    '(Ljava/lang/Class<*>;Ljava/lang/String;Ljava/lang/Class<*>;)Ljava/lang/invoke/VarHandle;', ['java/lang/NoSuchFieldException', 'java/lang/IllegalAccessException']],
  ['java/lang/invoke/MethodHandles$Lookup', 'findStaticVarHandle', '(Ljava/lang/Class;Ljava/lang/String;Ljava/lang/Class;)Ljava/lang/invoke/VarHandle;', 4,
    '(Ljava/lang/Class<*>;Ljava/lang/String;Ljava/lang/Class<*>;)Ljava/lang/invoke/VarHandle;', ['java/lang/NoSuchFieldException', 'java/lang/IllegalAccessException']],
  ['java/lang/invoke/MethodHandles$Lookup', 'unreflectVarHandle', '(Ljava/lang/reflect/Field;)Ljava/lang/invoke/VarHandle;', 2,
    null, ['java/lang/IllegalAccessException']]
];
const virtualDescriptor = '(Ljava/lang/Class;Ljava/lang/String;Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;';
const isVarHandleDelegate = (className, name, descriptor) =>
  varHandleFactories.some(entry => entry[0] === className && entry[1] === name && entry[2] === descriptor) ||
  className === 'java/lang/invoke/MethodHandles$Lookup' && name === 'findVirtual' && descriptor === virtualDescriptor;
const hiddenFieldSetters = new Set(['set', 'setBoolean', 'setByte', 'setChar', 'setShort', 'setInt', 'setLong', 'setFloat', 'setDouble']);
const isHiddenClassDelegate = (className, name) =>
  className === 'java/lang/invoke/MethodHandles' && ['classData', 'classDataAt'].includes(name) ||
  className === 'java/lang/invoke/MethodHandles$Lookup' &&
    ['defineHiddenClass', 'defineHiddenClassWithClassData', 'unreflectSetter'].includes(name) ||
  className === 'java/lang/reflect/Field' && hiddenFieldSetters.has(name) ||
  className === 'java/lang/Class' && name === 'getCanonicalName';
const isNominalConstantDelegate = (className, name) =>
  ['java/lang/invoke/MethodHandle', 'java/lang/invoke/MethodType'].includes(className) && name === 'describeConstable' ||
  className === 'java/lang/invoke/MethodType' && name === 'descriptorString';
const hiddenAliases = [];
const methodTypeDescriptorAlias = '$doppio$nominal$toMethodDescriptorString';
const nominalDescriptorAliases = [];
let lookupVirtualOverlay;
let lookupVirtualAlias;

before(async () => {
  const {readStructureLayout} = await import('./java_class_structure_test.mjs');
  const selected = execFileSync('unzip', ['-Z1', rtJar], {encoding: 'utf8', timeout: 10000})
    .split('\n').filter(name => name.endsWith('.class') && (exactClasses.includes(name.slice(0, -6)) ||
      name.startsWith('java/lang/reflect/Annotated') && !name.includes('AnnotatedElement') ||
      name.startsWith('sun/reflect/annotation/AnnotatedTypeFactory$Annotated'))).sort();
  const generated = [];
  const retargeted = [];
  const all = [];
  let unchanged = 0;
  for (const name of selected) {
    const original = execFileSync('unzip', ['-p', rtJar, name], {timeout: 10000});
    const originalCopy = Buffer.from(original);
    const className = name.slice(0, -6);
    const overlaid = applyModernBootstrapOverlays('L' + className + ';', original);
    assert.deepEqual(original, originalCopy, 'overlay must not mutate stock input bytes');
    const beforeLayout = readStructureLayout(original);
    const afterLayout = readStructureLayout(overlaid);
    const cls = new ReferenceClassData(overlaid, null, new ClassLoader(null));
    if (className === 'java/lang/Class' || className === 'java/util/ServiceLoader') {
      const [operation, descriptor, signature] = className === 'java/lang/Class'
        ? ['forName', '(Ljava/lang/Module;Ljava/lang/String;)Ljava/lang/Class;',
           '(Ljava/lang/Module;Ljava/lang/String;)Ljava/lang/Class<*>;']
        : ['load', '(Ljava/lang/ModuleLayer;Ljava/lang/Class;)Ljava/util/ServiceLoader;',
           '<S:Ljava/lang/Object;>(Ljava/lang/ModuleLayer;Ljava/lang/Class<TS;>;)Ljava/util/ServiceLoader<TS;>;'];
      const extras = afterLayout.methods.entries.filter(m => m.name === operation && m.descriptor === descriptor);
      assert.equal(extras.length, 1);
      const [entry] = extras;
      assert.equal(entry.flags, 0x0109);
      assert.deepEqual(entry.attributes.entries.map(a => a.name), ['Signature']);
      assert.equal(afterLayout.pool[overlaid.readUInt16BE(entry.attributes.entries[0].body)].value, signature);
      if (className === 'java/util/ServiceLoader') {
        assert.equal(afterLayout.methods.entries.length, beforeLayout.methods.entries.length + 3);
        const first = afterLayout.methods.entries.find(m => m.name === 'findFirst');
        assert.equal(first.flags, 0x0001);
        assert.equal(first.descriptor, '()Ljava/util/Optional;');
        assert.deepEqual(first.attributes.entries.map(a => a.name), ['Code', 'Signature']);
        assert.equal(afterLayout.pool[overlaid.readUInt16BE(first.attributes.entries[1].body)].value,
          '()Ljava/util/Optional<TS;>;');
        const stream = afterLayout.methods.entries.find(m => m.name === 'stream');
        assert.equal(stream.flags, 0x0001);
        assert.equal(stream.descriptor, '()Ljava/util/stream/Stream;');
        assert.deepEqual(stream.attributes.entries.map(a => a.name), ['Code', 'Signature']);
        assert.equal(afterLayout.pool[overlaid.readUInt16BE(stream.attributes.entries[1].body)].value,
          '()Ljava/util/stream/Stream<Ljava/util/ServiceLoader$Provider<TS;>;>;');
        for (const old of beforeLayout.methods.entries) {
          const retained = afterLayout.methods.entries.find(m => m.name === old.name && m.descriptor === old.descriptor);
          assert.deepEqual(overlaid.subarray(retained.start, retained.end), original.subarray(old.start, old.end));
        }
      }
    }
    if (className === 'java/io/Console') {
      assert.equal(afterLayout.methods.entries.length, beforeLayout.methods.entries.length + 6);
      assert.equal(overlaid.readUInt16BE(afterLayout.flagsOffset), original.readUInt16BE(beforeLayout.flagsOffset) & ~0x10);
      for (const old of beforeLayout.methods.entries) {
        const retained = afterLayout.methods.entries.find(m => old.name === m.name && old.descriptor === m.descriptor);
        const expected = Buffer.from(original.subarray(old.start, old.end));
        if (old.name === '<init>' && old.descriptor === '()V') {
          assert.equal(old.flags, 2);
          expected.writeUInt16BE(0, 0);
        }
        assert.deepEqual(overlaid.subarray(retained.start, retained.end), expected);
      }
    }
    if (className === 'java/lang/ref/Reference') {
      referenceOverlay = {beforeLayout, afterLayout, original, overlaid};
    }
    if (className === 'java/util/LinkedHashMap' || className === 'java/util/LinkedHashSet') {
      assert.equal(afterLayout.interfaceCount, beforeLayout.interfaceCount + 1);
      const last = afterLayout.interfacesOffset + beforeLayout.interfaceCount * 2;
      const entry = afterLayout.pool[overlaid.readUInt16BE(last)];
      assert.equal(afterLayout.pool[entry.first].value, className.replace('LinkedHash', 'Sequenced'));
    }
    if (className === 'java/util/concurrent/ExecutorService') {
      assert.equal(afterLayout.interfaceCount, 2);
      assert.deepEqual([0, 1].map(i => {
        const entry = afterLayout.pool[overlaid.readUInt16BE(afterLayout.interfacesOffset + 2*i)];
        return afterLayout.pool[entry.first].value;
      }), ['java/util/concurrent/Executor', 'java/lang/AutoCloseable']);
    }
    if (className === 'java/lang/Thread') {
      const old = beforeLayout.methods.entries.find(m => m.name === 'setDaemon' && m.descriptor === '(Z)V');
      const alias = afterLayout.methods.entries.find(m => m.name === 'doppioSetDaemonBase' && m.descriptor === '(Z)V');
      assert.equal(alias.flags, 0x1012);
      assert.deepEqual(overlaid.subarray(alias.start + 4, alias.end), original.subarray(old.start + 4, old.end),
        'Keep the complete stock daemon lifecycle check and metadata under a private alias');
    }
    if (className === 'java/lang/invoke/MethodHandleImpl') {
      assert.equal(beforeLayout.methods.entries.length, 74);
      assert.equal(afterLayout.methods.entries.length, 74);
      const originalPoolEnd = beforeLayout.pool.filter(Boolean).at(-1).end;
      assert.deepEqual(overlaid.subarray(10, originalPoolEnd),
        original.subarray(10, originalPoolEnd), 'stock constant-pool bytes remain unchanged');
      const overlaidPoolEnd = afterLayout.pool.filter(Boolean).at(-1).end;
      assert.deepEqual(overlaid.subarray(overlaidPoolEnd, afterLayout.methods.countOffset + 2),
        original.subarray(originalPoolEnd, beforeLayout.methods.countOffset + 2),
        'class metadata, interfaces, fields and method count remain unchanged');
      assert.deepEqual(overlaid.subarray(afterLayout.methods.end), original.subarray(beforeLayout.methods.end),
        'all class attributes remain unchanged');
      for (const old of beforeLayout.methods.entries) {
        if (old.name === 'checkSpreadArgument' && old.descriptor === spreadArgumentDescriptor) continue;
        const member = afterLayout.methods.entries.find(candidate => candidate.name === old.name &&
          candidate.descriptor === old.descriptor);
        assert.ok(member, 'retain all 73 other stock MethodHandleImpl methods');
        assert.deepEqual(overlaid.subarray(member.start, member.end), original.subarray(old.start, old.end),
          'preserve the whole other stock method and all its metadata');
      }
    }
    if (className === 'java/lang/invoke/MethodHandle' || className === 'java/lang/invoke/MethodType') {
      for (const old of beforeLayout.methods.entries) {
        if (className === 'java/lang/invoke/MethodType' && old.name === 'toMethodDescriptorString' && old.descriptor === '()Ljava/lang/String;') {
          const alias = afterLayout.methods.entries.find(candidate => candidate.name === methodTypeDescriptorAlias && candidate.descriptor === old.descriptor);
          assert.ok(alias?.code, 'Exactly named private MethodType descriptor alias has real stock Code');
          assert.equal(alias.flags, (old.flags & ~7) | 2 | 0x1000);
          assert.deepEqual(overlaid.subarray(alias.start + 4, alias.end), original.subarray(old.start + 4, old.end),
            'Preserve complete original descriptor body and attributes under the private synthetic alias');
          const publicDescriptor = afterLayout.methods.entries.find(candidate => candidate.name === old.name && candidate.descriptor === old.descriptor);
          assert.ok(publicDescriptor && publicDescriptor.flags === 0x0101 && publicDescriptor.code === undefined);
          nominalDescriptorAliases.push({className, alias, old});
          continue;
        }
        const member = afterLayout.methods.entries.find(candidate => candidate.name === old.name &&
          candidate.descriptor === old.descriptor);
        assert.ok(member, 'retain every stock ' + className + ' method');
        const expected = Buffer.from(original.subarray(old.start,old.end));
        if (className === 'java/lang/invoke/MethodHandle' && old.name === 'asType' &&
            old.descriptor === '(Ljava/lang/invoke/MethodType;)Ljava/lang/invoke/MethodHandle;') expected.writeUInt16BE(17,0);
        if (className === 'java/lang/invoke/MethodType' && old.name === 'lastParameterType' &&
            old.descriptor === '()Ljava/lang/Class;') expected.writeUInt16BE(1,0);
        assert.deepEqual(overlaid.subarray(member.start,member.end),expected,
          'preserve stock bodies and metadata except the two specified access changes');
      }
    }
    for (const member of afterLayout.methods.entries) {
      if (!member.code) continue;
      const code = member.code;
      const bytes = overlaid.subarray(code.instructionsOffset, code.instructionsOffset + code.codeLength);
      const old = beforeLayout.methods.entries.find(other => other.descriptor === member.descriptor &&
        (other.name === member.name ||
          className === 'java/util/regex/Pattern' && member.name === 'doppioMutableGroups' && other.name === 'namedGroups' ||
          className === 'java/util/regex/Matcher' && member.name === 'doppioCopyMatch' && other.name === 'toMatchResult' ||
          className === 'java/time/Duration' &&
          member.name === 'toBigDecimalSeconds' && other.name === 'toSeconds' ||
          className === 'java/lang/Thread' && member.name === 'doppioSetDaemonBase' && other.name === 'setDaemon' ||
          className === 'java/lang/invoke/MethodHandles$Lookup' &&
          member.name === 'doppioFindVirtualBase' && other.name === 'findVirtual' ||
          className === 'java/lang/invoke/MethodHandles$Lookup' &&
          member.name === 'doppioHiddenFinalBase$unreflectSetter' && other.name === 'unreflectSetter' ||
          className === 'java/lang/reflect/Field' &&
          member.name === 'doppioHiddenFinalBase$' + other.name && hiddenFieldSetters.has(other.name) ||
          className === 'java/lang/invoke/MethodType' && member.name === methodTypeDescriptorAlias && other.name === 'toMethodDescriptorString' ||
          className === 'java/lang/Class' && member.name === 'doppioHiddenCanonicalNameBase' && other.name === 'getCanonicalName'));
      if (member.name.startsWith('doppioHiddenFinalBase$') || member.name === 'doppioHiddenCanonicalNameBase') {
        assert.ok(old?.code, 'C5 alias has an exact stock declaration');
        assert.equal(member.flags, (old.flags & ~7) | 2, 'Only public access changes to private');
        assert.deepEqual(overlaid.subarray(member.code.start, member.code.end), original.subarray(old.code.start, old.code.end),
          'C5 preserves complete alias Code and StackMapTable bytes');
        hiddenAliases.push({className, member, old});
      }
      if (className === 'java/lang/invoke/MethodHandles$Lookup' && member.descriptor === virtualDescriptor) {
        if (member.name === 'findVirtual') lookupVirtualOverlay = {original, overlaid, old, member, pool: afterLayout.pool};
        if (member.name === 'doppioFindVirtualBase') lookupVirtualAlias = {original, overlaid, old, member, pool: afterLayout.pool};
      }
      if (className === 'java/lang/invoke/MethodHandles' && member.name === 'filterArguments' &&
        member.descriptor === filterArgumentsDescriptor) {
        assert.ok(!filterArgumentsOverlay, 'exactly one public filterArguments overload');
        filterArgumentsOverlay = {original, overlaid, old, member, pool: afterLayout.pool};
      }
      if (className === 'java/lang/invoke/MethodHandles' && member.name === 'filterArgument' &&
        member.descriptor === '(Ljava/lang/invoke/MethodHandle;ILjava/lang/invoke/MethodHandle;)Ljava/lang/invoke/MethodHandle;') {
        assert.ok(!stockFilterArgument, 'exactly one stock filterArgument helper');
        stockFilterArgument = {original, overlaid, old, member};
      }
      if (className === 'java/lang/invoke/MethodHandle' && member.name === 'withVarargs' &&
        member.descriptor === withVarargsDescriptor) {
        assert.equal(old, undefined, 'withVarargs is absent from the stock Java 8 hierarchy');
        assert.ok(!withVarargsOverlay, 'exactly one modern withVarargs method');
        withVarargsOverlay = {member, pool: afterLayout.pool};
      }
      if (className === 'java/lang/invoke/MethodHandleImpl' && member.name === 'checkSpreadArgument' &&
        member.descriptor === spreadArgumentDescriptor) {
        assert.ok(!spreadArgumentOverlay, 'exactly one stock spread validator');
        spreadArgumentOverlay = {original, overlaid, old, member, pool: afterLayout.pool};
      }
      const method = cls.getMethods().find(candidate => candidate.name === member.name &&
        candidate.rawDescriptor === member.descriptor);
      assert.ok(method && method.declaredCode, 'verify the retained pre-trap Code attribute');
      const entry = {className, member, bytes, input: {
        className: cls.getInternalName(), superClassName: cls.getSuperClassReference().name,
        majorVersion: cls.majorVersion, name: method.name, descriptor: method.rawDescriptor,
        declaredAccessFlags: method.declaredAccessFlags, declaredCode: method.declaredCode,
        constantPool: cls.constantPool
      }};
      all.push(entry);
      if (old?.code && bytes.equals(original.subarray(old.code.instructionsOffset,
        old.code.instructionsOffset + old.code.codeLength))) {
        assert.deepEqual(overlaid.subarray(code.start, code.end), original.subarray(old.code.start, old.code.end),
          className + '.' + member.name + ': preserve stock Code attributes');
        unchanged++;
        continue;
      }
      if (className === 'sun/nio/cs/StreamEncoder' && ['close', 'implClose'].includes(member.name)) {
        // These SDK bodies retain the original branches, exception handlers
        // and compressed stack maps. Only one invocation changes in each.
        const outer = member.name === 'close', pc = outer ? 18 : 110;
        const oldCode = original.subarray(old.code.instructionsOffset, old.code.instructionsOffset + old.code.codeLength);
        assert.equal(oldCode[pc], 0xb6);
        const expected = Buffer.from(original.subarray(old.start, old.end));
        bytes.copy(expected, old.code.instructionsOffset - old.start + pc, pc, pc + 3);
        assert.deepEqual(overlaid.subarray(member.start, member.end), expected);
        const target = bytes => {
          const ref = cls.constantPool.get(bytes.readUInt16BE(pc + 1));
          return [ref.classInfo.name, ref.nameAndTypeInfo.name, ref.nameAndTypeInfo.descriptor];
        };
        const owner = outer ? 'Lsun/nio/cs/StreamEncoder;' : 'Ljava/io/OutputStream;';
        assert.deepEqual(target(oldCode), [owner, outer ? 'implClose' : 'close', '()V']);
        assert.equal(bytes[pc], outer ? 0xb7 : 0xb6);
        assert.deepEqual(target(bytes), [owner, outer ? 'doppioClose' : 'flush', '()V']);
        retargeted.push(member.name);
        continue;
      }
      generated.push(entry);
    }
  }
  inventory = {selected, generated, all, unchanged, retargeted};
});

const lifecycleMethods = [
  ['java/lang/Thread', 'ofVirtual', '()Ljava/lang/Thread$Builder$OfVirtual;', 9],
  ['java/lang/Thread', 'ofPlatform', '()Ljava/lang/Thread$Builder$OfPlatform;', 9],
  ['java/lang/Thread', 'startVirtualThread', '(Ljava/lang/Runnable;)Ljava/lang/Thread;', 9],
  ['java/lang/Thread', 'isVirtual', '()Z', 17],
  ['java/lang/Thread', 'join', '(Ljava/time/Duration;)Z', 17],
  ['java/lang/Thread', 'setDaemon', '(Z)V', 17],
  ['java/util/concurrent/ExecutorService', 'close', '()V', 1],
  ['java/util/concurrent/Executors', 'newVirtualThreadPerTaskExecutor', '()Ljava/util/concurrent/ExecutorService;', 9],
  ['java/util/concurrent/Executors', 'newThreadPerTaskExecutor', '(Ljava/util/concurrent/ThreadFactory;)Ljava/util/concurrent/ExecutorService;', 9]
];
const lifecycle = (owner, name, descriptor) => lifecycleMethods.some(([cls, method, desc]) =>
  cls === owner && method === name && desc === descriptor);

const sequences = ['java/util/Collections', 'java/util/LinkedList', 'java/util/LinkedHashSet', 'java/util/LinkedHashMap'];

const textDescriptors = {
  'java/lang/String': {
    isBlank:'()Z', strip:'()Ljava/lang/String;', stripLeading:'()Ljava/lang/String;', stripTrailing:'()Ljava/lang/String;',
    stripIndent:'()Ljava/lang/String;', translateEscapes:'()Ljava/lang/String;',
    repeat:'(I)Ljava/lang/String;', indent:'(I)Ljava/lang/String;', formatted:'([Ljava/lang/Object;)Ljava/lang/String;',
    transform:'(Ljava/util/function/Function;)Ljava/lang/Object;', lines:'()Ljava/util/stream/Stream;'
  },
  'java/lang/Character': {
    isEmoji:'(I)Z', isEmojiPresentation:'(I)Z', isEmojiModifier:'(I)Z', isEmojiModifierBase:'(I)Z',
    isEmojiComponent:'(I)Z', isExtendedPictographic:'(I)Z', codePointOf:'(Ljava/lang/String;)I'
  }
};
const arithmeticDescriptors = ['multiplyExact(JI)J','fma(DDD)D','fma(FFF)F','powExact(II)I','powExact(JI)J',
  'unsignedPowExact(II)I','unsignedPowExact(JI)J','unsignedMultiplyExact(II)I','unsignedMultiplyExact(JI)J',
  'unsignedMultiplyExact(JJ)J'];
const valueOwners = [...primitiveOwners, 'java/lang/Character', 'java/lang/Boolean', 'java/lang/String', 'java/lang/Enum'];
const valueDescriptor = (owner, name) => name === 'describeConstable' && valueOwners.includes(owner);
test('all ten value descriptions call the correct Optional or descriptor factory', () => {
  const added = inventory.generated.filter(({className,member}) => valueDescriptor(className, member.name));
  assert.deepEqual(added.map(row => row.className).sort(), [...valueOwners].sort());
  for (const {className, member, input} of added) {
    const direct = ['Integer','Long','Float','Double','String'].includes(className.slice(10));
    assert.equal(member.flags, className === 'java/lang/Enum' ? 0x11 : 1);
    assert.equal(member.descriptor, '()Ljava/util/Optional;');
    const invoke = decodeMethodCode(input).instructions.at(-2);
    assert.equal(invoke.opcode, 0xb8);
    const target = input.constantPool.get(invoke.cpIndex);
    assert.equal(target.classInfo.name, direct ? 'Ljava/util/Optional;' : 'Ljava/lang/DoppioValueConstants;');
    assert.equal(target.nameAndTypeInfo.name, direct ? 'of' : 'describe');
    assert.equal(target.nameAndTypeInfo.descriptor, '(L' + (direct ? 'java/lang/Object' : className) + ';)Ljava/util/Optional;');
  }
});

test('output constructors, virtual bulk writes and one synchronized decoder use exact signatures', () => {
  const cs = 'Ljava/nio/charset/Charset;', out = 'Ljava/io/OutputStream;', text = 'Ljava/lang/String;';
  const locale = 'Ljava/util/Locale;', stream = '(' + out + 'Z' + cs + ')V';
  const files = suffix => ['Ljava/io/File;', text].map(dest => ['<init>', '(' + dest + cs + suffix + ')V', 1]);
  const bulk = ['writeBytes', '([B)V', 1];
  const expected = {
    'java/io/ByteArrayOutputStream': [bulk, ['toString', '(' + cs + ')' + text, 0x21]],
    'java/io/OutputStreamWriter': [
      ['<init>', '(' + out + ')V', 1], ['doppioOutputCharset', '(' + out + ')' + cs, 0x1008]
    ],
    'java/io/PrintStream': [
      ['<init>', '(Z' + out + ')V', 2], ['<init>', '(Z' + out + cs + ')V', 2],
      bulk, ['write', '([B)V', 1], ['<init>', stream, 1], ['charset', '()' + cs, 1], ...files('')
    ],
    'java/io/PrintWriter': [['<init>', stream, 1], ...files('')],
    'java/util/Formatter': [['<init>', '(' + out + cs + locale + ')V', 1], ...files(locale)],
    'sun/nio/cs/StreamEncoder': [['doppioClose', '()V', 0x1002]]
  };
  assert.deepEqual(Object.keys(expected), outputClasses);
  assert.deepEqual(inventory.retargeted, ['close', 'implClose']);
  for (const className of outputClasses) {
    const entries = inventory.generated.filter(e => e.className === className);
    assert.deepEqual(entries.map(({member}) => [member.name, member.descriptor, member.flags]), expected[className]);
    for (const {member, input} of entries) {
      if (member.name !== 'write' && member.name !== 'writeBytes') continue;
      const instructions = decodeMethodCode(input).instructions;
      assert.deepEqual(instructions.map(instr => instr.opcode), [0x2a, 0x2b, 0x03, 0x2b, 0xbe, 0xb6, 0xb1]);
      const target = input.constantPool.get(instructions.at(-2).cpIndex);
      assert.equal(target.classInfo.name, 'L' + className + ';');
      assert.equal(target.nameAndTypeInfo.name, 'write');
      assert.equal(target.nameAndTypeInfo.descriptor, '([BII)V');
    }
  }
});

test('console has four localized varargs and two instance queries', () => {
  const added = inventory.generated.filter(entry => entry.className === 'java/io/Console');
  const args = '(Ljava/util/Locale;Ljava/lang/String;[Ljava/lang/Object;)';
  assert.deepEqual(added.map(({member}) => [member.name, member.descriptor, member.flags]), [
    ['charset', '()Ljava/nio/charset/Charset;', 1],
    ['isTerminal', '()Z', 1],
    ['format', args + 'Ljava/io/Console;', 0x81],
    ['printf', args + 'Ljava/io/Console;', 0x81],
    ['readLine', args + 'Ljava/lang/String;', 0x81],
    ['readPassword', args + '[C', 0x81]
  ]);
});

function regexMethod(owner, name) {
  return owner === 'java/util/regex/Pattern' && ['namedGroups','asMatchPredicate'].includes(name) ||
    owner === 'java/util/regex/Matcher' && ['hasMatch','namedGroups','appendReplacement','appendTail',
      'replaceAll','replaceFirst','results','toMatchResult'].includes(name);
}

test('regex API links to the retained matcher and the public read-only adapters', () => {
  const delegates = inventory.generated.filter(({className,member}) => regexMethod(className, member.name));
  assert.equal(delegates.length, 10);
  for (const {member,input} of delegates) {
    assert.equal(member.flags, 1);
    const invoke = decodeMethodCode(input).instructions.at(-2);
    assert.equal(invoke.opcode, 0xb8);
    const target = input.constantPool.get(invoke.cpIndex);
    assert.equal(target.classInfo.name, 'Ljava/util/regex/DoppioRegex;');
    assert.equal(target.nameAndTypeInfo.name, member.name === 'toMatchResult' ? 'snapshot' : member.name);
  }
});

function coreLibraryMethod(owner, name, descriptor) {
  return textDescriptors[owner]?.[name] === descriptor ||
    (['java/lang/Math','java/lang/StrictMath'].includes(owner) && arithmeticDescriptors.includes(name+descriptor));
}

test('core text and arithmetic methods retain their API flags and exact helper bindings', () => {
  const added = inventory.generated.filter(({className, member}) =>
    coreLibraryMethod(className,member.name,member.descriptor));
  assert.equal(added.length,38);
  assert.equal(new Set(added.map(({className,member}) => className+member.name+member.descriptor)).size,38);
  for (const {className, member, input} of added) {
    const text = className === 'java/lang/String';
    assert.equal(member.flags, text ? (member.name === 'formatted' ? 0x81 : 1) : 9);
    const invoke = decodeMethodCode(input).instructions.at(-2);
    assert.equal(invoke.opcode,0xb8);
    const target = input.constantPool.get(invoke.cpIndex);
    assert.equal(target.classInfo.name,'Ljava/lang/Doppio'+(text?'String':className==='java/lang/Character'?'Character':'Math')+';');
    assert.equal(target.nameAndTypeInfo.name,member.name);
    assert.equal(target.nameAndTypeInfo.descriptor,text?'(Ljava/lang/String;'+member.descriptor.slice(1):member.descriptor);
  }
});

const unitOwner = 'java/util/concurrent/TimeUnit';
const conversions = ['toNanos', 'toMicros', 'toMillis', 'toSeconds', 'toMinutes', 'toHours', 'toDays'];
const unitBodies = new Set([...conversions.map(name => name + '(J)J'), 'convert(JL' + unitOwner + ';)J',
  'excessNanos(JJ)I', '<clinit>()V']);
const unitMethod = (owner, name, desc) => owner === unitOwner && unitBodies.has(name + desc);

test('the concrete TimeUnit delegates cover every unit, primitive conversion and timeout remainder', () => {
  const actual = new Set();
  for (const {className, member, input} of inventory.generated) {
    if (!unitMethod(className, member.name, member.descriptor)) continue;
    actual.add(member.name + member.descriptor);
    const instructions = decodeMethodCode(input).instructions;
    if (member.name === '<clinit>') {
      const initializers = instructions.filter(i => i.opcode === 0xb7);
      assert.equal(initializers.length, 7);
      for (const op of initializers) {
        const target = input.constantPool.get(op.cpIndex);
        assert.equal(target.classInfo.name, 'L' + unitOwner + ';');
        assert.equal(target.nameAndTypeInfo.name, '<init>');
        assert.equal(target.nameAndTypeInfo.descriptor, '(Ljava/lang/String;I)V');
      }
      continue;
    }
    const invoke = instructions.at(-2);
    assert.equal(invoke.opcode, 0xb8);
    const target = input.constantPool.get(invoke.cpIndex);
    assert.equal(target.classInfo.name, 'Ljava/util/concurrent/DoppioTimeScales;');
    const conversion = conversions.includes(member.name);
    assert.equal(target.nameAndTypeInfo.name, conversion ? 'toUnit' : member.name);
    assert.equal(target.nameAndTypeInfo.descriptor,
      '(L' + unitOwner + ';' + (conversion ? 'JI)J' : member.descriptor.slice(1)));
  }
  assert.deepEqual(actual, unitBodies);
});

const mirrorApis = [
  ['java/lang/Class', 'getNestHost', '()Ljava/lang/Class;', 1],
  ['java/lang/Class', 'getNestMembers', '()[Ljava/lang/Class;', 1],
  ['java/lang/Class', 'isNestmateOf', '(Ljava/lang/Class;)Z', 1],
  ['java/lang/Class', 'forPrimitiveName', '(Ljava/lang/String;)Ljava/lang/Class;', 9],
  ['java/lang/Thread', 'threadId', '()J', 17]
];
const mirrorApi = (owner, name, desc) =>
  mirrorApis.some(([o, n, d]) => o === owner && n === name && d === desc);

test('public mirror and thread methods call private hooks and respect the Java release', async () => {
  const {readStructureLayout} = await import('./java_class_structure_test.mjs');
  for (const [owner, name, descriptor, flags] of mirrorApis) {
    const entry = inventory.generated.find(({className, member}) =>
      className === owner && member.name === name && member.descriptor === descriptor);
    assert.ok(entry, name);
    assert.equal(entry.member.flags, flags);
    const call = decodeMethodCode(entry.input).instructions.at(-2);
    assert.equal(call.opcode, flags & 8 ? 0xb8 : 0xb7);
    const ref = entry.input.constantPool.get(call.cpIndex);
    assert.equal(ref.classInfo.name, 'L' + owner + ';');
    assert.equal(ref.nameAndTypeInfo.name, name + '0');
    assert.equal(ref.nameAndTypeInfo.descriptor, descriptor);
  }
  for (const owner of ['java/lang/Class', 'java/lang/Thread']) {
    const original = execFileSync('unzip', ['-p', rtJar, owner + '.class']);
    for (const release of [21, 25]) {
      // Keep Unicode selection independent of the Java API release.
      const data = applyModernBootstrapOverlays('L' + owner + ';', original, release === 21 ? 25 : 21, release);
      const members = readStructureLayout(data).methods.entries;
      for (const [type, name, desc, flags] of mirrorApis) {
        if (type !== owner) continue;
        const present = name !== 'forPrimitiveName' || release === 25;
        const lookup = n => members.filter(m => m.name === n && m.descriptor === desc)
          .map(m => [m.flags, Boolean(m.code)]);
        assert.deepEqual(lookup(name), present ? [[flags, true]] : []);
        assert.deepEqual(lookup(name + '0'), present ? [[flags & 8 ? 0x10a : 0x102, false]] : []);
      }
    }
  }
});

const loaderApi = [
  ['java/lang/ClassLoader', '<init>', '(Ljava/lang/String;Ljava/lang/ClassLoader;)V', 4],
  ['java/lang/ClassLoader', 'getName', '()Ljava/lang/String;', 1],
  ['java/lang/ClassLoader', 'getUnnamedModule', '()Ljava/lang/Module;', 17],
  ['java/lang/ClassLoader', 'isRegisteredAsParallelCapable', '()Z', 17],
  ['java/lang/ClassLoader', 'findClass', '(Ljava/lang/String;Ljava/lang/String;)Ljava/lang/Class;', 4],
  ['java/lang/ClassLoader', 'findResource', '(Ljava/lang/String;Ljava/lang/String;)Ljava/net/URL;', 4],
  ['java/lang/ClassLoader', 'resources', '(Ljava/lang/String;)Ljava/util/stream/Stream;', 1],
  ['java/security/SecureClassLoader', '<init>', '(Ljava/lang/String;Ljava/lang/ClassLoader;)V', 4],
  ['java/net/URLClassLoader', '<init>', '(Ljava/lang/String;[Ljava/net/URL;Ljava/lang/ClassLoader;)V', 1],
  ['java/net/URLClassLoader', '<init>', '(Ljava/lang/String;[Ljava/net/URL;Ljava/lang/ClassLoader;Ljava/net/URLStreamHandlerFactory;)V', 1]
];

function isLoaderApi(owner, name, descriptor) {
  return loaderApi.some(([o, n, d]) => o === owner && n === name && d === descriptor);
}

test('Class loader constructors, metadata and resource methods have exact declarations with Code', () => {
  const rows = inventory.generated
    .filter(({className, member}) => isLoaderApi(className, member.name, member.descriptor))
    .map(({className, member}) => [className, member.name, member.descriptor, member.flags]);
  assert.deepEqual(rows.sort(), loaderApi.slice().sort());
});

test('E1 and ServiceLoader add 19 delegates while preserving the 152 D4 and earlier overlay bodies', () => {
  assert.equal(inventory.selected.length, 82);
  assert.equal(inventory.generated.length, 628);
  assert.equal(inventory.unchanged, 2869);
  assert.equal(inventory.generated.filter(entry => isNominalConstantDelegate(entry.className, entry.member.name)).length, 3);
  assert.equal(nominalDescriptorAliases.length, 1, 'Only the held-type descriptor native redirects a stock MethodType method');
  assert.equal(inventory.generated.filter(entry => isHiddenClassDelegate(entry.className, entry.member.name)).length, 15);
  assert.equal(hiddenAliases.length, 11);
  assert.equal(hiddenAliases.filter(entry => entry.className === 'java/lang/reflect/Field').length, 9);
  const identity = inventory.generated.map(({className, member, bytes}) =>
    [className, member.name, member.descriptor, member.flags, member.code.maxStack, member.code.maxLocals,
      bytes.toString('hex')]);
  const flags = identity.filter(([,name]) => name === 'accessFlags');
  assert.deepEqual(flags.map(([owner]) => owner).sort(), [
    'java/lang/Class', 'java/lang/reflect/Executable', 'java/lang/reflect/Field'
  ]);
  assert.ok(flags.every(([, , desc, access]) => desc === '()Ljava/util/Set;' && access === 1));
  const platform = identity.filter(([owner,name,descriptor]) =>
    (owner === 'java/lang/Thread' && (name === 'sleep' && descriptor === '(Ljava/time/Duration;)V' ||
      name === '<init>' && descriptor === '(Ljava/lang/ThreadGroup;Ljava/lang/Runnable;Ljava/lang/String;JZ)V')) ||
    (['java/lang/StringBuffer','java/lang/StringBuilder'].includes(owner) && name === 'compareTo') ||
    (owner === 'java/lang/invoke/MethodHandles' && ['byteArrayViewVarHandle','byteBufferViewVarHandle',
      'filterValue','filterCoordinates','insertCoordinates','dropCoordinates','permuteCoordinates','collectCoordinates'].includes(name)));
  assert.equal(platform.length,14);
  const shuffle = identity.filter(([owner,name,descriptor]) =>
    owner === 'java/util/Collections' && name === 'shuffle' &&
    descriptor === '(Ljava/util/List;Ljava/util/random/RandomGenerator;)V');
  assert.equal(shuffle.length,1);
  const beforeCore = identity.filter(row => !platform.includes(row) && !shuffle.includes(row)).filter(([owner,name,descriptor]) =>
    !mirrorApi(owner, name, descriptor) &&
    !isLoaderApi(owner, name, descriptor) &&
    name !== 'accessFlags' && !unitMethod(owner,name,descriptor) &&
    !(owner === 'java/time/Duration' && name === 'truncatedTo' && descriptor === '(Ljava/time/temporal/TemporalUnit;)Ljava/time/Duration;') &&
    !outputClasses.includes(owner) && owner !== 'java/io/Console' && !valueDescriptor(owner,name) &&
    !regexMethod(owner,name) && !numericMethod(owner,name,descriptor) && !coreLibraryMethod(owner,name,descriptor));
  assert.equal(beforeCore.length, 483);
  const earlier = beforeCore.filter(([owner,name]) => !additions.includes(owner) &&
    !(owner === 'java/nio/MappedByteBuffer' && name !== 'force'));
  assert.equal(identity.filter(([owner]) => owner.startsWith('java/util/concurrent/Comple')).length,28);
  const added = beforeCore.filter(row => !earlier.includes(row));
  assert.equal(added.filter(([owner]) => owner === 'java/util/Arrays').length,59);
  assert.equal(added.filter(([owner]) => owner.startsWith('java/util/concurrent/atomic/')).length,91);
  assert.equal(added.filter(([owner]) => owner.startsWith('java/nio/')).length,134);
  const e1Identity = earlier.filter(([owner, name]) => !(owner === 'java/util/ServiceLoader' && (name === 'findFirst' || name === 'stream')));
  assert.equal(e1Identity.length, 169);
  const d4Identity = e1Identity.filter(([className]) => !sequences.includes(className));
  assert.equal(d4Identity.length, 152);
  const d2Identity = d4Identity.filter(([className, name, descriptor]) => !(className === 'java/lang/ref/Reference' &&
    (name === 'refersTo' && descriptor === '(Ljava/lang/Object;)Z' || name === 'enqueue' && descriptor === '()Z')));
  assert.equal(d2Identity.length, 150);
  assert.equal(createHash('sha256').update(JSON.stringify(d2Identity)).digest('hex'),
    '4988c84aa1c2cbab43ceba499970c6974d0cd90581e7871cfe9fd18f0fcee4ef');
  const priorIdentity = d2Identity.filter(([className, name, descriptor]) =>
    !lifecycle(className, name, descriptor) &&
    !isNominalConstantDelegate(className, name) &&
    !isHiddenClassDelegate(className, name) &&
    !isVarHandleDelegate(className, name, descriptor) &&
    !(className === 'java/lang/invoke/MethodHandles' && name === 'filterArguments' &&
      descriptor === filterArgumentsDescriptor) &&
    !(className === 'java/lang/invoke/MethodHandle' && name === 'withVarargs' &&
      descriptor === withVarargsDescriptor) &&
    !(className === 'java/lang/invoke/MethodHandleImpl' && name === 'checkSpreadArgument' &&
      descriptor === spreadArgumentDescriptor));
  assert.equal(priorIdentity.length, 113);
  assert.equal(createHash('sha256').update(JSON.stringify(priorIdentity)).digest('hex'),
    '6aa35a51cad536fa26de66219269564fbb4124f8fbea8a2058d34b2fd937d420');
  // The original 112 generated bodies retain their pre-StackMapTable identity;
  // neither the wildcard overlay nor the filter delegate rewrites another body.
  const previousIdentity = priorIdentity.filter(([className, name]) =>
    className !== 'sun/reflect/annotation/AnnotatedTypeFactory$AnnotatedWildcardTypeImpl' ||
    name !== 'getAnnotatedUpperBounds');
  assert.equal(previousIdentity.length, 112);
  assert.equal(createHash('sha256').update(JSON.stringify(previousIdentity)).digest('hex'),
    '74ad687fb07685b7c66dec51de7b8d7c6249e987ceb50b5f9f88014621b1ef30');
  for (const name of ['java/lang/Object', 'java/lang/reflect/AnnotatedElement', 'java/lang/reflect/Type']) {
    const original = execFileSync('unzip', ['-p', rtJar, name + '.class'], {timeout: 10000});
    assert.deepEqual(applyModernBootstrapOverlays('L' + name + ';', original), original);
  }
});

test('Reference.refersTo compares referent identity and enqueue clears before the complete stock queue operation', () => {
  const {beforeLayout, afterLayout, original, overlaid} = referenceOverlay;
  const entries = inventory.generated.filter(e => e.className === 'java/lang/ref/Reference');
  const lookup = entries.find(e => e.member.name === 'refersTo');
  const enqueue = entries.find(e => e.member.name === 'enqueue');
  const ref = lookup.member;
  assert.equal(ref.flags, 0x0011);
  assert.equal(ref.descriptor, '(Ljava/lang/Object;)Z');
  assert.deepEqual(ref.attributes.entries.map(a => a.name), ['Code', 'Signature']);
  const signature = ref.attributes.entries[1];
  assert.equal(signature.length, 2);
  assert.equal(afterLayout.pool[overlaid.readUInt16BE(signature.body)].value, '(TT;)Z');
  assert.deepEqual([ref.code.maxStack, ref.code.maxLocals, ref.code.handlerCount], [2, 2, 0]);
  assert.deepEqual(ref.code.attributes.entries.map(a => a.name), ['StackMapTable']);
  const decoded = decodeMethodCode(lookup.input);
  assert.deepEqual(decoded.instructions.map(i => i.opcode), [0x2a, 0xb4, 0x2b, 0xa6, 0x04, 0xac, 0x03, 0xac]);
  assert.deepEqual(decoded.instructions[3].branchTargets, [10]);
  const field = lookup.input.constantPool.get(decoded.instructions[1].cpIndex);
  assert.equal(field.classInfo.name, 'Ljava/lang/ref/Reference;');
  assert.equal(field.nameAndTypeInfo.name, 'referent');
  assert.equal(field.nameAndTypeInfo.descriptor, 'Ljava/lang/Object;');
  assert.equal(enqueue.member.flags, 1);
  assert.equal(enqueue.member.descriptor, '()Z');
  const {maxStack, maxLocals, handlerCount} = enqueue.member.code;
  assert.deepEqual([maxStack, maxLocals, handlerCount], [2, 1, 0]);
  const operation = decodeMethodCode(enqueue.input).instructions;
  assert.deepEqual(operation.map(i => i.opcode), [0x2a, 0x01, 0xb5, 0x2a, 0xb4, 0x2a, 0xb6, 0xac]);
  assert.equal(operation[2].cpIndex, decoded.instructions[1].cpIndex);
  const queue = enqueue.input.constantPool.get(operation[6].cpIndex);
  assert.equal(queue.classInfo.name, 'Ljava/lang/ref/ReferenceQueue;');
  assert.equal(queue.nameAndTypeInfo.name, 'enqueue');
  assert.equal(queue.nameAndTypeInfo.descriptor, '(Ljava/lang/ref/Reference;)Z');
  for (const old of beforeLayout.methods.entries) {
    if (old.name === 'enqueue') {
      const start = old.code.instructionsOffset;
      assert.deepEqual(enqueue.bytes.subarray(5), original.subarray(start, start + old.code.codeLength));
    } else {
      const next = afterLayout.methods.entries.find(m => m.name === old.name && m.descriptor === old.descriptor);
      assert.deepEqual(overlaid.subarray(next.start, next.end), original.subarray(old.start, old.end));
    }
  }
});

for (const [operation, result] of [['findFirst', 'Optional'], ['stream', 'stream/Stream']]) {
  test('ServiceLoader.' + operation + ' passes its receiver to service discovery', () => {
    const {input} = inventory.generated.find(e => e.className === 'java/util/ServiceLoader' && e.member.name === operation);
    const {instructions} = decodeMethodCode(input);
    assert.deepEqual(instructions.map(i => i.opcode), [0x2a, 0xb8, 0xb0]);
    const target = input.constantPool.get(instructions[1].cpIndex);
    assert.equal(target.classInfo.name, 'Ljava/util/DoppioLayerServices;');
    assert.equal(target.nameAndTypeInfo.name, operation);
    assert.equal(target.nameAndTypeInfo.descriptor, '(Ljava/util/ServiceLoader;)Ljava/util/' + result + ';');
  });
}

test('E1 dispatches each bridge virtually and gives instance delegates their original receivers', () => {
  for (const [owner, total] of sequences.map((name, i) => [name, [5, 4, 5, 4][i]])) {
    const methods = inventory.generated.filter(entry => entry.className === owner);
    assert.equal(methods.length, total);
    if (owner === 'java/util/Collections') {
      const factories = methods.filter(({member}) => member.name === 'newSequencedSetFromMap');
      assert.equal(factories.length, 1);
      const {member} = factories[0];
      assert.equal(member.descriptor, '(Ljava/util/SequencedMap;)Ljava/util/SequencedSet;');
      assert.equal(member.code.maxLocals, 1);
    }
    for (const {member, input} of methods) {
      const {instructions} = decodeMethodCode(input);
      const invoke = instructions.at(-2);
      const target = input.constantPool.get(invoke.cpIndex);
      assert.equal(target.nameAndTypeInfo.name, member.name);
      if (member.flags === 0x1041) {
        assert.equal(member.name, 'reversed');
        assert.equal(invoke.opcode, 0xb6);
        assert.equal(target.classInfo.name, 'L' + owner + ';');
        assert.equal(target.nameAndTypeInfo.descriptor,
          owner.endsWith('LinkedList') ? '()Ljava/util/LinkedList;' : '()Ljava/util/SequencedSet;');
      } else {
        const stat = owner.endsWith('Collections') || member.name.startsWith('new');
        assert.equal(member.flags, stat ? 9 : 1);
        assert.equal(invoke.opcode, 0xb8);
        assert.equal(target.classInfo.name, 'Ljava/util/Doppio' + (owner.endsWith('Collections') ?
          (member.name === 'shuffle' ? 'Utilities' : 'SequencedCollections') : owner.endsWith('LinkedList') ? 'LinkedList' : 'LinkedHash') + ';');
        assert.equal(target.nameAndTypeInfo.descriptor, stat ? member.descriptor :
          '(L' + owner + ';' + member.descriptor.slice(1));
      }
    }
  }
});

test('D2 declarations bind exact helper calls and use the same concrete class for identity and daemon checks', () => {
  for (const [owner, name, descriptor, flags] of lifecycleMethods) {
    const {member, input} = inventory.generated.find(item => item.className === owner &&
      item.member.name === name && item.member.descriptor === descriptor);
    assert.equal(member.flags, flags);
    const {instructions} = decodeMethodCode(input);
    const pool = input.constantPool;
    if (name === 'isVirtual' || name === 'setDaemon') {
      const test = instructions.find(instruction => instruction.opcode === 0xc1);
      assert.equal(pool.get(test.cpIndex).name, 'Ljava/lang/Thread$DoppioVirtual;');
      if (name === 'setDaemon') {
        const alias = pool.get(instructions.at(-2).cpIndex);
        assert.equal(alias.classInfo.name, 'Ljava/lang/Thread;');
        assert.equal(alias.nameAndTypeInfo.name, 'doppioSetDaemonBase');
        assert.equal(alias.nameAndTypeInfo.descriptor, '(Z)V');
      }
      continue;
    }
    const call = instructions.at(-2);
    assert.equal(call.opcode, 0xb8);
    const target = pool.get(call.cpIndex);
    assert.equal(target.classInfo.name, owner === 'java/lang/Thread' ?
      'Ljava/lang/Thread$DoppioBuilders;' : 'Ljava/util/concurrent/DoppioPerTaskExecutor;');
    assert.equal(target.nameAndTypeInfo.name, name);
    assert.equal(target.nameAndTypeInfo.descriptor, flags & 8 ? descriptor : '(L' + owner + ';' + descriptor.slice(1));
  }
});

test('six VarHandle factories are parsed public delegates with exact descriptors and declared metadata', () => {
  for (const [className, name, descriptor, argumentsCount, signature, exceptions] of varHandleFactories) {
    const entry = inventory.generated.find(candidate => candidate.className === className &&
      candidate.member.name === name && candidate.member.descriptor === descriptor);
    assert.ok(entry, name + ': parsed Code instead of a native trap');
    const {member, input} = entry, pool = input.constantPool;
    const lookup = className.endsWith('$Lookup');
    assert.equal(member.flags, lookup ? 0x0001 : 0x0009);
    assert.equal(member.code.maxStack, argumentsCount);
    assert.equal(member.code.maxLocals, argumentsCount);
    assert.equal(member.code.handlerCount, 0);
    assert.deepEqual(member.code.attributes.entries, []);
    assert.deepEqual(member.attributes.entries.map(attribute => attribute.name),
      ['Code', ...(signature ? ['Signature'] : []), ...(exceptions.length ? ['Exceptions'] : [])]);
    const decoded = decodeMethodCode(input);
    assert.deepEqual(decoded.instructions.map(instruction => instruction.opcode),
      [...Array.from({length: argumentsCount}, (_, index) => 0x2a + index), 0xb8, 0xb0]);
    const target = pool.get(decoded.instructions[argumentsCount].cpIndex);
    assert.equal(target.classInfo.name, 'Ljava/lang/invoke/DoppioVarHandles;');
    assert.equal(target.nameAndTypeInfo.name, name);
    assert.equal(target.nameAndTypeInfo.descriptor,
      lookup ? '(Ljava/lang/invoke/MethodHandles$Lookup;' + descriptor.slice(1) : descriptor);
    // Parse the emitted attribute payloads rather than trusting source declarations.
    const owner = lookup ? lookupVirtualOverlay : filterArgumentsOverlay;
    const signatureAttribute = member.attributes.entries.find(attribute => attribute.name === 'Signature');
    if (signature) assert.equal(owner.pool[owner.overlaid.readUInt16BE(signatureAttribute.body)].value, signature);
    const exceptionAttribute = member.attributes.entries.find(attribute => attribute.name === 'Exceptions');
    if (exceptions.length) {
      const count = owner.overlaid.readUInt16BE(exceptionAttribute.body);
      assert.equal(count, exceptions.length);
      assert.deepEqual(Array.from({length: count}, (_, index) => {
        const constant = owner.pool[owner.overlaid.readUInt16BE(exceptionAttribute.body + 2 + 2 * index)];
        return owner.pool[constant.first].value;
      }), exceptions);
    }
  }
});

test('Lookup findVirtual routes through a public parsed delegate but preserves the complete stock body privately', () => {
  assert.ok(lookupVirtualOverlay && lookupVirtualAlias);
  const {original, overlaid, old, member, pool} = lookupVirtualOverlay;
  const alias = lookupVirtualAlias.member;
  assert.equal(member.flags, old.flags);
  assert.equal(alias.flags, 0x0002);
  assert.equal(alias.descriptorIndex, old.descriptorIndex);
  assert.deepEqual(overlaid.subarray(alias.start + 4, alias.end), original.subarray(old.start + 4, old.end),
    'alias changes only access flags/name, preserving complete Code and non-Code attributes');
  const retained = (bytes, attributes) => attributes.entries.filter(attribute => attribute.name !== 'Code')
    .map(attribute => ({name: attribute.name, bytes: bytes.subarray(attribute.start, attribute.end)}));
  assert.deepEqual(retained(overlaid, member.attributes), retained(original, old.attributes));
  const entry = inventory.generated.find(candidate => candidate.className === 'java/lang/invoke/MethodHandles$Lookup' &&
    candidate.member.name === 'findVirtual' && candidate.member.descriptor === virtualDescriptor);
  assert.deepEqual(decodeMethodCode(entry.input).instructions.map(instruction => instruction.opcode),
    [0x2a, 0x2b, 0x2c, 0x2d, 0xb8, 0xb0]);
  assert.equal(member.code.maxStack, 4);
  assert.equal(member.code.maxLocals, 4);
  assert.equal(member.code.handlerCount, 0);
  const ref = pool[entry.bytes.readUInt16BE(5)], nameAndType = pool[ref.second];
  assert.equal(pool[pool[ref.first].first].value, 'java/lang/invoke/DoppioVarHandles');
  assert.equal(pool[nameAndType.first].value, 'findVirtual');
  assert.equal(pool[nameAndType.second].value,
    '(Ljava/lang/invoke/MethodHandles$Lookup;' + virtualDescriptor.slice(1));
});

test('withVarargs is a public nonfinal instance method with an exact parsed Code delegate', () => {
  assert.ok(withVarargsOverlay);
  const {member, pool} = withVarargsOverlay;
  assert.equal(member.flags, 0x0001, 'public, nonfinal, nonnative and nonvarargs');
  assert.deepEqual(member.attributes.entries.map(attribute => attribute.name), ['Code']);
  assert.equal(member.code.maxStack, 2);
  assert.equal(member.code.maxLocals, 2);
  assert.equal(member.code.handlerCount, 0);
  assert.deepEqual(member.code.attributes.entries, []);
  const entry = inventory.generated.find(candidate => candidate.className === 'java/lang/invoke/MethodHandle' &&
    candidate.member.name === 'withVarargs' && candidate.member.descriptor === withVarargsDescriptor);
  assert.ok(entry, 'parsed generated Code, not a native trap');
  const decoded = decodeMethodCode(entry.input);
  assert.deepEqual(decoded.instructions.map(instruction => instruction.opcode), [0x2a, 0x1b, 0xb8, 0xb0]);
  assert.equal(entry.bytes.length, 6);
  const target = pool[decoded.instructions[2].cpIndex];
  assert.equal(target?.tag, 10);
  assert.equal(pool[target.first]?.tag, 7);
  assert.equal(pool[pool[target.first].first]?.tag, 1);
  assert.equal(pool[pool[target.first].first].value, 'java/lang/invoke/DoppioMethodHandleVarargs');
  const nameAndType = pool[target.second];
  assert.equal(nameAndType?.tag, 12);
  assert.equal(pool[nameAndType.first]?.tag, 1);
  assert.equal(pool[nameAndType.first].value, 'withVarargs');
  assert.equal(pool[nameAndType.second]?.tag, 1);
  assert.equal(pool[nameAndType.second].value, '(Ljava/lang/invoke/MethodHandle;Z)Ljava/lang/invoke/MethodHandle;');
});

test('positive-length null spreading changes only its branch and retains all non-null Code paths', () => {
  assert.ok(spreadArgumentOverlay && spreadArgumentOverlay.old?.code);
  const {original, overlaid, old, member, pool} = spreadArgumentOverlay;
  assert.equal(member.flags, old.flags);
  assert.equal(member.flags, 0x0008, 'package-private static and nonnative');
  assert.equal(member.nameIndex, old.nameIndex);
  assert.equal(member.descriptorIndex, old.descriptorIndex);
  assert.equal(member.code.maxStack, old.code.maxStack);
  assert.equal(member.code.maxLocals, old.code.maxLocals);
  assert.equal(member.code.handlerCount, 0);
  const retainedAttributes = (bytes, attributes, omitted) => attributes.entries
    .filter(attribute => attribute.name !== omitted)
    .map(attribute => ({name: attribute.name, bytes: bytes.subarray(attribute.start, attribute.end)}));
  assert.deepEqual(retainedAttributes(overlaid, member.attributes, 'Code'),
    retainedAttributes(original, old.attributes, 'Code'));
  assert.deepEqual(retainedAttributes(overlaid, member.code.attributes, 'StackMapTable'),
    retainedAttributes(original, old.code.attributes, 'StackMapTable'), 'original line-number bytes remain unchanged');
  const entry = inventory.generated.find(candidate => candidate.className === 'java/lang/invoke/MethodHandleImpl' &&
    candidate.member.name === 'checkSpreadArgument' && candidate.member.descriptor === spreadArgumentDescriptor);
  assert.ok(entry, 'parsed generated Code, not a native trap');
  const originalBytes = original.subarray(old.code.instructionsOffset,
    old.code.instructionsOffset + old.code.codeLength);
  assert.equal(originalBytes.length, 68);
  assert.equal(entry.bytes.length, 76);
  assert.deepEqual(entry.bytes.subarray(0, 6), originalBytes.subarray(0, 6));
  assert.deepEqual(entry.bytes.subarray(8, 68), originalBytes.subarray(8, 68));
  assert.equal(originalBytes.readUInt16BE(6), 40);
  assert.equal(entry.bytes.readUInt16BE(6), 63);
  const decoded = decodeMethodCode(entry.input);
  assert.deepEqual(decoded.instructions.find(instruction => instruction.pc === 5).branchTargets, [68]);
  const appended = decoded.instructions.filter(instruction => instruction.pc >= 68);
  assert.deepEqual(appended.map(instruction => instruction.opcode), [0xbb, 0x59, 0xb7, 0xbf]);
  const npeClass = pool[appended[0].cpIndex];
  assert.equal(npeClass?.tag, 7);
  assert.equal(pool[npeClass.first]?.value, 'java/lang/NullPointerException');
  const constructor = pool[appended[2].cpIndex];
  assert.equal(constructor?.tag, 10);
  assert.equal(constructor.first, appended[0].cpIndex);
  const nameAndType = pool[constructor.second];
  assert.equal(nameAndType?.tag, 12);
  assert.equal(pool[nameAndType.first]?.value, '<init>');
  assert.equal(pool[nameAndType.second]?.value, '()V');
  for (const frame of decoded.stackMapFrames) {
    assert.equal(frame.entry.localsTypes.length, 2);
    assert.equal(frame.entry.localsTypes[0].className, 'Ljava/lang/Object;');
    assert.equal(frame.entry.localsTypes[1].tag, 1, 'second local is int');
  }
});

test('the null-spread overlay fails closed for an unexpected stock branch or stack-map shape', () => {
  assert.ok(spreadArgumentOverlay && spreadArgumentOverlay.old?.code);
  const {original, old} = spreadArgumentOverlay;
  const changedBranch = Buffer.from(original);
  changedBranch.writeUInt16BE(39, old.code.instructionsOffset + 6);
  assert.throws(() => applyModernBootstrapOverlays('Ljava/lang/invoke/MethodHandleImpl;', changedBranch),
    /Unsupported stock spread argument Code shape/);
  const changedFrames = Buffer.from(original);
  const frames = old.code.attributes.entries.find(attribute => attribute.name === 'StackMapTable');
  assert.ok(frames);
  changedFrames[frames.body + 2] = 8;
  assert.throws(() => applyModernBootstrapOverlays('Ljava/lang/invoke/MethodHandleImpl;', changedFrames),
    /Unsupported stock spread argument stack-map shape/);
});

test('filterArguments retains public static varargs metadata and delegates its exact parsed Code body', () => {
  assert.ok(filterArgumentsOverlay && filterArgumentsOverlay.old?.code, 'stock public filterArguments method exists');
  const {original, overlaid, old, member, pool} = filterArgumentsOverlay;
  assert.equal(member.flags, old.flags, 'preserve all original access flags');
  assert.equal(member.flags, 0x0089, 'public static varargs, non-native and non-abstract');
  const attributes = (bytes, method) => method.attributes.entries.filter(attribute => attribute.name !== 'Code')
    .map(attribute => ({name: attribute.name, bytes: bytes.subarray(attribute.start, attribute.end)}));
  assert.deepEqual(attributes(overlaid, member), attributes(original, old), 'preserve original non-Code attributes');
  assert.equal(member.code.maxStack, 3);
  assert.equal(member.code.maxLocals, 3);
  assert.equal(member.code.handlerCount, 0);
  assert.deepEqual(member.code.attributes.entries, [], 'straight-line delegate needs no nested Code attributes');
  const entry = inventory.generated.find(candidate => candidate.className === 'java/lang/invoke/MethodHandles' &&
    candidate.member.name === 'filterArguments' && candidate.member.descriptor === filterArgumentsDescriptor);
  assert.ok(entry, 'replacement is a parsed generated Code body, not a native trap');
  const decoded = decodeMethodCode(entry.input);
  assert.deepEqual(decoded.instructions.map(instruction => instruction.opcode), [0x2a, 0x1b, 0x2c, 0xb8, 0xb0],
    'aload_0, iload_1, aload_2, invokestatic, areturn');
  assert.equal(entry.bytes.length, 7, 'exact delegate instruction count and operand size');
  const target = pool[decoded.instructions[3].cpIndex];
  assert.equal(target?.tag, 10, 'invokestatic uses an actual Methodref');
  assert.equal(pool[target.first]?.tag, 7, 'exact helper Class operand');
  assert.equal(pool[pool[target.first].first]?.tag, 1);
  assert.equal(pool[pool[target.first].first].value, 'java/lang/invoke/DoppioMethodHandles');
  const nameAndType = pool[target.second];
  assert.equal(nameAndType?.tag, 12, 'exact helper NameAndType operand');
  assert.equal(pool[nameAndType.first]?.tag, 1);
  assert.equal(pool[nameAndType.first].value, 'filterArguments');
  assert.equal(pool[nameAndType.second]?.tag, 1);
  assert.equal(pool[nameAndType.second].value, filterArgumentsDescriptor);
});

test('the package-private stock filterArgument helper and all its metadata remain unchanged', () => {
  assert.ok(stockFilterArgument && stockFilterArgument.old?.code, 'stock filterArgument helper exists');
  const {original, overlaid, old, member} = stockFilterArgument;
  assert.equal(old.flags & 0x0007, 0, 'stock helper is package-private');
  assert.equal(member.flags, old.flags);
  assert.deepEqual(overlaid.subarray(member.start, member.end), original.subarray(old.start, old.end),
    'preserve the whole stock method, including Code and non-Code attributes');
  assert.ok(!inventory.generated.some(entry => entry.className === 'java/lang/invoke/MethodHandles' &&
    entry.member.name === 'filterArgument'), 'stock helper is not redirected or regenerated');
});

test('sixteen branchful overlays declare all 52 full frames at exact instruction boundaries', () => {
  const found = new Map();
  let frameCount = 0;
  for (const entry of inventory.generated) {
    const decoded = decodeMethodCode(entry.input);
    const branchful = decoded.instructions.some(instruction => instruction.branchTargets.length > 0);
    if (!branchful) continue;
    const id = frameKey(entry.className, entry.member);
    const pcs = decoded.stackMapFrames.map(frame => frame.pc);
    found.set(id, pcs);
    frameCount += pcs.length;
    for (const frame of decoded.stackMapFrames) {
      assert.equal(frame.entry.stackTypes.length, 0, id);
      assert.equal(frame.entry.type, StackMapTableEntryType.FULL_FRAME, 'explicit full frames keep metadata reviewable');
    }
  }
  assert.deepEqual(found, expectedFrames);
  assert.equal(frameCount, 52);
});

test('removing overlay frames is rejected for every branchful bootstrap method', () => {
  let rejected = 0;
  for (const {className, member, input} of inventory.generated) {
    if (!expectedFrames.has(frameKey(className, member))) continue;
    const original = input.declaredCode;
    const withoutFrames = {...input, declaredCode: new Code(original.getMaxStack(), original.getMaxLocals(),
      original.exceptionHandlers.slice(), [], Buffer.from(original.getCode()))};
    assert.throws(() => verifyMethodTypes(withoutFrames, decodeMethodCode(withoutFrames)),
      error => error instanceof BytecodeVerificationError && /stack-map frame/.test(error.message),
      className + '.' + member.name);
    rejected++;
  }
  assert.equal(rejected, 16, 'bootstrap identity must not exempt missing frames');
});

function verifyAll(entries) {
  const failures = [];
  let obligations = 0;
  for (const entry of entries) {
    try {
      const result = verifyMethodTypes(entry.input, decodeMethodCode(entry.input));
      assert.equal(result.policy, 'stack-map');
      assert.ok(result.checkedInstructions > 0);
      obligations += result.obligations.length;
    } catch (error) {
      failures.push(entry.className + '.' + entry.member.name + ': ' + error.message);
    }
  }
  return {failures, obligations};
}

test('every generated overlay body passes pure decoding and type checking without bootstrap exemptions', t => {
  const {failures, obligations} = verifyAll(inventory.generated);
  assert.deepEqual(failures, []);
  assert.ok(obligations > 0, 'symbolic obligations are retained, not bypassed or claimed discharged');
  t.diagnostic('628 generated methods checked; ' + obligations + ' metadata obligations remain for linking');
});

test('all original and generated Code methods in transformed bootstrap classes pass pure verification', t => {
  assert.equal(inventory.all.length, 3499);
  const {failures, obligations} = verifyAll(inventory.all);
  assert.deepEqual(failures, []);
  t.diagnostic('3499 methods checked; ' + obligations + ' metadata obligations remain for linking');
});
