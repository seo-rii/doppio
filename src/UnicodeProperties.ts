/// <reference path="../vendor/pako.d.ts" />
import {inflateRaw} from 'pako';
import {release21, release25} from './UnicodeTables';

// The two tables are immutable across VMs. Choose by the VM startup property,
// never by the caller's class-file version or by a later System.setProperty.
type Thread = { getJVM(): {getSystemProperty(name: string): string} };
const tables: {[key: string]: Int32Array} = {};
const stride = 7;

function table(thread: Thread): Int32Array {
  const version = thread.getJVM().getSystemProperty('doppio.unicode.release') === '21' ? '21' : '25';
  let result = tables[version];
  if (result === undefined) {
    const encoded = version === '21' ? release21 : release25;
    const bytes = inflateRaw<Uint8Array>(Buffer.from(encoded, 'base64'));
    const raw = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    result = new Int32Array(raw.byteLength / 4);
    for (let index = 0; index < result.length; index++) result[index] = raw.getInt32(index * 4);
    tables[version] = result;
  }
  return result;
}

function lookup(thread: Thread, codePoint: number, column: number): number {
  const data = table(thread);
  let low = 0, high = data.length / stride - 1;
  if (codePoint < 0 || codePoint > 0x10ffff) return data[high * stride + column];
  while (low + 1 < high) {
    const mid = (low + high) >>> 1;
    if (data[mid * stride] <= codePoint) low = mid;
    else high = mid;
  }
  return data[low * stride + column];
}

// Each range stores its first code point, packed predicates and category,
// three simple case deltas, the numeric value and the digit for radix 36.
export const characterMethods: {[name: string]: Function} = {
  'getType(I)I': (thread: Thread, c: number) => lookup(thread, c, 1) & 31,
  'getDirectionality(I)B': (thread: Thread, c: number) => ((lookup(thread, c, 1) >>> 5) & 31) - 1,
  'getNumericValue(I)I': (thread: Thread, c: number) => lookup(thread, c, 5),
  'digit(II)I': (thread: Thread, c: number, radix: number) => {
    if (radix < 2 || radix > 36) return -1;
    const digit = lookup(thread, c, 6);
    return digit < radix ? digit : -1;
  }
};
['Lower', 'Upper', 'Title'].forEach((mode, index) => {
  characterMethods['to' + mode + 'Case(I)I'] = (thread: Thread, c: number) => c + lookup(thread, c, 2 + index);
});
['LowerCase', 'UpperCase', 'TitleCase', 'Digit', 'Defined', 'Letter', 'LetterOrDigit', 'Alphabetic',
  'Ideographic', 'JavaIdentifierStart', 'JavaIdentifierPart', 'UnicodeIdentifierStart', 'UnicodeIdentifierPart',
  'IdentifierIgnorable', 'SpaceChar', 'Whitespace', 'Mirrored'].forEach((property, index) => {
  characterMethods['is' + property + '(I)Z'] = (thread: Thread, c: number) =>
    (lookup(thread, c, 1) >>> (10 + index)) & 1;
});
