import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readStructureLayout} from './java_class_structure_test.mjs';

// Stock Java 25 counter mode, including the major-50 JSR fallback. The
// operands below are independent of constant-pool numbering on each host.
const skipped = 'a7000e0ec439012cc48403840001b1';
const subroutine = 'a80009b109c4370384c43a0100c4a90100c4a903e7';
const overflow = '09'.repeat(128) + '58'.repeat(128) + 'a802fe'.repeat(255) + 'b1' + '4ca901'.repeat(255);
const cases = [
  // ID, major, max_stack, max_locals, entire instruction stream
  ['after-return', 49, 0, 0, 'b1c415012c57b1'],
  ['after-throw', 49, 1, 0, '01bf0ec439012cb1'],
  ['after-goto', 49, 0, 0, skipped],
  ['after-ret', 49, 0, 5, 'a904c484012c0001b1'],
  ['dead-jsr', 49, 0, 0, 'b1a80004b1c43a012cc4a9012c'],
  ['ret-only', 49, 0, 65001, 'c4a9fde8'],
  ['subroutine', 49, 2, 257, subroutine],
  ['fallback', 50, 2, 257, subroutine],
  ['drop', 50, 0, 0, skipped],
  ['parameters', 49, 0, 5, 'b1c416025858b1'],
  ['handler', 49, 1, 301, 'b100b1c43a012cb1'],
  ['frame', 49, 2, 302, 'b1c439012cb1'],
  ['live-increment', 49, 0, 301, 'c484012c0001b1'],
  ['live-wide', 49, 2, 65535, '0ec439fffdb1'],
  ['live-load', 49, 1, 65535, 'c415fffe57b1'],
  ['dead-overflow', 49, 0, 0, 'b10ec439ffffc4a9ffff'],
  ['live-overflow', 49, 2, 1, '0ec439ffffb1'],
  ['max-before-truncation', 49, 2, 0, '0ec439fffec41501f457b1'],
  ['live-increment-overflow', 49, 0, 0, 'c484ffffffffb1'],
  ['live-ret-overflow', 49, 0, 0, 'c4a9ffff'],
  ['stack-overflow', 49, 0, 2, overflow],
  ['merge', 49, 2, 6, '04990006a70004000357a905']
];
export const COUNTER_IDS = Object.freeze(cases.map(([id]) => id));

function inspect(bytes, id, major, maxStack, maxLocals, hex) {
  const layout = readStructureLayout(bytes);
  const className = index => {
    const entry = layout.pool[index];
    assert.equal(entry?.tag, 7, id);
    assert.equal(layout.pool[entry.first]?.tag, 1, id);
    return layout.pool[entry.first].value;
  };
  assert.equal(bytes.readUInt32BE(4), major, id);
  assert.equal(className(layout.thisClass), 'classes/modern_test/CounterTarget', id);
  assert.equal(className(bytes.readUInt16BE(layout.superClassOffset)), 'java/lang/Object', id);
  assert.deepEqual([layout.flags, layout.interfaceCount, layout.fields.entries.length,
    layout.methods.entries.length, layout.attributes.entries.length], [33, 0, 0, 1, 0], id);
  const method = layout.methods.entries[0], {code} = method;
  assert.deepEqual([method.name, method.flags, method.descriptor],
    id === 'parameters' ? ['value', 1, '(JD)V'] : ['value', 9, '()V'], id);
  assert.deepEqual(method.attributes.entries.map(entry => entry.name), ['Code'], id);
  const codeLength = hex.length / 2;
  assert.deepEqual([code.maxStack, code.maxLocals, code.codeLength], [maxStack, maxLocals, codeLength], id);
  const instructions = bytes.subarray(code.instructionsOffset, code.instructionsOffset + codeLength);
  assert.equal(instructions.toString('hex'), hex, id);
  assert.equal(code.handlerCount, id === 'handler' ? 1 : 0, id);
  if (id === 'handler')
    assert.equal(bytes.subarray(code.handlersOffset, code.handlersOffset + 8).toString('hex'), '0001000300030000');
  assert.deepEqual(code.attributes.entries.map(entry => entry.name), id === 'frame' ? ['StackMapTable'] : [], id);
  if (id === 'frame') {
    const frame = code.attributes.entries[0];
    assert.equal(bytes.subarray(frame.body, frame.end).toString('hex'), '00014103');
  }
  const codeSha256 = createHash('sha256').update(instructions).digest('hex');
  return {id, major, maxStack, maxLocals, codeLength, codeSha256};
}

/** Replay the actual writer outputs. Invalid packets are never submitted for definition. */
export function assertCounterOutput(stdout, {native = false} = {}) {
  const lines = stdout.replaceAll('\r\n', '\n').split('\n');
  assert.equal(lines.pop(), '', 'Counter output must end with a newline');
  assert.equal(lines.length, 2 * cases.length, (native ? 'Native' : 'Guest') + ' counter inventory');
  return cases.map(([id, major, maxStack, maxLocals, hex], index) => {
    const [kind, name, key, encoded, ...extra] = lines[index * 2].split('|');
    assert.deepEqual([kind, name, key, ...extra], ['CF_ARTIFACT', id, id]);
    const bytes = Buffer.from(encoded, 'base64');
    assert.equal(bytes.toString('base64'), encoded, 'Canonical counter evidence for ' + id);
    const result = inspect(bytes, id, major, maxStack, maxLocals, hex);
    assert.equal(lines[index * 2 + 1], 'CASE|' + id + '|' + [maxStack, maxLocals, result.codeLength].join('/'));
    return result;
  });
}
