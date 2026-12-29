// Numeric IPv4/IPv6 loopback and isolated VM datagrams. The multicast
// observer joins exactly one group on lo. All outbound multicast uses TTL 0.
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
const multicast6 = process.argv.includes('--multicast6');
const ipv6 = process.argv.includes('--ipv6') || multicast6;
const multicast = process.argv.includes('--multicast') || multicast6;
const group = multicast6 ? 'ff11::173:42' : '239.255.173.42';
const scoped = multicast6 ? group + '%lo' : group;
const groupGrant = multicast6 ? '[' + scoped + ']' : group;
const root = process.cwd(), loopback = ipv6 ? '::1' : '127.0.0.1';
const runner = path.resolve('build/release-cli/console/runner.js');
const channels = process.argv.includes('--channels');
const requireRoute = multicast6 && process.argv[3] === '--require-route';
assert.ok(requireRoute ? process.argv.length === 4 : process.argv.length <= 3 &&
  (process.argv.length === 2 || channels || ipv6 || multicast));
const probe = multicast ? 'UdpMulticastProbe' : ipv6 ? 'Udp6Probe' : channels ? 'UdpChannelProbe' : 'UdpLoopbackProbe';
const source = path.resolve('ci/library_probes/' + probe + '.java');
const mainClass = 'classes.modern_test.' + probe;
const sha = data => createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker, JSON.parse(lock), sha(lock), [21, 25]);
const revision = () => execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
const prefix = requireRoute ? 'udp-routed6' : multicast6 ? 'udp-multicast6' : multicast ? 'udp-multicast' :
  ipv6 ? 'udp6' : channels ? 'udp-channels' : 'udp-loopback';
const folder = fs.mkdtempSync(path.resolve('build/' + prefix + '-'));
const ledger = {schemaVersion: 1, status: 'running', officialGate: false, completeJavaSe: false,
  commit: revision(), runtime: runtimeSnapshot(root, runner), source: sha(fs.readFileSync(source)),
  compilations: [], executions: []};
const save = () => fs.writeFileSync(path.join(folder, 'results.json'), JSON.stringify(ledger, null, 2) + '\n');
const timeoutMs = 90000;
const errors = [], denied = [];
const transport = ipv6 ? {type: 'udp6', ipv6Only: true} : 'udp4';
const echo = dgram.createSocket(multicast ? {type: ipv6 ? 'udp6' : 'udp4', ipv6Only: ipv6, reuseAddr: true} : transport);
const other = dgram.createSocket(transport);
let browser, messages, inject;
console.log(folder);

async function listen(socket) {
  socket.bind(0, multicast && socket === echo ? scoped : loopback);
  await once(socket, 'listening');
  socket.on('error', err => errors.push(String(err)));
  return socket.address().port;
}

