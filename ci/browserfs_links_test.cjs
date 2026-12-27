'use strict';

// node --test ci/browserfs_links_test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const {promisify} = require('node:util');
const BrowserFS = require('browserfs');
const fs = require('../build-shims/browserfs-fs.cjs');

function mount() {
  const root = new BrowserFS.FileSystem.MountableFileSystem();
  for (const p of ['/a', '/b']) root.mount(p, new BrowserFS.FileSystem.InMemory());
  BrowserFS.initialize(root);
}

test('hard links share one inode across directories and persist until the last unlink', async () => {
  mount();
  fs.mkdirSync('/a/sub');
  fs.writeFileSync('/a/data', 'first');
  const fd = fs.openSync('/a/data', 'r');
  await promisify(fs.link)('/a/data', '/a/sub/copy');
  assert.equal(fs.fstatSync(fd).nlink, 2);
  assert.equal(fs.statSync('/a/sub/copy').nlink, 2);
  await promisify(fs.appendFile)('/a/sub/copy', '2');
  assert.equal(fs.readFileSync('/a/data', 'utf8'), 'first2');
  await promisify(fs.writeFile)('/a/data', 'new');
  assert.equal(fs.readFileSync('/a/sub/copy', 'utf8'), 'new');
  const out = await promisify(fs.open)('/a/sub/copy', 'w');
  fs.closeSync(out);
  assert.equal(fs.statSync('/a/data').size, 0);
  fs.unlinkSync('/a/data');
  assert.equal(fs.fstatSync(fd).nlink, 1);
  fs.writeFileSync('/a/sub/copy', 'survivor');
  assert.equal(fs.readFileSync('/a/sub/copy', 'utf8'), 'survivor');
  await promisify(fs.unlink)('/a/sub/copy');
  assert.equal(fs.fstatSync(fd).nlink, 0);
  fs.closeSync(fd);
  assert.deepEqual(fs.readdirSync('/a/sub'), []);
});

test('rename over an alias preserves remaining links and same-inode renames are no-ops', () => {
  mount();
  fs.mkdirSync('/a/sub');
  fs.writeFileSync('/a/one', 'original');
  fs.linkSync('/a/one', '/a/two');
  fs.linkSync('/a/two', '/a/sub/three');
  fs.renameSync('/a/two', '/a/one');
  assert.equal(fs.statSync('/a/two').nlink, 3);
  fs.writeFileSync('/a/other', 'replacement');
  fs.renameSync('/a/other', '/a/sub/three');
  assert.equal(fs.readFileSync('/a/sub/three', 'utf8'), 'replacement');
  assert.equal(fs.readFileSync('/a/one', 'utf8'), 'original');
  assert.equal(fs.statSync('/a/two').nlink, 2);
  fs.renameSync('/a/sub/three', '/a/two');
  assert.equal(fs.statSync('/a/one').nlink, 1);
  assert.equal(fs.readFileSync('/a/two', 'utf8'), 'replacement');
});

test('link errors are reported without changing either mount', async () => {
  mount();
  fs.writeFileSync('/a/file', 'original');
  await assert.rejects(promisify(fs.link)('/a/file', '/b/other'), {code: 'EXDEV'});
  assert.throws(() => fs.linkSync('/a/file', '/a/file'), {code: 'EEXIST'});
  assert.throws(() => fs.linkSync('/a', '/a/dir'), {code: 'EPERM'});
  assert.throws(() => fs.linkSync('/a/missing', '/a/other'), {code: 'ENOENT'});
  assert.throws(() => fs.readlinkSync('/a/file'), {code: 'EINVAL'});
  assert.deepEqual(fs.readdirSync('/b'), []);
  assert.equal(fs.statSync('/a/file').nlink, 1);
  assert.equal(fs.readFileSync('/a/file', 'utf8'), 'original');
});

