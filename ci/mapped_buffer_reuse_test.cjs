'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const runtime = process.env.DOPPIO_RELEASE_CLI_ROOT || path.resolve(__dirname, '../build/release-cli');
const {VM: {FDState, Long}} = require(path.join(runtime, 'src/doppiojvm'));
const Heap = require(path.join(runtime, 'src/heap')).default;
const fileChannel = require(path.join(runtime, 'src/natives/sun_nio')).default()['sun/nio/ch/FileChannelImpl'];
const nio = require(path.join(runtime, 'src/natives/java_nio')).default();

const length = Long.fromNumber(4);
function operation(heap, invoke) {
  return new Promise((resolve, reject) => invoke({
    getJVM: () => ({getHeap: () => heap}),
    setStatus() {},
    throwNewException(type, message) { reject(Object.assign(new Error(message), {type})); },
    asyncReturn: resolve
  }));
}

async function map(file, live, heap, mode = 1) {
  const fd = fs.openSync(file, 'r+');
  live.add(fd);
  FDState.open(fd, 0, false, 0, file);
  const descriptor = {'java/io/FileDescriptor/fd': fd};
  const channel = {'sun/nio/ch/FileChannelImpl/fd': descriptor};
  const address = await operation(heap, thread =>
    fileChannel['map0(IJJ)J'](thread, channel, mode, Long.ZERO, length));
  let retained = false;
  assert.ok(FDState.requestClose(fd, info => {
    assert.equal(info.fd, fd);
    fs.closeSync(fd);
    live.delete(fd);
  }, () => { retained = true; }));
  assert.equal(retained, true);
  return {
    fd, address,
    write(value) { heap.get_buffer(address.toNumber(), 4).write(value); },
    force() {
      return operation(heap, thread => nio['java/nio/MappedByteBuffer']['force0(Ljava/io/FileDescriptor;JJ)V'](
        thread, {}, descriptor, address, length));
    },
    unmap() {
      assert.equal(fileChannel['unmap0(JJ)I']({getJVM: () => ({getHeap: () => heap})},
        address, length), 0);
      assert.ok(!live.has(fd));
    }
  };
}

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doppio-remap-'));
  const live = new Set();
  t.after(() => {
    for (const fd of live) {
      FDState.close(fd);
      fs.closeSync(fd);
    }
    fs.rmSync(dir, {recursive: true, force: true});
  });
  const first = path.join(dir, 'first'), second = path.join(dir, 'second');
  fs.writeFileSync(first, 'old1');
  fs.writeFileSync(second, 'new2');
  return {first, second, live, heap: new Heap(32768)};
}

test('a late unmap cannot free a live allocation in a different VM', async t => {
  const {first, live, heap} = fixture(t);
  const mapping = await map(first, live, heap);
  const other = new Heap(32768);
  const held = other.malloc(4096 + 4);
  const owner = {getJVM: () => ({getHeap: () => other})};
  fileChannel['unmap0(JJ)I'](owner, mapping.address, length);
  const next = other.malloc(4096 + 4);
  assert.notEqual(next, held, 'a foreign unmap freed a live block');
  other.free(next);
  other.free(held);
  mapping.unmap();
});

test('old force cannot flush a new mapping at the same OS fd and heap address',
  {skip: process.platform !== 'linux', timeout: 15000}, async t => {
    const {first, second, live, heap} = fixture(t);
    const old = await map(first, live, heap);
    old.write('one!');
    await old.force();
    old.unmap();
    const current = await map(second, live, heap);
    assert.equal(current.fd, old.fd);
    assert.equal(current.address.toNumber(), old.address.toNumber());
    current.write('two!');
    await assert.rejects(old.force(), {type: 'Ljava/io/IOException;'});
    assert.equal(fs.readFileSync(second, 'utf8'), 'new2');
    await current.force();
    current.unmap();
    assert.equal(fs.readFileSync(first, 'utf8'), 'one!');
    assert.equal(fs.readFileSync(second, 'utf8'), 'two!');
  });

const {channelTarget, readMapped, storeMapped, releaseMappedFiles, mappedByteBufferMappings} =
  require(path.join(runtime, 'src/MappedFiles'));

function guest(heap) {
  const errors = [];
  return {errors, getJVM: () => ({getHeap: () => heap}), throwNewException: type => errors.push(type)};
}

test('an asynchronous file read cannot write through a released and reused mapped target', async t => {
  const {first, second, live, heap} = fixture(t);
  const thread = guest(heap);
  const old = await map(first, live, heap);
  const target = channelTarget(thread, old.address.toNumber(), 4);
  old.unmap();
  const current = await map(second, live, heap);
  assert.equal(current.address.toNumber(), old.address.toNumber());
  target.buffer.write('late');
  assert.equal(target.commit(4), false);
  assert.deepEqual(thread.errors, ['Ljava/io/IOException;']);
  assert.equal(heap.get_buffer(current.address.toNumber(), 4).toString(), 'new2');
  assert.equal(fs.readFileSync(second, 'utf8'), 'new2');
  current.unmap();
});

test('truncated pages fault without extending the file or touching a replacement', async t => {
  const {first, live, heap} = fixture(t);
  const thread = guest(heap);
  const current = await map(first, live, heap);
  fs.truncateSync(first, 0);
  assert.equal(readMapped(thread,current.address.toNumber(),1), false);
  assert.equal(storeMapped(thread,current.address.toNumber(),1,()=>current.write('late')), false);
  assert.deepEqual(thread.errors, ['Ljava/lang/InternalError;', 'Ljava/lang/InternalError;']);
  assert.equal(fs.statSync(first).size, 0);
  current.unmap();
});

test('VM shutdown releases outstanding read-only and private mappings in its heap only', async t => {
  const {first, second, live, heap} = fixture(t);
  const other = new Heap(32768);
  const readonly = await map(first,live,heap,0);
  const local = await map(first,live,heap,2);
  const independent = await map(second,live,other,0);
  assert.equal(live.size,3);
  releaseMappedFiles(heap);
  releaseMappedFiles(heap);
  assert.equal(mappedByteBufferMappings.has(heap),false);
  assert.equal(live.has(readonly.fd),false);
  assert.equal(live.has(local.fd),false);
  assert.deepEqual([...live],[independent.fd]);
  assert.equal(readMapped(guest(other),independent.address.toNumber(),4),true);
  independent.unmap();
});
