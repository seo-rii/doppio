'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const special = new Set(['java/lang/System$Logger.java', 'java/lang/System$DoppioLogger.java',
  'java/lang/System$LoggerFinder.java', 'java/lang/DoppioSystem.java', 'sun/invoke/util/VerifyAccess.java']);
const supportEntries = [
  'java/nio/Buffer.class', 'java/nio/ByteBuffer.class', 'java/nio/Bits.class',
  ...['Char','Short','Int','Long','Float','Double'].flatMap(type => ['java/nio/'+type+'Buffer.class',
    ...['B','L','RB','RL'].map(order => 'java/nio/ByteBufferAs'+type+'Buffer'+order+'.class')]),
  'sun/nio/cs/StreamEncoder.class', 'java/time/format/', 'java/time/zone/Ser.class',
  'java/rmi/', 'sun/rmi/', 'javax/management/',
  // The protected-provider adapters must use the SDK package-private getImpl methods.
  'java/net/Socket.class', 'java/net/ServerSocket.class', 'java/net/DatagramSocket.class',
  'sun/nio/ch/DirectBuffer.class',
  'javax/naming/NamingException.class', 'javax/naming/Name.class',
  // Desktop signatures and supertypes are supplied by the unchanged SDK.
  'sun/java2d/pipe/Region.class', 'sun/java2d/pipe/SpanIterator.class',
  'java/awt/', 'sun/awt/', 'sun/font/', 'java/beans/', 'javax/accessibility/', 'javax/print/attribute/', 'javax/swing/',
  'javax/security/auth/kerberos/KerberosPrincipal.class',
  'javax/security/auth/kerberos/KeyImpl.class',
  // XML shims use the retained JAXP providers, DOM/SAX contracts and
  // Xalan node-set results. The compiler support tree is never packaged.
  'javax/xml/', 'org/w3c/dom/', 'org/xml/sax/', 'com/sun/org/apache/xpath/internal/',
  'javax/imageio/', 'javax/sound/sampled/',
  'java/sql/Connection.class', 'java/sql/SQLException.class', 'java/sql/SQLType.class',
  'java/sql/Wrapper.class', 'javax/sql/PooledConnection.class', 'javax/sql/XAConnection.class',
  // Compile the model replacements against unchanged Java 8 language-model
  // interfaces and their compiler API dependencies. Only source outputs ship.
  'javax/lang/model/', 'javax/annotation/processing/', 'javax/tools/',
  'java/lang/Package.class', 'java/lang/Thread.class', 'java/lang/ThreadLocal.class', 'java/util/ServiceLoader.class',
  'java/util/HashMap.class', 'java/util/HashMap$Node.class', 'java/util/HashMap$TreeNode.class',
  'java/util/regex/Matcher.class', 'java/util/regex/Pattern.class',
  'java/util/Locale.class', 'sun/util/locale/BaseLocale.class', 'sun/util/locale/LocaleExtensions.class',
  'java/util/LinkedHashMap.class', 'java/util/LinkedHashMap$Entry.class',
  ...['Streams', 'Streams$ConcatSpliterator', 'Streams$ConcatSpliterator$OfPrimitive',
    'Streams$ConcatSpliterator$OfRef', 'Streams$ConcatSpliterator$OfInt', 'Streams$ConcatSpliterator$OfLong',
    'Streams$ConcatSpliterator$OfDouble', 'AbstractPipeline', 'ReferencePipeline', 'ReferencePipeline$StatelessOp',
    'PipelineHelper', 'StreamShape', 'StreamOpFlag', 'Sink', 'Sink$ChainedReference',
    'Node', 'Node$Builder', 'TerminalOp', 'TerminalSink']
    .map(name => 'java/util/stream/' + name + '.class'),
  'java/lang/ThreadLocal$ThreadLocalMap.class', 'java/nio/file/FileTreeIterator.class', 'java/nio/file/FileTreeWalker.class',
  'java/nio/file/FileTreeWalker$1.class', 'java/nio/file/FileTreeWalker$DirectoryNode.class',
  'java/nio/file/FileTreeWalker$Event.class', 'java/nio/file/FileTreeWalker$EventType.class'];
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const slash = value => value.split(path.sep).join('/');

