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
  test('JDK ' + release + ' child module layers, resolution, providers and controller isolation', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-layers-'));
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    const home = toolchains.find(entry => entry.feature === release).home;
    const fixture = path.join(fixtures, 'layers');
    const plugins = path.join(dir, 'layers/plugins');
    run(path.join(home, 'bin/javac'), ['--release', String(release), '-proc:none', '-g', '-parameters',
      '-encoding', 'UTF-8', '--module-source-path', fixture, '-d', 'compiled',
      '--module', 'host.app,layer.api,layer.bridge,layer.provider'], dir);
    fs.mkdirSync(plugins, {recursive: true});
    fs.cpSync(path.join(dir, 'compiled/host.app'), path.join(dir, 'layers/host.app'), {recursive: true});
    for (const name of ['layer.api', 'layer.bridge']) {
      fs.cpSync(path.join(dir, 'compiled', name), path.join(plugins, name), {recursive: true});
    }
    const payload = 'layer.bridge/layer/hidden/payload.txt';
    fs.copyFileSync(path.join(fixture, payload), path.join(plugins, payload));
    run(path.join(home, 'bin/jar'), ['--create', '--file', 'layers/plugins/layer.provider.jar',
      '-C', 'compiled/layer.provider', '.'], dir);
    const launch = ['--module-path', 'layers', '-m', 'host.app/host.app.Main', plugins];
    const oracle = run(path.join(home, 'bin/java'), ['-Xverify:all', ...launch], dir);
    assert.equal(oracle.stdout, 'MODULES|layers|finder|reader|resolve|bind|one|many|custom|controller|services|resources\n');
    const result = run(process.execPath, ['--no-deprecation', runner, ...launch], dir);
    assert.equal(result.stdout, oracle.stdout);
    assert.equal(result.stderr, '');
  });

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

  test('JDK ' + release + ' automatic module main class and invalid derived name', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-automatic-'));
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    const home = toolchains.find(entry => entry.feature === release).home;
    const tool = (name, args, status) => run(path.join(home, 'bin', name), args, dir, status);
    const guest = (args, status) => run(process.execPath, ['--no-deprecation', runner, ...args], dir, status);
    const file = name => path.join(fixtures, 'automatic', name);
    tool('javac', ['--release', String(release), '-proc:none', '-d', 'legacy',
      file('library/legacy/spi/Greeter.java'), file('library/legacy/spi/Run.java'),
      file('provider/legacy/plugin/Greeting.java')]);
    tool('jar', ['--create', '--file', 'legacy-contract-1.2.jar', '--main-class', 'legacy.spi.Run',
      '-C', 'legacy', '.', '-C', file('resources'), 'META-INF/services']);
    const launch = ['--module-path', 'legacy-contract-1.2.jar', '-m', 'legacy.contract'];
    const oracle = tool('java', ['-Xverify:all', ...launch]);
    assert.equal(oracle.stdout, 'MODULES|automatic-root|service|manifest-main\n');
    const actual = guest(launch);
    assert.equal(actual.stdout, oracle.stdout);
    assert.equal(actual.stderr, '');

    // A digit-leading component is not a Java identifier. A dash followed
    // by a version would instead have been removed before name derivation.
    fs.copyFileSync(path.join(dir, 'legacy-contract-1.2.jar'), path.join(dir, 'legacy-3-lib.jar'));
    const invalid = ['--module-path', 'legacy-3-lib.jar', '-m', 'legacy.contract'];
    const rejected = tool('java', invalid, 1);
    assert.match(rejected.stdout + rejected.stderr, /Invalid module name|not a Java identifier/);
    assert.match(guest(invalid, 1).stderr, /Invalid automatic module name: legacy\.3\.lib/);
  });

  test('JDK ' + release + ' boot module providers followed by application class-path providers', t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-services-'));
    t.after(() => fs.rmSync(dir, {recursive: true, force: true}));
    const home = toolchains.find(entry => entry.feature === release).home;
    const source = name => path.join(fixtures, 'mixed', name);
    const javac = args => run(path.join(home, 'bin/javac'), ['--release', String(release),
      '-g', '-parameters', '-encoding', 'UTF-8', '-proc:none', ...args], dir);
    javac(['--module-source-path', source('modules'), '-d', 'mods', '--module', 'mix.api,mix.app,mix.provider']);
    javac(['--module-path', 'mods', '--add-modules', 'mix.api', '-d', 'loose', source('loose/mix/loose/Loose.java')]);
    fs.cpSync(source('loose/META-INF'), path.join(dir, 'loose/META-INF'), {recursive: true});
    const launch = ['--module-path', 'mods', '-cp', 'loose', '-m', 'mix.app/mix.app.Main'];
    const oracle = run(path.join(home, 'bin/java'), ['-Xverify:all', ...launch], dir);
    assert.equal(oracle.stdout, 'MODULES|mixed|caller|uses|context|explicit|isolation|order|dedup|reload|stream|factory|errors|descriptor\n');
    const result = run(process.execPath, ['--no-deprecation', runner, ...launch], dir);
    assert.equal(result.stdout, oracle.stdout);
    assert.equal(result.stderr, '');
  });
}