other.on('message', data => denied.push(data.toString('hex')));
echo.on('message', (data, from) => {
  if (from.address !== loopback || !messages) return errors.push('Unexpected source');
  messages.push(data.toString('hex'));
  if (multicast) {
    if (data.toString('hex') === '71') {
      other.send(Buffer.from([122, 123]), echo.address().port, scoped, error => {
        if (error) errors.push(String(error));
      });
    }
    return;
  }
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

// A separate kernel lookup distinguishes a missing host multicast route
// from a send bug. A timeout or any error other than ENETUNREACH fails.
async function ipv6Route(port) {
  const probe = dgram.createSocket(transport);
  try {
    probe.bind(0, '::1');
    await once(probe, 'listening');
    probe.setMulticastInterface('::%lo');
    probe.setMulticastTTL(0);
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('UDP route lookup timed out')), 5000);
      const done = error => {
        clearTimeout(timer);
        if (error && error.code !== 'ENETUNREACH') reject(error);
        else resolve(error ? 'ENETUNREACH' : 'available');
      };
      probe.once('error', done);
      probe.connect(port, scoped, done);
    });
  } finally {
    probe.close();
  }
}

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
  if (multicast) {
    const device = multicast6 ? '::%lo' : loopback;
    echo.addMembership(group, device);
    other.setMulticastInterface(device);
    other.setMulticastTTL(0);
    other.setMulticastLoopback(true);
  }
  if (multicast6) {
    ledger.ipv6MulticastRoute = await ipv6Route(port);
    console.log('IPv6 multicast route', ledger.ipv6MulticastRoute);
  }
  const noRoute = ledger.ipv6MulticastRoute === 'ENETUNREACH';
  if (requireRoute) assert.ok(!noRoute, 'IPv6 multicast route required');
  const splitNative = multicast6 && !noRoute;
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
      ...(splitNative ? [['native','native-membership'],['native','native-peer']] : [['native','host']]),
      ['node', 'node'], ['node', 'isolated'], ['chromium', 'isolated'],
      ['node', 'disabled'], ['chromium', 'disabled'],
      ...(multicast ? [['node', 'unicast'], ['node', 'ungranted'], ['chromium', 'ungranted']] : [])
    ]) {
      messages = [];
      inject = mode === 'node';
      if (mode === 'native-membership') echo.dropMembership(group, '::%lo');
      if (mode === 'native-peer') echo.addMembership(group, '::%lo');
      const args = [mode, String(port), String(blocked)];
      if (channels) args.push(String(release));
      if (multicast6) args.push('ipv6');
      const unicast = (ipv6 ? '[::1]' : loopback) + ':' + port;
      const startup = {
        node: multicast ? 'multicast:' + groupGrant + ':' + port : unicast,
        isolated: multicast ? 'isolated:' + groupGrant + ':' + port : 'isolated',
        unicast,
        ungranted: 'isolated'
      }[mode];
      const grant = startup ? ['-Ddoppio.udp.loopback=' + startup] : [];
      const result = host === 'chromium' ? await browser.execute({classesPath, mainClass, arguments: args,
        timeoutMs, javaRelease: release, udpIsolated: mode === 'isolated' || mode === 'ungranted',
        udpIsolatedGroup6: multicast6 && mode === 'isolated',
        udpIsolatedGroupPort: multicast && mode === 'isolated' ? port : undefined}) :
        await runCommand(host === 'native' ? path.join(home, 'bin/java') : process.execPath, [
          ...(host === 'native' ? ['-Xverify:all', '-XX:-UsePerfData', '-Djava.net.preferIPv4Stack=' + !ipv6] :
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
      const expected = noRoute ? [] : multicast ? ['11', '21', '22', '23', '24', '71', '7a7b'] : ['ff8000017f', '', '292a2b', '2c'];
      if (mode === 'native-membership') {
        assert.deepEqual(result.stdout.split('\n'), [
          'multicast | loopback | options | fanout | leave',
          'membership | source filter | drop | rejoin | close', ''
        ]);
        // An unjoined UDP socket may still see multicast traffic on Linux.
        // The packet sent with no active membership must not arrive.
        assert.ok(!messages.includes('23'));
        reference = result.stdout;
        continue;
      }
      assert.deepEqual(messages, mode === 'native-peer' ? ['71','7a7b'] :
        mode === 'node' || mode === 'host' ? expected : []);
      if (host === 'native') {
        reference = mode === 'native-peer' ? reference + result.stdout : result.stdout;
        assert.deepEqual(reference.split('\n'), noRoute ? [
          'multicast | options | unreachable | leave',
          'membership | source filter | drop | rejoin | close',
          'host multicast | network unreachable', ''
        ] : multicast ? [
          'multicast | loopback | options | fanout | leave',
          'membership | source filter | drop | rejoin | close',
          'host multicast | independent sender', ''
        ] : ipv6 ? [
          'IPv6 bind | maximum | send | receive | timeout | disconnect',
          'INET6 | selector | direct buffer | channel and socket',
          'host binary | empty | connected | disconnected', ''
        ] : channels ? [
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
      else if (mode === 'isolated' && noRoute) {
        // Isolated delivery is required on both VM hosts even when Linux
        // lacks a route. Never count it as a successful host exchange.
        assert.deepEqual(result.stdout.split('\n'), [
          'multicast | loopback | options | fanout | leave',
          'membership | source filter | drop | rejoin | close', ''
        ]);
      } else if (mode === 'isolated') assert.equal(result.stdout, reference.split(multicast ? 'host multicast' : 'host binary')[0]);
      else if (mode === 'unicast' || mode === 'ungranted') assert.equal(result.stdout, 'multicast disabled\n');
      else assert.equal(result.stdout, 'UDP disabled\n');
    }
  }
  assert.equal(ledger.executions.length, splitNative ? 20 : multicast ? 18 : 12);
  assert.equal(ledger.source, sha(fs.readFileSync(source)));
  assert.equal(ledger.commit, revision());
  assert.deepEqual(runtimeSnapshot(root, runner), ledger.runtime);
  ledger.browserIntegrity = await browser.verifyIntegrity();
  if (multicast6) ledger.ipv6HostDeliveryVerified = !noRoute;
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