function sourceFiles(directory) {
  const files = [];
  for (const name of fs.readdirSync(directory).sort()) {
    if (name === 'out') continue;
    const filename = path.join(directory, name), stat = fs.lstatSync(filename);
    assert.ok(!stat.isSymbolicLink(), 'Compiler source closure never follows a symbolic link');
    if (stat.isDirectory()) files.push(...sourceFiles(filename));
    else if (name.endsWith('.java')) { assert.ok(stat.isFile()); files.push(filename); }
  }
  return files;
}

// The print pair needs sealing. Swing text helpers need the modern TextUI
// API and package access to the desktop view tree.
const isDesktop17 = relative =>
  /^javax\/swing\/text\/Doppio(Layout|Views)\.(java|class)$/.test(relative) ||
  /^javax\/swing\/DoppioSwing\.(java|class)$/.test(relative) ||
  /^(javax\/print\/attribute\/standard\/OutputBin|sun\/print\/CustomOutputBin)\.(java|class)$/.test(relative) ||
  /^javax\/swing\/plaf\/(basic\/DoppioText|multi\/DoppioMultiText)\.(java|class)$/.test(relative);
// Release 17 supplies the actual boxed/String nominal interfaces for compiler bridges.
const implementation = 'jdk/internal/doppio/classfile';
const isFacade = relative => relative.startsWith('java/lang/classfile/') ||
  relative.startsWith(implementation + '/');

function facadeFile(output, relative, prefix = 'java/lang/classfile') {
  const name = path.posix.basename(relative);
  return name.startsWith('Doppio') ? path.join(output, implementation, name + '.class') :
    path.join(output, prefix, relative + '.class');
}

/** Shared production and diagnostic compiler. Tests omit the host-only declarations. */
function compileClassFileMetadata({root, classlib, output, support, inputs, checked, includeSpecial = false}) {
  const relative = file => slash(path.relative(classlib, file));
  const expected = sourceFiles(classlib).filter(file => includeSpecial || !special.has(relative(file)));
  if (inputs === undefined) inputs = expected;
  assert.deepEqual([...inputs].sort(), [...expected].sort(), 'Exact retained source closure, not a hand-picked substitute');
  assert.equal(new Set(inputs).size, inputs.length, 'Source closure contains no duplicates');
  assert.deepEqual(fs.readdirSync(output), [], 'Compilation starts without stale implementation classes');
  const sourceHashes = inputs.map(file => [file, sha(fs.readFileSync(file))]);
  const runtime = path.join(root, 'vendor/java_home/lib/rt.jar'), runtimeHash = sha(fs.readFileSync(runtime));
  const desktop = inputs.filter(file => isDesktop17(relative(file)));
  const shims = inputs.filter(file => !special.has(relative(file)) && !isFacade(relative(file)) && !isDesktop17(relative(file)));
  const facade = inputs.filter(file => isFacade(relative(file)));
  const host = inputs.filter(file => special.has(relative(file)));
  assert.ok(shims.length && facade.some(file => relative(file).startsWith(implementation + '/')));
  assert.equal(host.length, includeSpecial ? special.size : 0);
  const operations = [
    {command: 'jar', arguments: ['--extract', '--file', runtime, ...supportEntries], cwd: support},
    {command: 'javac', arguments: ['-J-Dfile.encoding=UTF8', '--release', '9', '-implicit:none',
      '--patch-module', 'java.base=' + classlib + path.delimiter + support, '-d', output, ...shims], cwd: root},
    {command: 'javac', arguments: ['-J-Dfile.encoding=UTF8', '--release', '17', '-implicit:none',
      '--patch-module', 'java.base=' + output + path.delimiter + classlib, '-d', output, ...facade], cwd: root},
    {command: 'javac', arguments: ['-J-Dfile.encoding=UTF8', '--release', '17', '-implicit:none',
      '--patch-module', 'java.desktop=' + classlib, '-d', output, ...desktop], cwd: root}
  ];
  // Isolate the binary-named System members from the host JDK's nested types.
  // Only this compilation reads the logging module for the built-in adapter.
  if (includeSpecial) operations.push({command: 'javac', arguments: [
    '-J-Dfile.encoding=UTF8', '-source', '9', '-target', '9', '-implicit:none',
    '--add-modules', 'java.logging', '--add-reads', 'java.base=java.logging',
    '--patch-module', 'java.base=' + [path.join(classlib, 'java/lang'), path.join(classlib, 'sun/invoke/util')].join(path.delimiter),
    '-d', output, ...host], cwd: root});
  for (const operation of operations) checked(operation.command, operation.arguments, operation.cwd);
  assert.deepEqual(inputs.map(file => [file, sha(fs.readFileSync(file))]), sourceHashes,
    'Source declarations were not rewritten to force a compiler ABI');
  assert.equal(sha(fs.readFileSync(runtime)), runtimeHash, 'Retained SDK/runtime JAR was not modified');
  const emitted = new Set();
  for (const item of fs.readdirSync(output, {recursive: true})) {
    const filename = path.join(output, item), stat = fs.lstatSync(filename);
    assert.ok(!stat.isSymbolicLink());
    if (stat.isDirectory()) continue;
    assert.ok(stat.isFile() && item.endsWith('.class'));
    const bytes = fs.readFileSync(filename);
    assert.equal(bytes.readUInt32BE(0), 0xcafebabe, item);
    assert.equal(bytes.readUInt32BE(4), isFacade(slash(item)) || isDesktop17(slash(item)) ? 61 : 53, item);
    emitted.add(slash(item));
  }
  for (const file of inputs) assert.ok(emitted.has(relative(file).replace(/\.java$/, '.class')), file);
  return {inputs, sourceHashes, runtimeHash, operations};
}


