/** Compiler / runtime projections on the retained java.util classes. */
type Part = number | Buffer;
const word = (n: number) => {
  const b = Buffer.alloc(2); b.writeUInt16BE(n & 0xffff, 0); return b;
};
const length4 = (n: number) => {
  const b = Buffer.alloc(4); b.writeUInt32BE(n, 0); return b;
};
const pack = (...parts: Part[]) => Buffer.concat(parts.map(p => typeof p === 'number' ? Buffer.from([p]) : p));
const op = (code: number, index: number) => pack(code, word(index));
const signature = (p: string) => 'L' + p + ';';
const util = 'java/util/', concurrent = util + 'concurrent/', zip = util + 'zip/', jar = util + 'jar/';
const logging = util + 'logging/', stream = 'Ljava/util/stream/Stream;', text = 'Ljava/lang/String;';
const object = 'Ljava/lang/Object;', throwable = 'Ljava/lang/Throwable;', charset = 'Ljava/nio/charset/Charset;';
const typeList = (s: string): string[] => s.match(/\[*(?:L[^;]+;|[BZCIJSFD])/g) || [];
const width = (t: string) => t === 'J' || t === 'D' ? 2 : 1;
const returnOp = (t: string) => t === 'V' ? 0xb1 : t === 'J' ? 0xad : t === 'F' ? 0xae :
  t === 'D' ? 0xaf : t[0] === 'L' || t[0] === '[' ? 0xb0 : 0xac;
function load(t: string, slot: number) {
  const code = t === 'J' ? 0x16 : t === 'D' ? 0x18 : t === 'F' ? 0x17 :
    t[0] === 'L' || t[0] === '[' ? 0x19 : 0x15;
  return pack(code, slot);
}

type Member = {name: string; desc: string; bytes: Buffer};
type Details = {generic?: string; exceptions?: string[]; frames?: Buffer; locals?: number; handlers?: Buffer};

/** Constant pool extension leaves existing references and attribute offsets
 * within each method intact. Only explicitly replaced Code attributes change. */
class Projection {
  private utf8: string[] = [];
  private cache = new Map<string, number>();
  private constants: Buffer[] = [];
  private fields: Member[] = [];
  private methods: Member[] = [];
  private interfaces: number[] = [];
  private poolEnd: number;
  private attrs: Buffer;
  readonly self: string;
  constructor(readonly owner: string, private readonly source: Buffer) {
    this.self = signature(owner);
    let p = 10;
    for (let i = 1; i < source.readUInt16BE(8); i++) {
      const tag = source[p++];
      if (tag === 1) {
        const n = source.readUInt16BE(p);
        this.utf8[i] = source.toString('utf8', p + 2, p + 2 + n);
        p += 2 + n;
      } else if (tag === 5 || tag === 6) { i++; p += 8; }
      else if (tag === 3 || tag === 4 || tag === 9 || tag === 10 || tag === 11 ||
          tag === 12 || tag === 17 || tag === 18) p += 4;
      else if (tag === 15) p += 3;
      else if (tag === 7 || tag === 8 || tag === 16 || tag === 19 || tag === 20) p += 2;
      else throw new Error('Unexpected constant ' + tag + ' in ' + owner);
    }
    this.poolEnd = p;
    p += 6;
    for (let count = source.readUInt16BE(p); count > 0; count--) this.interfaces.push(source.readUInt16BE(p += 2));
    p += 2;
    for (const table of [this.fields, this.methods]) {
      const count = source.readUInt16BE(p); p += 2;
      for (let j = 0; j < count; j++) {
        const start = p, name = this.utf8[source.readUInt16BE(p + 2)], desc = this.utf8[source.readUInt16BE(p + 4)];
        const attributes = source.readUInt16BE(p + 6); p += 8;
        for (let k = 0; k < attributes; k++) p += 6 + source.readUInt32BE(p + 2);
        table.push({name, desc, bytes: Buffer.from(source.slice(start, p))});
      }
    }
    this.attrs = source.slice(p);
  }

  private constant(key: string, data: Buffer) {
    if (!this.cache.has(key)) this.cache.set(key, this.source.readUInt16BE(8) + this.constants.push(data) - 1);
    return this.cache.get(key);
  }
  private utf(value: string) {
    const b = Buffer.from(value, 'utf8');
    return this.constant('u' + value, pack(1, word(b.length), b));
  }
  cls(name: string) { return this.constant('c' + name, op(7, this.utf(name))); }
  literal(value: string) { return op(0x13, this.constant('s' + value, op(8, this.utf(value)))); }
  ref(code: number, owner: string, name: string, desc: string) {
    const tag = code < 0xb6 ? 9 : code === 0xb9 ? 11 : 10;
    const pair = this.constant('p' + name + ':' + desc, pack(12, word(this.utf(name)), word(this.utf(desc))));
    const ref = this.constant(tag + ':' + owner + ':' + pair, pack(tag, word(this.cls(owner)), word(pair)));
    return op(code, ref);
  }
  call(owner: string, name: string, desc: string) { return this.ref(0xb8, owner, name, desc); }
  special(owner: string, name: string, desc: string) { return this.ref(0xb7, owner, name, desc); }
  virtual(owner: string, name: string, desc: string) { return this.ref(0xb6, owner, name, desc); }
  get(name: string, desc: string) { return this.ref(0xb4, this.owner, name, desc); }
  put(name: string, desc: string) { return this.ref(0xb5, this.owner, name, desc); }
  implement(name: string) { this.interfaces.push(this.cls(name)); }
  attr(name: string, body: Buffer) { return pack(word(this.utf(name)), length4(body.length), body); }
  private declare(table: Member[], flags: number, name: string, desc: string, attrs: Buffer[]) {
    if (table.some(m => m.name === name && m.desc === desc)) throw new Error('Duplicate ' + this.owner + '.' + name + desc);
    table.push({name, desc, bytes: pack(word(flags), word(this.utf(name)), word(this.utf(desc)), word(attrs.length), ...attrs)});
  }
  field(flags: number, name: string, desc: string) { this.declare(this.fields, flags, name, desc, []); }
  fieldFlags(name: string, desc: string, flags: number) {
    const field = this.fields.find(m => m.name === name && m.desc === desc);
    if (!field) throw new Error('Missing field ' + this.owner + '.' + name);
    field.bytes.writeUInt16BE(flags, 0);
  }
  duplicate(name: string, desc: string, copy: string, flags: number) {
    const bytes = Buffer.from(this.existing(name, desc).bytes);
    bytes.writeUInt16BE(flags, 0);
    bytes.writeUInt16BE(this.utf(copy), 2);
    this.methods.push({name: copy, desc, bytes});
    return this.body(copy, desc);
  }
  existing(name: string, desc: string) {
    const member = this.methods.find(m => m.name === name && m.desc === desc);
    if (!member) throw new Error('Missing method ' + this.owner + '.' + name + desc);
    return member;
  }
  access(name: string, desc: string, flags: number) { this.existing(name, desc).bytes.writeUInt16BE(flags, 0); }
  body(name: string, desc: string) {
    const b = this.existing(name, desc).bytes;
    for (let i = b.readUInt16BE(6), p = 8; i > 0; i--, p += 6 + b.readUInt32BE(p + 2)) {
      if (this.utf8[b.readUInt16BE(p)] === 'Code')
        return b.slice(p + 14, p + 14 + b.readUInt32BE(p + 10));
    }
    throw new Error('Missing body for ' + this.owner + '.' + name);
  }
  rename(name: string, desc: string, replacement: string, flags: number) {
    const m = this.existing(name, desc);
    m.name = replacement;
    m.bytes.writeUInt16BE(flags, 0);
    m.bytes.writeUInt16BE(this.utf(replacement), 2);
  }
  replace(name: string, desc: string, stack: number, body: Buffer, details: Details = {}) {
    const m = this.existing(name, desc), b = m.bytes;
    for (let i = b.readUInt16BE(6), p = 8; i > 0; i--, p += 6 + b.readUInt32BE(p + 2)) {
      if (this.utf8[b.readUInt16BE(p)] !== 'Code') continue;
      m.bytes = pack(b.slice(0, p), this.code(b.readUInt16BE(0), desc, stack, body, details),
        b.slice(p + 6 + b.readUInt32BE(p + 2)));
      return;
    }
    throw new Error('Missing Code in ' + this.owner + '.' + name);
  }
  private code(flags: number, desc: string, stack: number, body: Buffer, details: Details) {
    const slots = typeList(desc.slice(1, desc.indexOf(')'))).reduce((n, t) => n + width(t), flags & 8 ? 0 : 1);
    const frames = details.frames ? pack(word(1), this.attr('StackMapTable', details.frames)) : word(0);
    return this.attr('Code', pack(word(stack), word(details.locals || slots), length4(body.length), body,
      details.handlers || word(0), frames));
  }
  method(flags: number, name: string, desc: string, stack: number, body: Buffer, details: Details = {}) {
    const attrs = [this.code(flags, desc, stack, body, details)];
    if (details.generic) attrs.push(this.attr('Signature', word(this.utf(details.generic))));
    if (details.exceptions) attrs.push(this.attr('Exceptions', pack(word(details.exceptions.length),
      ...details.exceptions.map(t => word(this.cls(t))))));
    this.declare(this.methods, flags, name, desc, attrs);
  }
  delegate(flags: number, name: string, desc: string, helper: string, details: Details = {}, target = name) {
    const args = (flags & 8 ? '' : this.self) + desc.slice(1, desc.indexOf(')'));
    const result = desc.slice(desc.indexOf(')') + 1);
    let slots = 0;
    const body = typeList(args).map(t => {
      const next = load(t, slots); slots += width(t); return next;
    });
    this.method(flags, name, desc, Math.max(slots, width(result)), pack(...body,
      this.call(helper, target, '(' + args + ')' + result), returnOp(result)), details);
  }
  build() {
    const data = this.source;
    return pack(data.slice(0, 8), word(data.readUInt16BE(8) + this.constants.length),
      data.slice(10, this.poolEnd), ...this.constants, data.slice(this.poolEnd, this.poolEnd + 6),
      word(this.interfaces.length), ...this.interfaces.map(word),
      word(this.fields.length), ...this.fields.map(m => m.bytes),
      word(this.methods.length), ...this.methods.map(m => m.bytes), this.attrs);
  }
}

function summary(c: Projection, primitive: string) {
  const sum = primitive === 'D' ? 'D' : 'J';
  const args = 'J' + primitive + primitive + sum;
  const variable = (slot: number) => load(primitive, slot);
  const upper = 3 + width(primitive), total = upper + width(primitive);
  const helper = util + 'DoppioUtilities';
  const check = primitive === 'D' ?
    pack(variable(3), variable(upper), variable(total), c.call(helper, 'validate', '(DDD)V')) :
    pack(variable(3), ...(primitive === 'I' ? [0x85] : []), variable(upper),
      ...(primitive === 'I' ? [0x85] : []), c.call(helper, 'validate', '(JJ)V'));
  const set = (name: string, t: string, slot: number) => pack(0x2a, load(t, slot), c.put(name, t));
  const populate = pack(check, set('count', 'J', 1), set('min', primitive, 3), set('max', primitive, upper),
    set('sum', sum, total), ...(primitive === 'D' ? [set('simpleSum', sum, total)] : []));
  // The empty case keeps the SDK's own min/max sentinels and zero sums.
  const code = pack(0x2a, c.special(c.owner, '<init>', '()V'), 0x1f, c.call(helper, 'populated', '(J)Z'),
    0x99, word(populate.length + 3), populate, 0xb1);
  const types = typeList(args).map(t => t === 'D' ? 3 : t === 'J' ? 4 : 1);
  const frames = pack(word(1), 255, word(code.length - 1), word(types.length + 1),
    op(7, c.cls(c.owner)), ...types, word(0));
  c.method(1, '<init>', '(' + args + ')V', 6, code, {frames});
}

function basic(c: Projection, name: string) {
  const helper = util + 'DoppioUtilities';
  const strings = '()Ljava/util/stream/Stream<Ljava/lang/String;>;';
  switch (name) {
    case 'IntSummaryStatistics': return summary(c, 'I');
    case 'LongSummaryStatistics': return summary(c, 'J');
    case 'DoubleSummaryStatistics': return summary(c, 'D');
    case 'HashMap':
    case 'WeakHashMap':
    case 'HashSet': {
      const set = name === 'HashSet';
      const parameters = set ? '<E:Ljava/lang/Object;>' : '<K:Ljava/lang/Object;V:Ljava/lang/Object;>';
      c.delegate(9, 'new' + name, '(I)' + c.self, helper,
        {generic: parameters + '(I)L' + c.owner + (set ? '<TE;>;' : '<TK;TV;>;')});
      break;
    }
    case 'Collections': {
      const random = 'Ljava/util/random/RandomGenerator;';
      c.delegate(9, 'shuffle', '(Ljava/util/List;' + random + ')V', helper,
        {generic: '(Ljava/util/List<*>;' + random + ')V'});
      break;
    }
    case 'Currency':
      c.delegate(1, 'getNumericCodeAsString', '()' + text, helper);
      c.delegate(9, 'availableCurrencies', '()' + stream, helper, {generic: '()Ljava/util/stream/Stream<Ljava/util/Currency;>;'});
      break;
    case 'TimeZone':
      c.delegate(9, 'availableIDs', '()' + stream, helper, {generic: strings});
      c.delegate(9, 'availableIDs', '(I)' + stream, helper, {generic: '(I' + strings.slice(1)});
      break;
    case 'ResourceBundle':
      for (const locale of ['', 'Ljava/util/Locale;'])
        c.delegate(9, 'getBundle', '(' + text + locale + 'Ljava/lang/Module;)' + c.self, helper);
      break;
    case 'NoSuchElementException':
      for (const message of [true, false]) {
        const desc = '(' + (message ? text : '') + throwable + ')V';
        c.method(1, '<init>', desc, 3, pack(0x2a, 0x2b, ...(message ? [0x2c] : []),
          c.special('java/lang/RuntimeException', '<init>', desc), 0xb1));
      }
      break;
    case 'Properties': {
      c.method(1, '<init>', '(I)V', 2, pack(0x2a, 0x1b, c.special(util + 'Hashtable', '<init>', '(I)V'), 0xb1));
      const first = '(Ljava/io/OutputStream;' + text;
      c.method(1, 'storeToXML', first + charset + ')V', 4, pack(0x2a, 0x2b, 0x2c, 0x2d,
        c.virtual('java/nio/charset/Charset', 'name', '()' + text),
        c.virtual(c.owner, 'storeToXML', first + text + ')V'), 0xb1), {exceptions: ['java/io/IOException']});
      break;
    }
    case 'spi/LocaleNameProvider':
      // The provider default supplies no localized value, after checking
      // every parameter. Concrete providers can override either operation.
      for (const key of [true, false]) {
        const args = key ? text : text + text;
        const require = c.call('java/util/Objects', 'requireNonNull', '(' + object + ')' + object);
        const checks = (key ? [1, 2] : [1, 2, 3]).map(i => pack(0x2a + i, require, 0x57));
        c.method(1, 'getDisplayUnicodeExtension' + (key ? 'Key' : 'Type'),
          '(' + args + 'Ljava/util/Locale;)' + text, 1, pack(...checks, 0x01, 0xb0));
      }
      break;
    case 'concurrent/locks/AbstractQueuedLongSynchronizer':
      c.access('<init>', '()V', 1);
      break;
    case 'concurrent/locks/LockSupport':
      c.method(9, 'setCurrentBlocker', '(' + object + ')V', 2,
        pack(c.call('java/lang/Thread', 'currentThread', '()Ljava/lang/Thread;'), 0x2a,
          c.call(c.owner, 'setBlocker', '(Ljava/lang/Thread;' + object + ')V'), 0xb1));
      break;
    case 'concurrent/locks/StampedLock':
      for (const kind of ['Lock', 'OptimisticRead', 'ReadLock', 'WriteLock'])
        c.delegate(9, 'is' + kind + 'Stamp', '(J)Z', concurrent + 'locks/DoppioStamps');
      break;
    case 'concurrent/DelayQueue':
      c.method(1, 'remove', '()Ljava/util/concurrent/Delayed;', 1,
        pack(0x2a, c.special(util + 'AbstractQueue', 'remove', '()' + object),
          op(0xc0, c.cls(concurrent + 'Delayed')), 0xb0), {generic: '()TE;'});
      break;
    case 'concurrent/ConcurrentHashMap$CollectionView':
      c.access('removeAll', '(Ljava/util/Collection;)Z', 1);
      break;
  }
}

function scanner(c: Projection) {
  const readable = 'Ljava/lang/Readable;', decoder = 'Ljava/nio/charset/CharsetDecoder;';
  const input = 'Ljava/io/InputStream;', file = 'Ljava/io/File;', channel = 'Ljava/nio/channels/ReadableByteChannel;';
  const io = {exceptions: ['java/io/IOException']};
  c.access('<init>', '(Ljava/nio/file/Path;' + charset + ')V', 1);
  for (const type of [input, file, channel]) {
    const extra = type === input ? [] : [c.virtual('java/nio/charset/Charset', 'newDecoder', '()' + decoder)];
    if (type !== file)
      extra.push(c.call(c.owner, 'makeReadable', '(' + type + (type === input ? charset : decoder) + ')' + readable));
    c.method(1, '<init>', '(' + type + charset + ')V', 3,
      pack(0x2a, 0x2b, 0x2c, ...extra, c.special(c.owner, '<init>', '(' + (type === file ? file + decoder : readable) + ')V'),
        0xb1), type === file ? io : {});
  }
  const cursor = util + 'DoppioScanPosition', state = signature(cursor);
  const pattern = 'Ljava/util/regex/Pattern;', locale = 'Ljava/util/Locale;';
  const current = pack(0x2a, c.get('doppioCursor', state));
  c.field(2, 'doppioCursor', state);
  c.method(2, 'doppio$cursor', '()' + state, 3, pack(0x2a, current,
    c.call(cursor, 'get', '(' + state + ')' + state), 0x5a, c.put('doppioCursor', state), 0xb0));

  // Mirror the scanner operations that invalidate an active traversal.
  // The retained numeric and string overloads delegate to these entry points.
  function track(name: string, args: string, result: string) {
    const desc = '(' + args + ')' + result, original = 'doppio$' + name;
    c.rename(name, desc, original, 2);
    const invoke = pack(0x2a, ...typeList(args).map((type, i) => load(type, i + 1)), c.special(c.owner, original, desc));
    const change = pack(current, c.call(cursor, 'change', '(' + state + ')V'));
    let code = pack(change, invoke);
    if (name === 'useLocale' || name === 'useRadix') {
      const field = name === 'useLocale' ? 'locale' : 'defaultRadix';
      // Compare only after validation. Reapplying a locale or radix is a no-op.
      code = pack(current, 0x2a, c.get(field, args), invoke, 0x57, 0x2a, c.get(field, args),
        c.call(cursor, name === 'useLocale' ? 'locale' : 'radix', '(' + state + args + args + ')V'), 0x2a);
    } else if (name === 'findWithinHorizon') {
      code = pack(change, invoke, 0x4e, 0x2a, current, 0x2a, 0x2a, c.get('position', 'I'), 0x2d,
        c.call(cursor, 'end', '(' + state + c.self + 'I' + text + ')I'), c.put('position', 'I'),
        0x2a, current, 0x2a, c.get('matchValid', 'Z'), c.call(cursor, 'valid', '(' + state + 'Z)Z'),
        c.put('matchValid', 'Z'), 0x2d);
    }
    c.method(1, name, desc, 5, pack(code, returnOp(result)), {locals: 4});
  }
  for (const arg of ['', pattern]) {
    track('hasNext', arg, 'Z');
    track('next', arg, text);
  }
  for (const arg of [text, pattern]) track('useDelimiter', arg, c.self);
  track('hasNextLine', '', 'Z');
  track('nextLine', '', text);
  track('findInLine', pattern, text);
  track('findWithinHorizon', pattern + 'I', text);
  track('skip', pattern, c.self);
  track('reset', '', c.self);
  track('useLocale', locale, c.self);
  track('useRadix', 'I', c.self);
  for (const arg of ['', text, pattern]) {
    const result = arg ? 'Ljava/util/regex/MatchResult;' : text;
    const helper = c.owner + (arg ? '$DoppioFindAll' : '$DoppioTokens');
    const check = arg ? pack(0x2b, c.call(util + 'Objects', 'requireNonNull', '(' + object + ')' + object), 0x57) : pack();
    c.method(1, arg ? 'findAll' : 'tokens', '(' + arg + ')' + stream, 3,
      pack(check, 0x2a, c.special(c.owner, 'ensureOpen', '()V'), 0x2a, ...(arg ? [0x2b] : []),
        0x2a, c.special(c.owner, 'doppio$cursor', '()' + state),
        c.call(helper, 'stream', '(' + c.self + arg + state + ')' + stream), 0xb0),
      {generic: '(' + arg + ')Ljava/util/stream/Stream<' + result + '>;'});
  }
}
function zips(c: Projection, name: string) {
  const helper = zip + 'DoppioZipBuffers', buffer = 'Ljava/nio/ByteBuffer;';
  if (name === 'zip/ZipEntry') {
    const time = 'Ljava/time/LocalDateTime;', fileTime = 'Ljava/nio/file/attribute/FileTime;';
    c.method(1, 'getTimeLocal', '()' + time, 3, pack(0x2a, c.get('xdostime', 'J'), 0x2a, c.get('mtime', fileTime),
      c.call(helper, 'localTime', '(J' + fileTime + ')' + time), 0xb0));
    c.method(1, 'setTimeLocal', '(' + time + ')V', 3, pack(0x2a, 0x2b, c.call(helper, 'dosTime', '(' + time + ')J'),
      c.put('xdostime', 'J'), 0x2a, 0x2b, c.call(helper, 'extendedTime', '(' + time + ')' + fileTime),
      c.put('mtime', fileTime), 0xb1));
    return;
  }

  const inflating = name === 'zip/Inflater';
  const operation = inflating ? 'inflate' : 'deflate', format = 'java/util/zip/DataFormatException';
  c.implement('java/lang/AutoCloseable');
  c.replace('ensureOpen', '()V', 3, pack(0x2a, c.get('zsRef', 'Ljava/util/zip/ZStreamRef;'),
    c.virtual(zip + 'ZStreamRef', 'address', '()J'), c.literal(name.slice(4)),
    c.call(helper, 'ensureOpen', '(JLjava/lang/String;)V'), 0xb1));
  c.method(1, 'close', '()V', 1, pack(0x2a, c.virtual(c.owner, 'end', '()V'), 0xb1));
  c.field(2, 'doppioInput', buffer);
  c.method(1, 'setInput', '(' + buffer + ')V', 2,
    pack(0x2a, 0x2b, c.call(helper, 'copy', '(' + buffer + ')[B'), c.virtual(c.owner, 'setInput', '([B)V'),
      0x2a, 0x2b, c.put('doppioInput', buffer), 0xb1));
  for (const original of ['setInput', 'reset', 'end']) {
    const input = original === 'setInput', desc = input ? '([BII)V' : '()V';
    c.rename(original, desc, 'doppio$' + original, 2);
    c.method(1, original, desc, 4, pack(0x2a, ...(input ? [0x2b, 0x1c, 0x1d] : []),
      c.special(c.owner, 'doppio$' + original, desc), 0x2a, 0x01, c.put('doppioInput', buffer), 0xb1));
  }

  // Route the deepest byte[] overload as well, since input and output
  // buffers can be combined freely with the existing array methods.
  const desc = inflating ? '([BII)I' : '([BIII)I';
  c.rename(operation, desc, 'doppio$' + operation, 2);
  const work = pack(0x2a, 0x2b, 0x1c, 0x1d, ...(inflating ? [] : [0x15, 4]),
    c.special(c.owner, 'doppio$' + operation, desc));
  const update = pack(0x2a, c.get('doppioInput', buffer), 0x2a, c.get('len', 'I'),
    c.call(helper, 'consumed', '(' + buffer + 'I)V'));
  const returned = pack(work, update, 0xac);
  const details: Details = {};
  if (inflating) {
    const error = c.cls(format);
    details.exceptions = [format];
    details.frames = pack(word(1), 64 + returned.length, op(7, error));
    details.handlers = pack(word(1), word(0), word(work.length), word(returned.length), word(error));
  }
  c.method(1, operation, desc, 5, inflating ? pack(returned, update, 0xbf) : returned, details);
  c.delegate(1, 'setDictionary', '(' + buffer + ')V', helper);
  c.delegate(1, operation, '(' + buffer + ')I', helper, inflating ? {exceptions: [format]} : {});
  if (!inflating) c.delegate(1, 'deflate', '(' + buffer + 'I)I', helper);
}
function jars(c: Projection, name: string) {
  if (name === 'jar/Attributes$Name') {
    c.field(0x19, 'MULTI_RELEASE', c.self);
    const body = c.body('<clinit>', '()V');
    if (body.length !== 205 || body[204] !== 0xb1) throw new Error('Unexpected Attributes.Name initializer');
    c.replace('<clinit>', '()V', 3, pack(body.slice(0, -1), op(0xbb, c.cls(c.owner)), 0x59,
      c.literal('Multi-Release'), c.special(c.owner, '<init>', '(' + text + ')V'),
      c.ref(0xb3, c.owner, 'MULTI_RELEASE', c.self), 0xb1));
    return;
  }
  if (name === 'jar/JarEntry') {
    c.method(1, 'getRealName', '()' + text, 1, pack(0x2a, c.special(zip + 'ZipEntry', 'getName', '()' + text), 0xb0));
    return;
  }

  const helper = jar + 'DoppioJar', version = 'Ljava/lang/Runtime$Version;';
  const entry = 'Ljava/util/zip/ZipEntry;', input = 'Ljava/io/InputStream;', io = {exceptions: ['java/io/IOException']};
  c.field(2, 'doppioVersion', 'I');
  const target = pack(0x2a, c.get('doppioVersion', 'I'));
  c.method(1, '<init>', '(Ljava/io/File;ZI' + version + ')V', 4,
    pack(0x19, 4, c.call(helper, 'target', '(' + version + ')I'), 0x36, 5,
      0x2a, 0x2b, 0x1c, 0x1d, c.special(c.owner, '<init>', '(Ljava/io/File;ZI)V'),
      0x2a, 0x15, 5, c.put('doppioVersion', 'I'), 0xb1), {...io, locals: 6});
  for (const name of ['baseVersion', 'runtimeVersion']) c.delegate(9, name, '()' + version, helper);
  const archive = 'Ljava/util/zip/ZipFile;';
  c.method(0x11, 'isMultiRelease', '()Z', 1, pack(0x2a, c.call(helper, 'isMultiRelease', '(' + archive + ')Z'), 0xac));
  c.method(0x11, 'getVersion', '()' + version, 2,
    pack(0x2a, target, c.call(helper, 'getVersion', '(' + archive + 'I)' + version), 0xb0));
  c.method(1, 'versionedStream', '()' + stream, 2,
    pack(0x2a, target, c.call(helper, 'versionedStream', '(' + archive + 'I)' + stream), 0xb0),
    {generic: '()Ljava/util/stream/Stream<Ljava/util/jar/JarEntry;>;'});

  const lookup = '(' + text + ')' + entry, read = '(' + entry + ')' + input;
  c.rename('getEntry', lookup, 'doppio$rawEntry', 2);
  c.method(1, 'getEntry', lookup, 4, pack(0x2a, 0x2a, 0x2b, target,
    c.call(helper, 'physical', '(' + archive + text + 'I)' + text),
    c.special(c.owner, 'doppio$rawEntry', lookup), 0x2b, c.call(helper, 'view', '(' + entry + text + ')' + entry), 0xb0));
  // Verification and byte access still use the original archive entry.
  c.rename('getInputStream', read, 'doppio$readEntry', 2);
  c.method(0x21, 'getInputStream', read, 2, pack(0x2a, 0x2b, c.call(helper, 'physical', '(' + entry + ')' + entry),
    c.special(c.owner, 'doppio$readEntry', read), 0xb0), io);
}
function loggingMethods(c: Projection, name: string) {
  const helper = logging + 'DoppioLogValues', io = {exceptions: ['java/io/IOException']};
  const log = 'Ljava/util/logging/LogRecord;', level = 'Ljava/util/logging/Level;';
  if (name === 'logging/LogRecord') {
    const instant = 'Ljava/time/Instant;';
    c.field(2, 'longThreadID', 'J');
    c.field(2, 'nanoAdjustment', 'I');
    c.method(1, 'getInstant', '()' + instant, 3,
      pack(0x2a, c.get('millis', 'J'), 0x2a, c.get('nanoAdjustment', 'I'), c.call(helper, 'instant', '(JI)' + instant), 0xb0));
    c.method(1, 'setInstant', '(' + instant + ')V', 3,
      pack(0x2a, 0x2b, c.virtual('java/time/Instant', 'toEpochMilli', '()J'), c.put('millis', 'J'),
        0x2a, 0x2b, c.call(helper, 'adjustment', '(' + instant + ')I'), c.put('nanoAdjustment', 'I'), 0xb1));
    c.replace('setMillis', '(J)V', 3,
      pack(0x2a, 0x1f, c.put('millis', 'J'), 0x2a, 3, c.put('nanoAdjustment', 'I'), 0xb1));
    c.method(1, 'getLongThreadID', '()J', 3, pack(0x2a, c.get('longThreadID', 'J'), 0x2a, c.get('threadID', 'I'),
      c.call(helper, 'currentId', '(JI)J'), 0xad));
    c.method(1, 'setLongThreadID', '(J)' + log, 3, pack(0x2a, 0x1f, c.put('longThreadID', 'J'),
      0x2a, 0x1f, c.call(helper, 'threadId', '(J)I'), c.put('threadID', 'I'), 0x2a, 0xb0));
    c.replace('setThreadID', '(I)V', 3, pack(0x2a, 0x1b, c.put('threadID', 'I'),
      0x2a, 0x1b, 0x85, c.put('longThreadID', 'J'), 0xb1));
  } else if (name === 'logging/Logger') {
    const bundle = 'Ljava/util/ResourceBundle;', record = logging + 'LogRecord';
    for (const error of [false, true]) {
      const extra = error ? throwable : '[' + object;
      const configure = pack(op(0xbb, c.cls(record)), 0x59, 0x2b, 0x2d,
        c.special(record, '<init>', '(' + level + text + ')V'), 0x59, 0x19, 4,
        c.virtual(record, error ? 'setThrown' : 'setParameters', '(' + extra + ')V'));
      const publish = pack(0x2a, configure, 0x2c, c.special(c.owner, 'doLog', '(' + log + bundle + ')V'));
      const code = pack(0x2a, 0x2b, c.virtual(c.owner, 'isLoggable', '(' + level + ')Z'),
        0x99, word(publish.length + 3), publish, 0xb1);
      c.method(error ? 1 : 0x81, 'logrb', '(' + level + bundle + text + extra + ')V', 5, code,
        {frames: pack(word(1), code.length - 1)});
    }
  } else if (name === 'logging/LogManager') {
    const list = 'Ljava/util/List;', runnable = 'Ljava/lang/Runnable;', props = 'Ljava/util/Properties;';
    const input = 'Ljava/io/InputStream;', fn = 'Ljava/util/function/Function;';
    const generic = 'Ljava/util/function/Function<' + text + 'Ljava/util/function/BiFunction<' + text.repeat(3) + '>;>;';
    c.field(0x42, 'doppioListeners', list);
    const permit = pack(0x2a, c.virtual(c.owner, 'checkPermission', '()V'));
    const listeners = pack(0x2a, c.get('doppioListeners', list));
    const notify = pack(listeners, c.call(helper, 'notifyListeners', '(' + list + ')V'));
    for (const action of ['add', 'remove']) {
      const add = action === 'add';
      c.method(0x21, action + 'ConfigurationListener', '(' + runnable + ')' + (add ? c.self : 'V'), 3,
        pack(permit, 0x2a, listeners, 0x2b, c.call(helper, action, '(' + list + runnable + ')' + list),
          c.put('doppioListeners', list), ...(add ? [0x2a, 0xb0] : [0xb1])));
    }
    const read = '(' + input + ')V';
    c.rename('readConfiguration', read, 'doppio$read', 2);
    c.method(1, 'readConfiguration', read, 2, pack(0x2a, 0x2b, c.special(c.owner, 'doppio$read', read), notify, 0xb1),
      {exceptions: ['java/io/IOException', 'java/lang/SecurityException']});
    for (const from of ['', input]) {
      c.method(1, 'updateConfiguration', '(' + from + fn + ')V', 4,
        pack(permit, 0x2a, 0x2a, c.get('props', props), 0x2b, ...(from ? [0x2c] : []),
          c.call(helper, 'update', '(' + props + from + fn + ')' + props), c.put('props', props),
          0x2a, c.special(c.owner, 'setLevelsOnExistingLoggers', '()V'), notify, 0xb1),
        {...io, generic: '(' + from + generic + ')V'});
    }
  } else if (name === 'logging/FileHandler$MeteredStream') {
    c.field(0, 'doppioBytes', 'J');
    for (const desc of ['(I)V', '([B)V', '([BII)V']) {
      const old = c.body('write', desc);
      if (old[old.length - 1] !== 0xb1) throw new Error('Unexpected logging meter');
      const size = desc === '(I)V' ? pack(4) : desc === '([B)V' ? pack(0x2b, 0xbe) : pack(0x1d);
      c.replace('write', desc, 5, pack(old.slice(0, -1), 0x2a, 0x59, c.get('doppioBytes', 'J'),
        size, 0x85, 0x61, c.put('doppioBytes', 'J'), 0xb1));
    }
  } else {
    const acquire = c.body('openFiles', '()V');
    if (acquire[333] !== 0xb6 || acquire[336] !== 0xc6) throw new Error('Unexpected logging lock');
    c.call(helper, 'tryLock', '(Ljava/nio/channels/FileChannel;)Ljava/nio/channels/FileLock;').copy(acquire, 333);
    c.field(2, 'doppioLimit', 'J');
    c.method(1, '<init>', '(' + text + 'JIZ)V', 5, pack(0x2a, 0x2b, 0x20, c.call(helper, 'checkedLimit', '(J)I'),
      0x15, 4, 0x15, 5, c.special(c.owner, '<init>', '(' + text + 'IIZ)V'),
      0x2a, 0x20, c.put('doppioLimit', 'J'), 0xb1), io);
    const meter = logging + 'FileHandler$MeteredStream', desc = '(' + log + ')V';
    const old = c.body('publish', desc);
    if (old.length !== 52 || old[39] !== 0xbb || old[51] !== 0xb1) throw new Error('Unexpected logging rotation');
    const counter = (name: string, type: string) => pack(0x2a, c.get('meter', signature(meter)), c.ref(0xb4, meter, name, type));
    const body = pack(old.slice(0, 18), 0x2a, c.get('limit', 'I'), 0x2a, c.get('doppioLimit', 'J'),
      counter('written', 'I'), counter('doppioBytes', 'J'), c.call(helper, 'rotate', '(IJIJ)Z'),
      0x99, word(15), old.slice(39));
    c.replace('publish', desc, 6, body, {frames: pack(word(2), 9, body.length - 11)});
  }
}
const poolName = concurrent + 'ForkJoinPool', taskName = concurrent + 'ForkJoinTask';
const poolSig = signature(poolName), taskSig = signature(taskName), queueName = poolName + '$WorkQueue';
const runnableSig = 'Ljava/lang/Runnable;', callableSig = signature(concurrent + 'Callable');
const unitSig = signature(concurrent + 'TimeUnit'), genericT = '<T:' + object + '>';
const taskT = 'L' + taskName + '<TT;>;', anyTask = 'L' + taskName + '<*>;';

function joins(c: Projection, name: string) {
  if (c.owner === taskName) {
    const timed = '(J' + unitSig + ')Z', helper = concurrent + 'DoppioJoins';
    c.delegate(0x11, 'quietlyJoin', timed, helper, {exceptions: ['java/lang/InterruptedException']});
    c.delegate(0x11, 'quietlyJoinUninterruptibly', timed, helper);
    c.delegate(0x0c, 'pollSubmission', '()' + taskSig, helper, {generic: '()' + anyTask});
    c.delegate(9, 'adaptInterruptible', '(' + callableSig + ')' + taskSig, helper,
      {generic: genericT + '(L' + concurrent + 'Callable<+TT;>;)' + taskT});
    c.delegate(9, 'adaptInterruptible', '(' + runnableSig + object + ')' + taskSig, helper,
      {generic: genericT + '(' + runnableSig + 'TT;)' + taskT});
    c.delegate(9, 'adaptInterruptible', '(' + runnableSig + ')' + taskSig, helper,
      {generic: '(' + runnableSig + ')' + anyTask});
    return;
  }

  const group = 'Ljava/lang/ThreadGroup;', queue = signature(queueName);
  const erase = pack(0x2a, c.virtual(c.owner, 'eraseThreadLocals', '()V'));
  c.field(2, 'clearAfterTopLevel', 'Z');
  // The retained work queue invokes afterTopLevelExec after draining local tasks.
  c.replace('afterTopLevelExec', '()V', 1, pack(0x2a, c.get('clearAfterTopLevel', 'Z'),
    0x99, word(7), erase, 0xb1), {frames: pack(word(1), 11)});
  c.method(4, '<init>', '(' + group + poolSig + 'Z)V', 4, pack(
    0x2a, 0x2b, 1, c.literal('aForkJoinWorkerThread'),
    c.special('java/lang/Thread', '<init>', '(' + group + runnableSig + text + ')V'),
    0x2a, 0x1d, 4, 0x82, c.put('clearAfterTopLevel', 'Z'),
    0x2a, c.virtual(c.owner, 'afterTopLevelExec', '()V'),
    0x2a, 0x2c, c.put('pool', poolSig), 0x2a, 0x2c, 0x2a,
    c.virtual(poolName, 'registerWorker', '(' + c.self + ')' + queue), c.put('workQueue', queue), 0xb1));
  c.method(1, 'getQueuedTaskCount', '()I', 1, pack(0x2a, c.get('workQueue', queue),
    c.virtual(queueName, 'queueSize', '()I'), 0xac));
}
function scheduling(c: Projection) {
  const helper = concurrent + 'DoppioScheduler', state = signature(helper);
  const current = pack(0x2a, c.get('doppioTimers', state)), push = '(' + taskSig + ')V';
  c.implement(concurrent + 'ScheduledExecutorService');
  c.field(0x42, 'doppioTimers', state);
  c.method(0x22, 'doppio$scheduler', '()' + state, 3, pack(0x2a, 0x2a, current,
    c.call(helper, 'get', '(' + poolSig + state + ')' + state), 0x5a, c.put('doppioTimers', state), 0xb0));

  // A graceful shutdown may still have accepted one-shot timers. Close the
  // retained executor only after those timers have submitted or been cancelled.
  c.rename('isShutdown', '()Z', 'doppio$stopped', 2);
  c.method(1, 'isShutdown', '()Z', 2, pack(current, 0x2a, c.special(poolName, 'doppio$stopped', '()Z'),
    c.call(helper, 'stopped', '(' + state + 'Z)Z'), 0xac));
  c.rename('externalPush', push, 'doppio$push', 2);
  c.method(0x10, 'externalPush', push, 2, pack(current, c.call(helper, 'checkSubmission', '(' + state + ')V'),
    0x2a, 0x2b, c.special(poolName, 'doppio$push', push), 0xb1));
  const close = (force: number) => pack(c.call(poolName, 'checkPermission', '()V'), current, force,
    c.call(helper, 'shutdown', '(' + state + 'Z)Z'));
  const stop = pack(0x2a, 3, 4, c.special(poolName, 'tryTerminate', '(ZZ)Z'), 0x57);
  const graceful = pack(close(3), 0x99, word(stop.length + 3), stop, 0xb1);
  c.replace('shutdown', '()V', 3, graceful, {frames: pack(word(1), graceful.length - 1)});
  const now = '()Ljava/util/List;';
  c.replace('shutdownNow', now, 3, pack(close(4), 0x57, 0x2a, 4, 4,
    c.special(poolName, 'tryTerminate', '(ZZ)Z'), 0x57, c.call(util + 'Collections', 'emptyList', now), 0xb0));

  function call(name: string, desc: string, generic?: string) {
    const args = typeList(desc.slice(1, desc.indexOf(')')));
    let slots = 1;
    const loads = args.map(t => {
      const code = load(t, slots); slots += width(t); return code;
    });
    c.method(1, name, desc, Math.max(slots, 2),
      pack(0x2a, c.special(poolName, 'doppio$scheduler', '()' + state), ...loads,
        c.virtual(helper, name, desc), returnOp(desc.slice(desc.indexOf(')') + 1))), {generic});
  }
  const scheduled = 'L' + concurrent + 'ScheduledFuture', any = scheduled + '<*>;';
  const delay = 'J' + unitSig + ')', recurring = '(' + runnableSig + 'J' + delay;
  const callableV = 'L' + concurrent + 'Callable<TV;>;', genericV = '<V:' + object + '>';
  call('schedule', '(' + runnableSig + delay + scheduled + ';', '(' + runnableSig + delay + any);
  call('schedule', '(' + callableSig + delay + scheduled + ';', genericV + '(' + callableV + delay + scheduled + '<TV;>;');
  for (const name of ['scheduleAtFixedRate', 'scheduleWithFixedDelay'])
    call(name, recurring + scheduled + ';', recurring + any);
  const consumer = 'Ljava/util/function/Consumer', taskV = 'L' + taskName + '<TV;>;';
  call('submitWithTimeout', '(' + callableSig + 'J' + unitSig + consumer + ';)' + taskSig,
    genericV + '(' + callableV + 'J' + unitSig + consumer + '<-' + taskV + '>;)' + taskV);
  call('getDelayedTaskCount', '()J');
  call('cancelDelayedTasksOnShutdown', '()V');
  c.delegate(1, 'invokeAllUninterruptibly', '(Ljava/util/Collection;)Ljava/util/List;', helper, {
    generic: genericT + '(Ljava/util/Collection<+Ljava/util/concurrent/Callable<TT;>;>;)Ljava/util/List<Ljava/util/concurrent/Future<TT;>;>;'
  });
}

function pools(c: Projection) {
  const push = '(' + taskSig + ')V', submit = '(' + taskSig + ')' + taskSig;
  // Lazy submission uses the same memory ordering, resize, and locking paths.
  // Omit only the call that would signal an idle worker at publication time.
  function lazy(source: string, target: string, offset: number, flags: number) {
    const code = c.duplicate(source, push, target, flags);
    if (code[offset] !== 0xb6) throw new Error('Unexpected ' + source + ' signal');
    pack(0x57, 0x57, 0x57).copy(code, offset);
    return code;
  }
  if (c.owner === queueName) {
    lazy('push', 'doppio$lazily', 90, 0x10);
    return;
  }

  scheduling(c);
  const helper = concurrent + 'DoppioForkPolicy', policy = signature(helper), queue = signature(queueName);
  const handler = 'Ljava/lang/Thread$UncaughtExceptionHandler;', factory = signature(poolName + '$ForkJoinWorkerThreadFactory');
  const regular = '(I' + factory + handler + 'Z', predicate = 'Ljava/util/function/Predicate;';
  const extended = regular + 'III' + predicate + 'J' + unitSig + ')V';
  const configured = pack(0x2a, c.get('doppioPolicy', policy));
  c.field(2, 'doppioPolicy', policy);
  // Both target releases take a core-size hint but create workers on demand.
  c.method(1, '<init>', extended, 10, pack(0x2a, 0x1b, 0x2c, 0x2d, 0x15, 4,
    c.special(poolName, '<init>', regular + ')V'), 0x2a, op(0xbb, c.cls(helper)), 0x59,
    0x1b, 0x15, 6, 0x15, 7, 0x19, 8, 0x16, 9, 0x19, 11,
    c.special(helper, '<init>', '(III' + predicate + 'J' + unitSig + ')V'), c.put('doppioPolicy', policy), 0xb1),
    {generic: extended.replace(predicate, 'Ljava/util/function/Predicate<-' + poolSig + '>;')});

  lazy('externalSubmit', 'doppio$lazily', 419, 2);
  const generic = genericT + '(' + taskT + ')' + taskT;
  c.method(1, 'externalSubmit', submit, 2, pack(0x2b, c.call(util + 'Objects', 'requireNonNull', '(' + object + ')' + object),
    0x57, 0x2a, 0x2b, c.virtual(poolName, 'externalPush', push), 0x2b, 0xb0), {generic});
  const worker = concurrent + 'ForkJoinWorkerThread';
  const fromWorker = pack(0x2a, 0x2b, c.call(helper, 'fromWorker', '(' + poolSig + taskSig + ')Z'));
  const local = pack(c.call('java/lang/Thread', 'currentThread', '()Ljava/lang/Thread;'), op(0xc0, c.cls(worker)),
    c.ref(0xb4, worker, 'workQueue', queue), 0x2b, c.virtual(queueName, 'doppio$lazily', push), 0x2b, 0xb0);
  c.method(1, 'lazySubmit', submit, 2, pack(fromWorker, 0x99, word(local.length + 3), local,
    0x2a, 0x2b, c.special(poolName, 'doppio$lazily', push), 0x2b, 0xb0),
    {generic, frames: pack(word(1), fromWorker.length + 3 + local.length)});

  // Relative active and total counts share ctl with the idle-worker stack.
  // Retry the change on contention with workers modifying any of those bits.
  const unsafe = 'sun/misc/Unsafe';
  const control = pack(c.ref(0xb2, poolName, 'U', signature(unsafe)), 0x2a, c.ref(0xb2, poolName, 'CTL', 'J'));
  c.fieldFlags('config', 'I', 0x40);
  const validate = pack(0x2a, 0x2a, c.get('config', 'I'), 0x1b, c.call(helper, 'validate', '(' + poolSig + 'II)I'), 0x3d);
  const change = pack(0x2a, c.get('ctl', 'J'), 0x42, control, 0x21, 0x21, 0x1c, 0x1b,
    c.call(helper, 'shifted', '(JII)J'), c.virtual(unsafe, 'compareAndSwapLong', '(' + object + 'JJJ)Z'));
  const update = pack(0x2a, 0x2a, c.get('config', 'I'), 0x1b, c.call(helper, 'configured', '(II)I'), c.put('config', 'I'));
  const wake = pack(0x2a, 0x2a, c.get('workQueues', '[' + queue), 1, c.virtual(poolName, 'signalWork', '([' + queue + queue + ')V'));
  c.method(0x21, 'setParallelism', '(I)I', 10,
    pack(validate, change, 0x99, word(-change.length), update, 0x2a, c.virtual(poolName, 'hasQueuedSubmissions', '()Z'),
      0x99, word(3 + wake.length), wake, 0x1c, 0xac),
    {locals: 5, frames: pack(word(2), 252, word(validate.length), 1, change.length + 3 + update.length + 7 + wake.length - 1)});
  c.replace('getCommonPoolParallelism', '()I', 1, pack(c.ref(0xb2, poolName, 'common', poolSig),
    c.virtual(poolName, 'getParallelism', '()I'), 0xac));

  // Preserve the original CAS transitions, idle stack and exception tables.
  const compensate = c.body('tryCompensate', '(' + queue + ')Z');
  const wait = c.body('awaitWork', '(' + queue + 'I)Z');
  if (compensate[179] !== 0x15 || compensate[236] !== 0x15 || compensate[262] !== 0xbb ||
      wait[260] !== 0x14 || wait[278] !== 0x37) throw new Error('Unexpected worker policy layout');
  c.method(2, 'doppio$canBlock', '(III)Z', 4, pack(configured, 0x1b, 0x1c, 0x1d,
    c.call(helper, 'canBlock', '(' + policy + 'III)Z'), 0xac));
  c.method(2, 'doppio$full', '(II)Z', 5, pack(configured, 0x2a, 0x1b, 0x1c, c.ref(0xb2, poolName, 'commonMaxSpares', 'I'),
    c.call(helper, 'full', '(' + policy + poolSig + 'III)Z'), 0xac));
  c.method(2, 'doppio$saturated', '()Z', 2, pack(configured, 0x2a,
    c.call(helper, 'saturated', '(' + policy + poolSig + ')Z'), 0xac));
  c.method(2, 'doppio$decrement', '()V', 7, pack(control, 0x0a, 0x10, 48, 0x79, 0x75,
    c.virtual(unsafe, 'getAndAddLong', '(' + object + 'JJ)J'), 0x58, 0xb1));
  pack(0x2a, 0x15, 10, 0x15, 7, 0x15, 9, c.special(poolName, 'doppio$canBlock', '(III)Z'),
    0x99, word(236 - 189)).copy(compensate, 179);
  pack(0x2a, 0x15, 10, 0x15, 7, c.special(poolName, 'doppio$full', '(II)Z'), 0x99, word(272 - 244),
    0x2a, c.special(poolName, 'doppio$saturated', '()Z'), 0x99, word(262 - 251),
    0, 0, 0x2a, c.special(poolName, 'doppio$decrement', '()V'), 4, 0xac).copy(compensate, 236);
  // Keep both existing frame boundaries (a long at 272 and long/int at 276).
  pack(configured, 0x15, 15, c.call(helper, 'timeout', '(' + policy + 'I)J'),
    0, 0, 0, 4, 0, 0, 0).copy(wait, 260);
}
const transforms = new Map<string, (c: Projection, name: string) => void>();
for (const name of [
  'IntSummaryStatistics',
  'LongSummaryStatistics',
  'DoubleSummaryStatistics',
  'HashMap',
  'WeakHashMap',
  'HashSet',
  'Collections',
  'Currency',
  'TimeZone',
  'ResourceBundle',
  'NoSuchElementException',
  'Properties',
  'spi/LocaleNameProvider',
  'concurrent/locks/AbstractQueuedLongSynchronizer',
  'concurrent/locks/LockSupport',
  'concurrent/locks/StampedLock',
  'concurrent/DelayQueue',
  'concurrent/ConcurrentHashMap$CollectionView'
]) transforms.set(name, basic);
for (const name of [
  'Scanner'
]) transforms.set(name, scanner);
for (const name of [
  'zip/Deflater',
  'zip/Inflater',
  'zip/ZipEntry'
]) transforms.set(name, zips);
for (const name of [
  'jar/JarEntry',
  'jar/JarFile',
  'jar/Attributes$Name'
]) transforms.set(name, jars);
for (const name of [
  'logging/FileHandler',
  'logging/FileHandler$MeteredStream',
  'logging/LogRecord',
  'logging/LogManager',
  'logging/Logger'
]) transforms.set(name, loggingMethods);
for (const name of [
  'concurrent/ForkJoinTask',
  'concurrent/ForkJoinWorkerThread'
]) transforms.set(name, joins);
for (const name of [
  'concurrent/ForkJoinPool',
  'concurrent/ForkJoinPool$WorkQueue'
]) transforms.set(name, pools);

export function applyUtilityOverlays(type: string, data: Buffer): Buffer {
  if (!type.startsWith('Ljava/util/')) return data;
  const name = type.slice(11, -1);
  const transform = transforms.get(name);
  if (!transform) return data;
  const c = new Projection(util + name, data);
  transform(c, name);
  return c.build();
}