test('preserves literal targets and resolves parent links across guest mounts', async () => {
  mount();
  fs.mkdirSync('/b/data');
  fs.mkdirSync('/b/data/sub');
  fs.writeFileSync('/b/data/item', 'text');
  await promisify(fs.symlink)('/b/data/sub', '/a/dir', 'dir');
  fs.symlinkSync('dir/../item', '/a/alias');
  assert.equal(await promisify(fs.readlink)('/a/alias'), 'dir/../item');
  assert.equal(await promisify(fs.realpath)('/a/alias'), '/b/data/item');
  assert.ok((await promisify(fs.lstat)('/a/alias')).isSymbolicLink());
  assert.ok((await promisify(fs.stat)('/a/alias')).isFile());
  assert.equal(fs.readFileSync('/a/alias', 'utf8'), 'text');
  fs.writeFileSync('/a/alias', 'new');
  assert.equal(fs.readFileSync('/b/data/item', 'utf8'), 'new');
  fs.unlinkSync('/b/data/item');
  assert.ok(!fs.existsSync('/a/alias'));
  assert.ok(fs.lstatSync('/a/alias').isSymbolicLink());
  assert.throws(() => fs.openSync('/a/alias', 'wx'), {code: 'EEXIST'});
  fs.writeFileSync('/a/alias', 'created');
  assert.equal(fs.readFileSync('/b/data/item', 'utf8'), 'created');
  fs.unlinkSync('/a/alias');
  assert.ok(fs.statSync('/a/dir').isDirectory());
  assert.throws(() => fs.statSync('/b/data/item/..'), {code: 'ENOTDIR'});
  assert.throws(() => fs.statSync('/b/missing/..'), {code: 'ENOENT'});
});

test('bounded cycles and links to symlink inodes on an unmounted InMemory root', async () => {
  BrowserFS.initialize(new BrowserFS.FileSystem.InMemory());
  fs.symlinkSync('two', '/one');
  fs.symlinkSync('one', '/two');
  await assert.rejects(promisify(fs.stat)('/one'), {code: 'ELOOP'});
  assert.equal(fs.existsSync('/one'), false);
  fs.linkSync('/one', '/alias');
  assert.equal(fs.readlinkSync('/alias'), 'two');
  assert.equal(fs.lstatSync('/one').nlink, 2);
  fs.unlinkSync('/one');
  fs.writeFileSync('/file', 'resolved');
  fs.renameSync('/file', '/two');
  assert.equal(fs.readFileSync('/alias', 'utf8'), 'resolved');
  fs.unlinkSync('/alias');
  assert.equal(fs.readFileSync('/two', 'utf8'), 'resolved');
});

test('open aliases see replacements of the data buffer and survive unlink without retargeting', async () => {
  mount();
  fs.writeFileSync('/a/data', 'abcdef');
  fs.linkSync('/a/data', '/a/alias');
  const a = fs.openSync('/a/data', 'r+');
  const b = fs.openSync('/a/alias', 'r+');
  const B = BrowserFS.BFSRequire('buffer').Buffer;
  const read = fd => {
    const bytes = B.alloc(fs.fstatSync(fd).size);
    assert.equal(fs.readSync(fd, bytes, 0, bytes.length, 0), bytes.length);
    return bytes.toString();
  };
  try {
    fs.ftruncateSync(a, 3);
    assert.equal(read(b), 'abc');
    fs.writeSync(b, B.from('DEF'), 0, 3, 3);
    assert.equal(read(a), 'abcDEF');
    fs.unlinkSync('/a/alias');
    fs.renameSync('/a/data', '/a/prior');
    fs.writeFileSync('/a/data', 'new');
    fs.writeSync(a, B.from('!'), 0, 1, 0);
    assert.equal(fs.readFileSync('/a/prior', 'utf8'), '!bcDEF');
    fs.unlinkSync('/a/prior');
    fs.writeFileSync('/a/alias', 'other');
    await promisify(fs.ftruncate)(a, 2);
    assert.equal(read(b), '!b');
    fs.writeSync(b, B.from('z'), 0, 1, 1);
    assert.equal(read(a), '!z');
    assert.equal(fs.fstatSync(a).nlink, 0);
  } finally {
    fs.closeSync(a);
    fs.closeSync(b);
  }
  assert.equal(fs.readFileSync('/a/data', 'utf8'), 'new');
  assert.equal(fs.readFileSync('/a/alias', 'utf8'), 'other');
});
