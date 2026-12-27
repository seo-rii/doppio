import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {browserInputInventory, createBrowserSession} from './java_compatibility_browser.mjs';
import {runCommand, runtimeSnapshot, validateToolchains} from './run_java_compatibility.mjs';

const root = process.cwd();
const runner = path.resolve('build/release-cli/console/runner.js');
const fixtures = path.resolve('ci/library_probes');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
const toolchains = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const releases = [21, 25];
validateToolchains(toolchains, JSON.parse(lock), hash(lock), releases);

const revision = () => execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
const sources = () => Object.fromEntries(['src', 'binding', 'dynamic', 'automatic', 'mixed', 'layers'].map(name =>
  [name, browserInputInventory(path.join(fixtures, name))]));
const ledger = {
  commit: revision(), runtime: runtimeSnapshot(root, runner), sources: sources(),
  toolchains, lockSha256: hash(lock), compilation: [], rows: [], status: 'running'
};
const folder = fs.mkdtempSync(path.join(root, 'build/module-layer-'));
const output = path.join(folder, 'results.json');
const save = () => fs.writeFileSync(output, JSON.stringify(ledger, null, 2) + '\n');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-modules-browser-'));
const timeoutMs = 120000;
const qualified = [
  'MODULES|named=3|layer=boot|loaders=matched|reads=directed',
  'SERVICE|provider=probe.lib|implementations=1|package=hidden',
  'ACCESS|probe.app|direct=41|reflection=41,43|lookup=41,43',
  'DENIED|probe.observer|public=reflection,lookup|private=reflection,lookup'
].join('\n') + '\n';
const binding = 'MODULES|transitive|service-only|cache|reload|uses|direct-denied|field-denied|1\n';
const dynamic = 'MODULES|dynamic|caller|reflection|lookup|direct|delegated|unnamed|uses\n';
const automatic = 'MODULES|automatic|filename|manifest|reads|opens|constructor|service\n';
const automaticRoot = 'MODULES|automatic-root|service|manifest-main\n';
const mixed = 'MODULES|mixed|caller|uses|context|explicit|isolation|order|dedup|reload|stream|factory|errors|descriptor\n';
const layers = 'MODULES|layers|finder|reader|resolve|bind|one|many|custom|controller|services|resources\n';
const plain = 'SERVICES|classpath|context|explicit|dedup|cache|reload|stream|errors\n';
console.log(output);
save();

function successful(result) {
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  assert.equal(result.status, 'passed');
  assert.equal(result.signal, null);
  assert.equal(result.error, null);
  assert.equal(result.timedOut, false);
  assert.equal(result.outputLimitExceeded, false);
  assert.deepEqual(result.browserErrors || [], []);
  assert.deepEqual(result.httpAborts || [], []);
}

