import {referenceFonts} from './file_runtime_matrix.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {createBrowserSession} from './java_compatibility_browser.mjs';
import {controlledEnvironment,runCommand,runtimeSnapshot,validateToolchains} from './run_java_compatibility.mjs';

const root = process.cwd();
const runner = path.resolve('build/release-cli/console/runner.js');
const hash = data=>createHash('sha256').update(data).digest('hex');
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lock = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
validateToolchains(marker,JSON.parse(lock),hash(lock),[21,25]);
const revision = ()=>execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();


const probe = 'DesktopFontPixels';
const source = path.resolve('ci/library_probes', probe + '.java');
const mainClass = 'classes.modern_test.' + probe;
const hangul = path.resolve('ci/fonts/hangul/hangul.ttf');
const hangulHash = '12dd9589ab3d5527a718501c105233e6eb5deb8e7a3393fb3ca80be3698309eb';
assert.equal(hash(fs.readFileSync(hangul)), hangulHash);
const cubic = path.resolve('ci/fonts/cff/curves.otf');
const cubicHash = 'c4757b3a2dbfaf28682df999530a268f1413aae1161ed33383a46ff94563d7cd';
assert.equal(hash(fs.readFileSync(cubic)), cubicHash);
const output = fs.mkdtempSync(path.resolve('build/desktop-font-pixels-'));
const width = 72, height = 32, scenes = 332;
const ledger = {width, height, scenes, commit: revision(), runtime: runtimeSnapshot(root, runner), source: hash(fs.readFileSync(source)), rows: []};
const save = () => fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(ledger, null, 2) + '\n');
console.log(output);

function parse(result) {
  assert.equal(result.exitCode, 0, result.stderr || result.error || 'bad exit');
  assert.equal(result.stderr, '');
  assert.ok(!result.timedOut && !result.outputLimitExceeded && !result.error);
  assert.deepEqual(result.browserErrors || [], []);
  const images = new Map(), outlines = new Map();
  for (const line of result.stdout.trimEnd().split('\n')) {
    const [name, encoded, extra] = line.split('|');
    assert.equal(extra, undefined);
    assert.match(name, /^[a-zA-Z0-9-]+$/);
    assert.ok(name && encoded && !images.has(name), 'invalid image row');
    const bytes = Buffer.from(encoded, 'base64');
    assert.equal(bytes.toString('base64'), encoded);
    if (name.startsWith('path-')) {
      assert.ok(!outlines.has(name) && bytes.length > 0);
      outlines.set(name, bytes);
      continue;
    }
    assert.equal(bytes.length, width * height * 4);
    images.set(name, bytes);
  }
  assert.equal(images.size, scenes);
  for (let i = 0; i < 10; i++) {
    const base = images.get('hangul-' + i);
    assert.ok(base && base.equals(images.get('hangul-jamo-' + i)), 'Hangul composition ' + i);
  }
  assert.deepEqual([...outlines.keys()], ['path-cff', 'path-cff-bold', 'path-truetype']);
  return {images, outlines};
}

