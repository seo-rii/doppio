'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const root = path.resolve(__dirname, '..');
const runtime = process.env.DOPPIO_RELEASE_CLI_ROOT || path.join(root, 'build/release-cli');
const runner = path.join(runtime, 'console/runner.js');
const {toolchains} = require('../build/java-compatibility-toolchains/toolchains.json');
const fixtures = path.join(__dirname, 'library_probes');

function run(command, args, cwd, status = 0) {
  const result = spawnSync(command, args, {cwd, encoding: 'utf8', timeout: 60000});
  if (result.error) throw result.error;
  assert.equal(result.status, status, [command, ...args, result.stdout, result.stderr].join(' '));
  return result;
}

for (const release of [21, 25]) {
  test('JDK ' + release + ' explicit boot layer, qualified access and service binding', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-modules-'));
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    const home = toolchains.find(entry => entry.feature === release).home;
    const tool = (name, args, status) => run(path.join(home, 'bin', name), args, dir, status);
    const guest = (args, status) => run(process.execPath, ['--no-deprecation', runner, ...args], dir, status);
    const javac = ['--release', String(release), '-proc:none', '-g', '-parameters', '-encoding', 'UTF-8', '-classpath', 'empty'];
    fs.mkdirSync(path.join(dir, 'empty'));
    const compare = (args, lines) => {
      const expected = tool('java', ['-Xverify:all', ...args]);
      assert.equal(expected.stdout.trim().split('\n').length, lines);
      const actual = guest(args);
      assert.equal(actual.stderr, '');
      assert.equal(actual.stdout, expected.stdout);
    };
    tool('javac', [...javac, '--module-source-path', path.join(fixtures, 'src'),
      '-d', 'mods', '--module', 'probe.lib,probe.observer,probe.app']);
    compare(['--module-path', 'mods', '-m', 'probe.app/probe.app.Main'], 4);
    const missing = guest(['-p', 'mods/probe.app', '-m', 'probe.app/probe.app.Main'], 1);
    assert.match(missing.stderr, /Module probe\.(lib|observer) not found/);
    const classpath = guest(['-cp', 'mods/probe.app:mods/probe.lib:mods/probe.observer', 'probe.app.Main'], 1);
    assert.match(classpath.stderr, /missing named-module ownership/);

    // This compiler-only export produces a genuine linkage failure. The
    // runtime receives no add-exports argument, transformed input or shim.
    const names = ['test.api', 'test.provider', 'test.bridge', 'test.client'];
    tool('javac', [...javac, '--module-source-path', path.join(fixtures, 'binding'),
      '--add-exports', 'test.api/test.hidden=test.client', '-d', 'binding', '--module', names.join(',')]);
    compare(['-p', 'binding', '--module', 'test.client/test.client.Main', '-version'], 1);
    fs.mkdirSync(path.join(dir, 'jars'));
    for (const name of names) {
      const main = name === 'test.client' ? ['--main-class', 'test.client.Main'] : [];
      tool('jar', ['--create', '--file', 'jars/' + name + '.jar', ...main, '-C', 'binding/' + name, '.']);
    }
    compare(['--module-path', 'jars', '-m', 'test.client'], 1);
  });
}
