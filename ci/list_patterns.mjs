import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {treeDigest} from './prepare_java_compatibility_toolchains.mjs';
import {validateToolchains} from './run_java_compatibility.mjs';

const write = process.argv[2] === '--write';
assert.deepEqual(process.argv.slice(2), write ? ['--write'] : []);
const marker = JSON.parse(fs.readFileSync('build/java-compatibility-toolchains/toolchains.json'));
const lockBytes = fs.readFileSync('ci/java_compatibility_toolchains.lock.json');
const lock = JSON.parse(lockBytes);
validateToolchains(marker, lock, createHash('sha256').update(lockBytes).digest('hex'), [21, 25]);
const jdk = marker.toolchains.find(t => t.feature === 25);
assert.equal(treeDigest(jdk.home), lock.toolchains.find(t => t.id === jdk.id).treeSha256);
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-list-format-'));
const folder = 'classes/modern_classlib/java/text/';
const file = folder + 'DoppioListPatterns.java';
try {
  const javac = (...args) => execFileSync(path.join(jdk.home, 'bin/javac'),
    ['-proc:none', '-encoding', 'UTF-8', ...args]);
  javac('-d', temp, 'ci/library_probes/ListFormatSnapshot.java');
  const snapshot = (opts, ...args) => execFileSync(path.join(jdk.home, 'bin/java'),
    ['-Xverify:all', ...opts, '-cp', temp, 'ListFormatSnapshot', ...args],
    {encoding:'utf8', maxBuffer:16 * 1024 * 1024});
  const data = snapshot([]);
  const tags = new Map(), patterns = new Map(), groups = new Map();
  function index(map, values) {
    const row = JSON.stringify(values);
    if (!map.has(row)) map.set(row, map.size);
    return map.get(row);
  }
  for (const row of data.trimEnd().split('\n')) {
    const [tag, ...values] = row.split('\t');
    assert.match(tag, /^[a-zA-Z0-9-]+$/);
    assert.equal(values.length, 5);
    if (!tags.has(tag)) tags.set(tag, []);
    tags.get(tag).push(index(patterns, values));
  }
  assert.equal(tags.size, 1158);
  const ids = Array.from(tags.values(), group => {
    assert.equal(group.length, 9);
    return index(groups, group);
  });
  const lines = [
    '// Generated from the locked JDK 25 ListFormat API by node ci/list_patterns.mjs --write.',
    'package java.text;', '', 'final class DoppioListPatterns {',
    '  private DoppioListPatterns() {}'
  ];
  function table(type, name, rows, width) {
    lines.push('  static final ' + type + '[] ' + name + ' = {');
    for (let i = 0; i < rows.length; i += width)
      lines.push('    ' + rows.slice(i, i + width).join(', ') + ',');
    lines.push('  };');
  }
  table('String', 'TAGS', Array.from(tags.keys(), s => JSON.stringify(s)), 8);
  table('short', 'GROUPS', ids, 16);
  table('short[]', 'INDICES', Array.from(groups.keys(), s => '{' + s.slice(1,-1) + '}'), 2);
  table('String[]', 'PATTERNS', Array.from(patterns.keys(), s => '{' + s.slice(1,-1) + '}'), 1);
  const source = [...lines, '}', ''].join('\n');
  if (write) fs.writeFileSync(file, source);
  else assert.ok(fs.readFileSync(file, 'utf8') === source, 'ListFormat locale data drifted');
  if (!write) {
    // Compare every locale/style/type at lengths 1..6 without patching unrelated modules.
    const patch = path.join(temp, 'patch');
    fs.mkdirSync(patch);
    javac('--patch-module', 'java.base=' + folder, '-d', patch, file, folder + 'ListFormat.java');
    const native = snapshot([], 'roundtrip');
    const guest = snapshot(['--patch-module', 'java.base=' + patch], 'roundtrip');
    if (native !== guest) {
      const expected = native.split('\n'), actual = guest.split('\n');
      const row = expected.findIndex((line, n) => actual[n] !== line);
      assert.equal(actual[row], expected[row], 'ListFormat differential mismatch at row ' + (row + 1));
      assert.fail('ListFormat differential length mismatch');
    }
    console.log('ListFormat', tags.size, 'locales,', ids.length * 9 * 6, 'format and parse comparisons');
  }
} finally {
  fs.rmSync(temp, {recursive:true, force:true});
}