const browser = await createBrowserSession({repoRoot: root});
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-glyphs-'));
try {
  const jar = 'vendor/java_home/lib/doppio.jar';
  for (const asset of ['freetype.wasm', 'FreeType-LICENSE.txt', 'WASI-libc-LICENSE.txt']) {
    const bytes = fs.readFileSync(path.join('classes/fonts', asset));
    assert.deepEqual(execFileSync('unzip', ['-p', jar, 'fonts/' + asset]), bytes);
    if (asset.endsWith('.wasm')) {
      const module = new WebAssembly.Module(bytes);
      assert.deepEqual(WebAssembly.Module.imports(module), []);
      ledger.rasterizer = hash(bytes);
    }
  }
  const fonts = referenceFonts(tmp);
  ledger.fonts = fonts.snapshot();
  ledger.hangul = hangulHash;
  ledger.cubic = cubicHash;
  for (const release of [21, 25]) {
    const out = path.join(tmp, String(release));
    fs.mkdirSync(out);
    const home = marker.toolchains.find(t => t.feature === release).home;
    execFileSync(path.join(home, 'bin/javac'), ['--release', String(release), '-encoding', 'UTF-8', '-proc:none', '-g', '-d', out, source],
      {cwd: out, timeout: 60000});
    const classes = path.join(out, 'classes/modern_test');
    fs.copyFileSync('classes/fonts/DejaVuSerif.ttf', path.join(classes, 'test-face.ttf'));
    fs.copyFileSync(hangul, path.join(classes, 'hangul.ttf'));
    fs.copyFileSync(cubic, path.join(classes, 'curves.otf'));
    const driver = path.join(classes, probe + '.class');
    const fingerprint = hash(fs.readFileSync(driver));
    assert.equal(fs.readFileSync(driver).readUInt16BE(6), release + 44);
    let expected, expectedOutlines;
    for (const host of ['native', 'node', 'chromium']) {
      const options = {cwd: out, timeoutMs: 150000};
      if (host === 'native') options.environment = {...controlledEnvironment(), FONTCONFIG_FILE: fonts.config};
      const result = host === 'chromium'
        ? await browser.execute({classesPath: out, mainClass, timeoutMs: options.timeoutMs,
            javaRelease: release, unicodeRelease: release})
        : await runCommand(host === 'native' ? path.join(home, 'bin/java') : process.execPath, [
            ...(host === 'native' ? ['-XX:-UsePerfData', '-Xverify:all', '-Duser.home=' + out]
                : ['--no-deprecation', runner, '-Ddoppio.java.release=' + release, '-Ddoppio.unicode.release=' + release]),
            '-Djava.awt.headless=true', '-Djava.io.tmpdir=' + out, '-cp', out, mainClass], options);
      const row = {release, host, driver: fingerprint, verdict: 'failed', images: {}};
      ledger.rows.push(row);
      save();
      const {images, outlines} = parse(result);
      if (host === 'native') {
        expected = images;
        expectedOutlines = outlines;
      }
      row.outlines = {};
      for (const [name, actual] of outlines) {
        row.outlines[name] = hash(actual);
        assert.ok(expectedOutlines.get(name).equals(actual), release + ' ' + host + ' ' + name);
      }
      assert.deepEqual([...images.keys()], [...expected.keys()]);
      for (const [name, actual] of images) {
        const native = expected.get(name);
        let different = 0, first = -1;
        for (let i = 0; i < actual.length; i += 4) {
          if (actual.readUInt32BE(i) !== native.readUInt32BE(i)) {
            if (first < 0) first = i / 4;
            different++;
          }
        }
        row.images[name] = {sha256: hash(actual), different};
        if (different) {
          row.images[name].first = [first % width, Math.floor(first / width)];
          fs.writeFileSync(path.join(output, release + '-' + host + '-' + name + '.argb'), actual);
          fs.writeFileSync(path.join(output, release + '-native-' + name + '.argb'), native);
          console.log(release, host, name, different, 'different pixels');
        }
      }
      row.different = Object.values(row.images).reduce((sum, image) => sum + image.different, 0);
      if (row.different === 0) row.verdict = 'matched';
      assert.equal(hash(fs.readFileSync(driver)), fingerprint);
      assert.equal(hash(fs.readFileSync(path.join(classes, 'curves.otf'))), cubicHash);
      assert.equal(hash(fs.readFileSync(path.join(classes, 'hangul.ttf'))), hangulHash);
      assert.equal(hash(fs.readFileSync(path.join(classes, 'test-face.ttf'))), ledger.fonts['DejaVuSerif.ttf']);
      save();
      console.log(release, host, images.size, 'images,', row.different, 'different pixels');
    }
  }
  ledger.browserIntegrity = browser.verifyIntegrity();
  save();
  assert.equal(ledger.rows.filter(row => row.verdict === 'matched').length, 6);
  assert.equal(ledger.commit, revision());
  assert.equal(hash(fs.readFileSync(hangul)), hangulHash);
  assert.equal(hash(fs.readFileSync(cubic)), cubicHash);
  assert.equal(ledger.source, hash(fs.readFileSync(source)));
  assert.deepEqual(ledger.runtime, runtimeSnapshot(root, runner));
  assert.deepEqual(ledger.fonts, fonts.snapshot());
} finally {
  await browser.close();
  fs.rmSync(tmp, {recursive: true, force: true});
}
