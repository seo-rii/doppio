/// <reference path="../vendor/pako.d.ts" />
import {inflateRaw} from 'pako';
import {release21, release25, names} from './UnicodeTables';
import {subsets21, subsets25} from './UnicodeSubsetData';

// The two tables are immutable across VMs. Choose by the VM startup property,
// never by the caller's class-file version or by a later System.setProperty.
type Thread = { getJVM(): {getSystemProperty(name: string): string} };
const tables: {[key: string]: Int32Array} = {};
const stride = 8;
function profile(thread: Thread): number {
  return thread.getJVM().getSystemProperty('doppio.unicode.release') === '21' ? 1 : 2;
}

function table(thread: Thread): Int32Array {
  const version = profile(thread) === 1 ? '21' : '25';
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

export const emojiMethods: {[name: string]: Function} = {};
['Emoji', 'EmojiPresentation', 'EmojiModifier', 'EmojiModifierBase', 'EmojiComponent',
    'ExtendedPictographic'].forEach((name, index) => {
  emojiMethods['is' + name + '(I)Z'] = (thread: Thread, c: number) => (lookup(thread, c, 7) >>> index) & 1;
});

interface CharacterNames {
  literals: Map<number, string>;
  reverse: Map<string, number>;
  ranges: {begin: number, end: number, prefix: string}[];
}
const dictionaries: {[key: number]: CharacterNames} = {};

// The much larger name dictionary is needed only by getName and codePointOf.
// Block-derived names share a prefix and never expand into per-point entries.
function dictionary(thread: Thread): CharacterNames {
  const mask = profile(thread);
  if (dictionaries[mask]) return dictionaries[mask];
  const table: CharacterNames = {literals: new Map(), reverse: new Map(), ranges: []};
  const bytes = inflateRaw<Uint8Array>(Buffer.from(names, 'base64'));
  for (const line of Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8').split('\n')) {
    const [profiles, start, length, label] = line.split('\t');
    if (!(Number(profiles) & mask)) continue;
    const begin = Number(start);
    if (label.endsWith(' ')) {
      table.ranges.push({begin, end: begin + Number(length), prefix: label});
    } else {
      table.literals.set(begin, label);
      table.reverse.set(label, begin);
    }
  }
  table.ranges.sort((a, b) => a.begin - b.begin);
  return dictionaries[mask] = table;
}

export function characterName(thread: Thread, codePoint: number): string {
  const {literals, ranges} = dictionary(thread);
  const name = literals.get(codePoint);
  if (name !== undefined) return name;
  let low = 0, high = ranges.length;
  while (low < high) {
    const mid = (low + high) >>> 1, range = ranges[mid];
    if (codePoint < range.begin) high = mid;
    else if (codePoint >= range.end) low = mid + 1;
    else return range.prefix + codePoint.toString(16).toUpperCase();
  }
  return null;
}

export function codePointForName(thread: Thread, normalized: string): number {
  const value = dictionary(thread).reverse.get(normalized);
  if (value !== undefined) return value;
  const suffix = normalized.substring(normalized.lastIndexOf(' ') + 1);
  if (!/^[0-9A-F]{1,6}$/.test(suffix)) return -1;
  const cp = parseInt(suffix, 16);
  return characterName(thread, cp) === normalized ? cp : -1;
}

function fold(thread: Thread, cp: number): number {
  if (cp < 128) return cp >= 65 && cp <= 90 ? cp + 32 : cp;
  const upper = cp + lookup(thread, cp, 3);
  return upper + lookup(thread, upper, 2);
}

function boundedPoint(value: string, i: number, start: number, end: number): number {
  const unit = value.charCodeAt(i);
  if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < end) return value.codePointAt(i);
  if (unit >= 0xdc00 && unit <= 0xdfff && i > start) {
    const high = value.charCodeAt(i - 1);
    if (high >= 0xd800 && high <= 0xdbff) return value.codePointAt(i - 1);
  }
  return unit;
}

/** Compare Java UTF-16 offsets, pairing surrogates only inside the requested
 * region. A matching leading surrogate can be followed by unequal low units. */
export function compareIgnoringCase(thread: Thread, left: string, start: number, end: number,
    right: string, other: number, limit: number): number {
  let i = start, j = other;
  while (i < end && j < limit) {
    const a = left.charCodeAt(i), b = right.charCodeAt(j);
    if (a !== b) {
      const pair = a >= 0xd800 && a <= 0xdfff || b >= 0xd800 && b <= 0xdfff;
      // The compact Latin-1 comparison path on the reference JDK compares
      // individual UTF-16 units against the Latin-1 operand.
      if (pair && /[^\x00-\xff]/.test(left) && /[^\x00-\xff]/.test(right)) {
        const first = boundedPoint(left,i,start,end), second = boundedPoint(right,j,other,limit);
        const result = fold(thread, first) - fold(thread, second);
        if (result !== 0) return result;
        if (first > 0xffff && a <= 0xdbff) i++;
        if (second > 0xffff && b <= 0xdbff) j++;
      } else {
        const result = fold(thread,a) - fold(thread,b);
        if (result !== 0) return result;
      }
    }
    i++;
    j++;
  }
  return (end - start) - (limit - other);
}

interface SubsetTable {
  fields: string[];
  aliases: [string, number][];
  ranges: [number, number][];
}
const subsets: {[release: number]: {[name: string]: SubsetTable}} = {};

export function unicodeSubset(name: string, release: number): SubsetTable {
  if (!subsets[release]) {
    const source = release === 21 ? subsets21 : subsets25;
    const bytes = inflateRaw<Uint8Array>(Buffer.from(source, 'base64'));
    subsets[release] = JSON.parse(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8'));
  }
  return subsets[release][name];
}