/** Run the real CLI/JVM API and check its actual successful-definition providers.
 * Class.getResource is a separate resource path, not proof of a loaded class's
 * defining classpath item. getPackages records those items after defineClass.
 */
function runClassFileMetadataGuest({root, output, diagnostic, className, checked,
  timeout = 60000, requiredPackages = ['java/lang/classfile']}) {
  assert.ok(path.isAbsolute(output) && path.isAbsolute(diagnostic));
  assert.ok(requiredPackages.length > 0);
  assert.ok(requiredPackages.every(name => name === implementation || name === 'java/lang/constant' || name === 'java/lang/classfile' || name.startsWith('java/lang/classfile/')));
  const options = {runtime: path.join(root, 'build/release-cli'), output, diagnostic, className, requiredPackages};
  const script = `
    'use strict';
    const assert=require('node:assert/strict'),os=require('node:os'),path=require('node:path');
    const options=${JSON.stringify(options)};
    const javaCLI=require(path.join(options.runtime,'src/java_cli')).default;
    let instance;
    javaCLI(['-Xbootclasspath/a:'+options.output,'-cp',options.diagnostic,options.className],{
      doppioHomePath:options.runtime,nativeClasspath:[],launcherName:'classfile-metadata-guest',
      intMode:false,dumpJITStats:false,tmpDir:os.tmpdir()
    },status=>{
      assert.equal(status,0,'Actual Java diagnostic exited successfully');
      assert.ok(instance,'Actual JVM instance, not a test loader');
      const packages=instance.getBootstrapClassLoader().getPackages();
      for(const name of options.requiredPackages){
        const entry=packages.find(value=>value[0]===name);
        assert.ok(entry,'Required classfile namespace was genuinely loaded: '+name);
        assert.deepEqual(entry[1],[options.output],'Actual successful definitions came only from fresh compiled source: '+name);
      }
      process.exit(0);
    },jvm=>{instance=jvm;});
  `;
  return checked(process.execPath, ['--no-deprecation', '-e', script], root, timeout);
}

module.exports = {facadeFile, compileClassFileMetadata, runClassFileMetadataGuest};
