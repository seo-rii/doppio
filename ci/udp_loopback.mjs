// Linux node:dgram and isolated VM datagrams. Both UDP listeners are created
// here on numeric IPv4 loopback. Only the echo endpoint is granted to the VM.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import dgram from 'node:dgram';
import {once} from 'node:events';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {inspectClassFiles, runCommand, runtimeSnapshot, validateToolchains} from './run_java_compatibility.mjs';

assert.equal(process.platform, 'linux');
const root = process.cwd(), loopback = '127.0.0.1';
const runner = path.resolve('build/release-cli/console/runner.js');
const channels = process.argv.includes('--channels');
const probe = channels ? 'UdpChannelProbe' : 'UdpLoopbackProbe';
const source = path.resolve('ci/library_probes/' + probe + '.java');
const mainClass = 'classes.modern_test.' + probe;
const sha = data => createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker, JSON.parse(lock), sha(lock), [21, 25]);
const revision = () => execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
const folder = fs.mkdtempSync(path.resolve(channels ? 'build/udp-channels-' : 'build/udp-loopback-'));
const ledger = {schemaVersion: 1, status: 'running', officialGate: false, completeJavaSe: false,
  commit: revision(), runtime: runtimeSnapshot(root, runner), source: sha(fs.readFileSync(source)),
  compilations: [], executions: []};
const save = () => fs.writeFileSync(path.join(folder, 'results.json'), JSON.stringify(ledger, null, 2) + '\n');
const timeoutMs = 90000;
const errors = [], denied = [];
const echo = dgram.createSocket('udp4'), other = dgram.createSocket('udp4');
let browser, messages, inject;
console.log(folder);

async function listen(socket) {
  socket.bind(0, loopback);
  await once(socket, 'listening');
  socket.on('error', err => errors.push(String(err)));
  return socket.address().port;
}

other.on('message', data => denied.push(data.toString('hex')));
echo.on('message', (data, from) => {
  if (from.address !== loopback || !messages) return errors.push('Unexpected source');
  messages.push(data.toString('hex'));
  const reply = () => echo.send(data, from.port, loopback, error => {
    if (error) errors.push(String(error));
  });
  if (inject && messages.length === 1) {
    // The VM must discard the ungranted sender even before connect().
    other.send(Buffer.from([99]), from.port, loopback, error => {
      if (error) errors.push(String(error));
      setTimeout(reply, 15);
    });
  } else reply();
});

function successful(result) {
  assert.equal(result.status, 'passed', JSON.stringify(result));
  assert.equal(result.timedOut, false);
  assert.equal(result.outputLimitExceeded, false);
  assert.equal(result.exitCode, 0);
  assert.equal(result.signal, null);
  assert.equal(result.error, null);
  assert.equal(result.stderr, '');
  if (result.browserErrors) assert.deepEqual(result.browserErrors, []);
}

try {
  execFileSync(process.execPath, ['--no-deprecation', '--test', 'ci/datagram_host_test.cjs'],
    {cwd: root, stdio: 'inherit', timeout: 30000});
  const port = await listen(echo), blocked = await listen(other);
  browser = await createBrowserSession({repoRoot: root});
  ledger.browser = browser.provenance;
  for (const release of [21, 25]) {
    const classesPath = path.join(folder, String(release));
    fs.mkdirSync(classesPath);
    const home = marker.toolchains.find(t => t.feature === release).home;
    const compilation = {release, result: await runCommand(path.join(home, 'bin/javac'), [
      '--release', String(release), '-proc:none', '-g', '-encoding', 'UTF-8', '-d', classesPath, source
    ], {cwd: folder, timeoutMs})};
    ledger.compilations.push(compilation);
    save();
    successful(compilation.result);
    compilation.files = inspectClassFiles(classesPath, release, mainClass);
    compilation.digest = treeDigest(classesPath);
    let reference;
    for (const [host, mode] of [
      ['native', 'host'], ['node', 'node'], ['node', 'isolated'], ['chromium', 'isolated'],
      ['node', 'disabled'], ['chromium', 'disabled']
    ]) {
      messages = [];
      inject = mode === 'node';
      const args = [mode, String(port), String(blocked)];
      if (channels) args.push(String(release));
      const grant = mode === 'node' ? ['-Ddoppio.udp.loopback=' + loopback + ':' + port] :
        mode === 'isolated' ? ['-Ddoppio.udp.loopback=isolated'] : [];
      const result = host === 'chromium' ? await browser.execute({classesPath, mainClass, arguments: args,
        timeoutMs, javaRelease: release, udpIsolated: mode === 'isolated'}) :
        await runCommand(host === 'native' ? path.join(home, 'bin/java') : process.execPath, [
          ...(host === 'native' ? ['-Xverify:all', '-XX:-UsePerfData', '-Djava.net.preferIPv4Stack=true'] :
            ['--no-deprecation', runner, '-Ddoppio.java.release=' + release, ...grant]),
          '-cp', classesPath, mainClass, ...args
        ], {cwd: folder, timeoutMs});
      await delay(25);
      ledger.executions.push({release, host, mode, result, messages: [...messages], denied: [...denied], errors: [...errors]});
      save();
      console.log(release, host, mode, result.exitCode, messages);
      successful(result);
      assert.equal(treeDigest(classesPath), compilation.digest);
      assert.deepEqual(denied, []);
      assert.deepEqual(errors, []);
      assert.deepEqual(messages, mode === 'node' || mode === 'host' ? ['ff8000017f', '', '292a2b', '2c'] : []);
      if (host === 'native') {
        reference = result.stdout;
        assert.deepEqual(reference.split('\n'), channels ? [
          'provider | options | bind | connected state | close',
          'positions | direct | read-only | empty | scatter | gather | filtering',
          'selector | readiness | wakeup | delayed delivery | cancellation',
          'blocking | socket timeout | asynchronous close | interrupt',
          'host binary | empty | connected | disconnected', ''
        ] : [
          'bind | retry | reuse | typed and legacy options',
          'range | truncation | empty | reuse | timeout',
          'connect | filter | reconnect | closed state',
          'close wakes blocked receive',
          'host binary | empty | connected | disconnected', ''
        ]);
      } else if (mode === 'node') assert.equal(result.stdout, reference + 'host grant immutable\n');
      else if (mode === 'isolated') assert.equal(result.stdout, reference.split('host binary')[0]);
      else assert.equal(result.stdout, 'UDP disabled\n');
    }
  }
  assert.equal(ledger.executions.length, 12);
  assert.equal(ledger.source, sha(fs.readFileSync(source)));
  assert.equal(ledger.commit, revision());
  assert.deepEqual(runtimeSnapshot(root, runner), ledger.runtime);
  ledger.browserIntegrity = await browser.verifyIntegrity();
  ledger.status = 'passed';
} catch (error) {
  ledger.status = 'failed';
  ledger.error = String(error);
  throw error;
} finally {
  save();
  echo.close();
  other.close();
  if (browser) await browser.close();
}
