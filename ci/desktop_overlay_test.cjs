'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {test} = require('node:test');
const root = path.resolve(__dirname, '..');
const runtime = process.env.DOPPIO_RELEASE_CLI_ROOT || path.join(root, 'build/release-cli');
const load = name => require(path.join(runtime, 'src', name));
const {ReferenceClassData} = load('ClassData');
const {applyModernBootstrapOverlays, ClassLoader} = load('ClassLoader');
const {decodeMethodCode} = load('BytecodeVerifier');
const {verifyMethodTypes} = load('BytecodeTypeVerifier');
const sdk = path.join(root, 'vendor/java_home/lib/rt.jar');
const artifact = path.join(root, 'build/modern-bootstrap-overlay/modern-bootstrap.jar');
const slider = 'javax/swing/plaf/basic/BasicSliderUI.class';

test('verify desktop Code, release selection and immutable stock inputs', t => {
  const classes = execFileSync('unzip', ['-Z1', artifact], {encoding: 'utf8'}).trim().split('\n')
    .filter(name => /^(?:java\/awt|javax\/swing|sun\/font)\//.test(name));
  assert.ok(classes.includes('javax/swing/text/Utilities.class'));
  assert.ok(classes.includes('java/awt/Font.class'));
  assert.ok(!classes.includes(slider));
  let verified = 0;
  for (const name of [...classes, slider]) {
    const source = execFileSync('unzip', ['-p', sdk, name]);
    const snapshot = Buffer.from(source);
    const descriptor = 'L' + name.slice(0, -6) + ';';
    const modern = Buffer.from(applyModernBootstrapOverlays(descriptor, source, 21, 25));
    const previous = Buffer.from(applyModernBootstrapOverlays(descriptor, source, 25, 21));
    assert.deepEqual(source, snapshot, name);
    if (name === slider) {
      assert.deepEqual(modern, source);
      assert.notDeepEqual(previous, source);
    } else {
      assert.deepEqual(modern, execFileSync('unzip', ['-p', artifact, name]), name);
      assert.deepEqual(previous, modern, name);
    }
    const cls = new ReferenceClassData(previous, null, new ClassLoader(null));
    if (name === slider) {
      assert.ok(cls.getMethods().some(m => m.name === '<init>' && m.rawDescriptor === '()V' && m.declaredAccessFlags === 1));
    }
    for (const m of cls.getMethods()) {
      if (!m.declaredCode) continue;
      const input = {
        className: cls.getInternalName(), superClassName: cls.getSuperClassReference().name,
        majorVersion: cls.majorVersion, name: m.name, descriptor: m.rawDescriptor,
        declaredAccessFlags: m.declaredAccessFlags, declaredCode: m.declaredCode, constantPool: cls.constantPool
      };
      const result = verifyMethodTypes(input, decodeMethodCode(input));
      assert.equal(result.policy, 'stack-map', name + '.' + m.name);
      assert.ok(result.checkedInstructions > 0);
      verified++;
    }
  }
  t.diagnostic(verified + ' desktop methods verified in ' + (classes.length + 1) + ' classes');
});

test('packaged headless fonts include each source file and its notices', () => {
  const jar = path.join(root, 'vendor/java_home/lib/doppio.jar');
  const files = ['AUTHORS.txt', 'LICENSE.txt', ...['DejaVuSans', 'DejaVuSansMono', 'DejaVuSerif']
    .flatMap(name => [name + '.ttf', name + '-Bold.ttf', name + '.hdmx', name + '-Bold.hdmx'])];
  for (const file of files) {
    const entry = execFileSync('unzip', ['-p', jar, 'fonts/' + file], {timeout: 10000});
    const source = require('node:fs').readFileSync(path.join(root, 'classes/fonts', file));
    assert.ok(source.equals(entry), 'packaged bytes differ for ' + file);
  }
});

test('the CLI defaults to headless operation and honors an explicit override', () => {
  const fs = require('node:fs');
  const folder = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'doppio-desktop-'));
  try {
    const file = path.join(folder, 'CheckDisplay.java');
    fs.writeFileSync(file, 'public class CheckDisplay { public static void main(String[] args) {' +
        'System.out.println(java.awt.GraphicsEnvironment.isHeadless()); }}');
    execFileSync('javac', ['--release', '17', '-proc:none', '-d', folder, file]);
    const display = flags => execFileSync(process.execPath, ['--no-deprecation',
      path.join(runtime, 'console/runner.js'), ...flags, '-cp', folder, 'CheckDisplay'],
      {encoding: 'utf8', timeout: 60000}).trim();
    assert.equal(display([]), 'true');
    assert.equal(display(['-Djava.awt.headless=false']), 'false');
  } finally {
    fs.rmSync(folder, {recursive: true, force: true});
  }
});
