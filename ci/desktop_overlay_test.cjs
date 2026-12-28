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