let browser;
try {
  browser = await createBrowserSession({repoRoot: root});
  ledger.browser = browser.provenance;
  for (const release of releases) {
    const home = toolchains.toolchains.find(entry => entry.feature === release).home;
    const cwd = path.join(tmp, String(release));
    fs.mkdirSync(cwd);
    fs.mkdirSync(path.join(cwd, 'empty'));
    const build = async (command, args) => {
      const result = await runCommand(path.join(home, 'bin', command), args, {cwd, timeoutMs});
      ledger.compilation.push({release, result});
      save();
      successful(result);
    };
    const javac = ['-J-XX:-UsePerfData', '--release', String(release), '-proc:none', '-g', '-parameters',
      '-encoding', 'UTF-8', '-classpath', 'empty'];
    const modules = ['test.api', 'test.provider', 'test.bridge', 'test.client'];
    await build('javac', [...javac, '--module-source-path', path.join(fixtures, 'src'),
      '-d', 'mods', '--module', 'probe.lib,probe.observer,probe.app']);
    // Permit the forbidden symbolic reference at compile time only.
    await build('javac', [...javac, '--module-source-path', path.join(fixtures, 'binding'),
      '--add-exports', 'test.api/test.hidden=test.client', '-d', 'binding', '--module', modules.join(',')]);
    // These javac-only grants let us test a symbolic reference once both
    // edges have been established by the guest modules at run time.
    await build('javac', [...javac, '--module-source-path', path.join(fixtures, 'dynamic'),
      '--add-reads', 'live.app=live.library', '--add-exports', 'live.library/live.hidden=live.app',
      '-d', 'dynamic', '--module', 'live.api,live.library,live.app']);
    fs.mkdirSync(path.join(cwd, 'jars'));
    for (const module of modules) {
      await build('jar', ['--create', '--file', 'jars/' + module + '.jar', '-C', 'binding/' + module, '.']);
    }

    // No module-info is added to either legacy JAR. Test both a filename
    // with a version and a folded Automatic-Module-Name manifest entry.
    const file = name => path.join(fixtures, 'automatic', name);
    fs.mkdirSync(path.join(cwd, 'automatic'));
    await build('javac', [...javac, '-d', 'legacy', file('library/legacy/spi/Greeter.java'),
      file('library/legacy/spi/Run.java'), file('provider/legacy/plugin/Greeting.java')]);
    await build('jar', ['--create', '--file', 'automatic/legacy-contract-1.2.jar',
      '--main-class', 'legacy.spi.Run', '-C', 'legacy', 'legacy/spi']);
    await build('jar', ['--create', '--file', 'automatic/renamed.jar',
      '--manifest', file('resources/MANIFEST.MF'), '-C', 'legacy', 'legacy/plugin',
      '-C', file('resources'), 'META-INF/services']);
    await build('javac', [...javac, '--module-path', 'automatic', '-d', 'automatic/legacy.client',
      file('client/module-info.java'), file('client/legacy/app/Main.java')]);

    // Keep child modules outside the boot search. ModuleFinder in the
    // application discovers two exploded modules and one provider JAR.
    await build('javac', [...javac, '--module-source-path', path.join(fixtures, 'layers'), '-d', 'compiled',
      '--module', 'host.app,layer.api,layer.bridge,layer.provider']);
    const plugins = path.join(cwd, 'layers/plugins');
    fs.mkdirSync(plugins, {recursive: true});
    fs.cpSync(path.join(cwd, 'compiled/host.app'), path.join(cwd, 'layers/host.app'), {recursive: true});
    for (const name of ['layer.api', 'layer.bridge']) {
      fs.cpSync(path.join(cwd, 'compiled', name), path.join(plugins, name), {recursive: true});
    }
    const payload = 'layer.bridge/layer/hidden/payload.txt';
    fs.copyFileSync(path.join(fixtures, 'layers', payload), path.join(plugins, payload));
    await build('jar', ['--create', '--file', 'layers/plugins/layer.provider.jar', '-C', 'compiled/layer.provider', '.']);

    const source = name => path.join(fixtures, 'mixed', name);
    await build('javac', [...javac, '--module-source-path', source('modules'), '-d', 'mixed',
      '--module', 'mix.api,mix.app,mix.provider']);
    await build('javac', [...javac, '--module-path', 'mixed', '--add-modules', 'mix.api',
      '-d', 'mixed/loose', source('loose/mix/loose/Loose.java')]);
    await build('javac', [...javac, '-d', 'plain', source('modules/mix.api/mix/spi/Echo.java'),
      source('loose/mix/loose/Loose.java'), source('plain/mix/plain/Main.java')]);
    for (const [from, to] of [['loose', 'mixed/loose'], ['plain', 'plain']]) {
      fs.cpSync(source(from + '/META-INF'), path.join(cwd, to, 'META-INF'), {recursive: true});
    }

    for (const [format, moduleName, mainClass, args, expected] of [
      ['layers', 'host.app', 'host.app.Main', [plugins], layers],
      ['mixed', 'mix.app', 'mix.app.Main', [path.join(cwd, 'mixed/loose')], mixed],
      ['plain', undefined, 'mix.plain.Main', [], plain],
      ['mods', 'probe.app', 'probe.app.Main', [], qualified],
      ['binding', 'test.client', 'test.client.Main', ['-version'], binding],
      ['jars', 'test.client', 'test.client.Main', ['-version'], binding],
      ['dynamic', 'live.app', 'live.app.Main', [], dynamic],
      ['automatic', 'legacy.client', 'legacy.app.Main', [], automatic],
      ['automatic', 'legacy.contract', 'legacy.spi.Run', [], automaticRoot]
    ]) {
      const classesPath = path.join(cwd, format);
      const input = browserInputInventory(classesPath);
      // The same loose classes and service files are mounted below /classes
      // in BrowserFS. Both VMs pass the directory to a real URLClassLoader.
      const browserArgs = format === 'mixed' ? ['/classes/loose'] :
        format === 'layers' ? ['/classes/plugins'] : args;
      const launch = (root, options) => moduleName ?
        ['--module-path', root, '-m', moduleName + '/' + mainClass, ...options] :
        ['-cp', root, mainClass, ...options];
      let oracle;
      for (const host of ['native', 'node', 'chromium']) {
        const result = host === 'chromium' ?
          await browser.execute({classesPath, moduleName, mainClass, arguments: browserArgs, timeoutMs}) :
          await runCommand(host === 'native' ? path.join(home, 'bin/java') : process.execPath,
            [...(host === 'native' ? ['-XX:-UsePerfData', '-Xverify:all'] : ['--no-deprecation', runner]),
              ...launch(classesPath, args)], {cwd, timeoutMs});
        ledger.rows.push({release, host, format, moduleName, mainClass, input, result});
        save();
        console.log(release, format, host, result.status, result.exitCode);
        successful(result);
        if (host === 'chromium') {
          assert.deepEqual(result.command, ['chromium', 'Doppio.VM.CLI', ...launch('/classes', browserArgs)]);
          assert.deepEqual(result.browserErrors, []);
        }
        assert.equal(result.stderr, '');
        if (host === 'native') {
          assert.equal(result.stdout, expected);
          oracle = result.stdout;
        }
        assert.equal(result.stdout, oracle);
        assert.deepEqual(browserInputInventory(classesPath), input);
      }
    }
  }
  ledger.browserIntegrity = browser.verifyIntegrity();
  assert.equal(ledger.rows.length, 54);
  assert.equal(revision(), ledger.commit);
  assert.deepEqual(sources(), ledger.sources);
  assert.deepEqual(runtimeSnapshot(root, runner), ledger.runtime);
  ledger.status = 'passed';
} catch (error) {
  ledger.status = 'failed';
  ledger.failure = String(error.stack || error);
  throw error;
} finally {
  save();
  if (browser) await browser.close();
  fs.rmSync(tmp, {recursive: true, force: true});
}
