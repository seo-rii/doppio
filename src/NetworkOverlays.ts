/** Network and channel additions use the same bodies in the compiler
 * projection and the bootstrap loader. Keep existing per-instance state
 * in the SDK classes and delegate policy and data processing to Java. */
const word = (n: number) => Buffer.from([n >>> 8, n & 255]);
const length = (n: number) => Buffer.concat([word(n >>> 16), word(n)]);
function pack(...parts: (number | Buffer)[]): Buffer {
  return Buffer.concat(parts.map(p => typeof p === 'number' ? Buffer.from([p]) : p));
}
function endOfMember(bytes: Buffer, offset: number): number {
  let at = offset + 8;
  for (let n = bytes.readUInt16BE(offset + 6); n > 0; n--) at += 6 + bytes.readUInt32BE(at + 2);
  return at;
}

const objectType = 'Ljava/lang/Object;', stringType = 'Ljava/lang/String;', charset = 'Ljava/nio/charset/Charset;';
const io = ['java/io/IOException'];
const files = 'Ljava/nio/file/FileSystem;', path = 'Ljava/nio/file/Path;', loader = 'Ljava/lang/ClassLoader;';
const map = 'Ljava/util/Map;', family = 'Ljava/net/ProtocolFamily;', consumer = 'Ljava/util/function/Consumer;';
const provider = 'java/nio/channels/spi/SelectorProvider';

class Overlay {
  private readonly count: number;
  private readonly cpEnd: number;
  private readonly names: string[] = [];
  private readonly constants: Buffer[] = [];
  private readonly newFields: Buffer[] = [];
  private readonly extras: Buffer[] = [];
  private readonly cache = new Map<string, number>();
  private readonly members = new Map<string, number>();
  private readonly fields: number;
  private readonly methods: number;
  private readonly bodies: Buffer[] = [];
  private readonly tail: number;

  constructor(private data: Buffer, readonly owner: string) {
    this.count = data.readUInt16BE(8);
    let pos = 10;
    for (let i = 1; i < this.count; i++) {
      const tag = data[pos++];
      if (tag === 1) {
        const size = data.readUInt16BE(pos);
        this.names[i] = data.toString('utf8', pos + 2, pos + 2 + size);
        this.cache.set('u:' + this.names[i], i);
        pos += 2 + size;
      } else if (tag === 5 || tag === 6) { pos += 8; i++; }
      else if (tag === 7 || tag === 8 || tag === 16 || tag === 19 || tag === 20) pos += 2;
      else if (tag === 15) pos += 3;
      else if (tag === 3 || tag === 4 || (tag >= 9 && tag <= 12) || tag === 17 || tag === 18) pos += 4;
      else throw new Error('Unknown constant in ' + owner);
    }
    this.cpEnd = pos;
    this.fields = pos += 8 + data.readUInt16BE(pos + 6) * 2;
    pos += 2;
    for (let i = data.readUInt16BE(this.fields); i > 0; i--) pos = endOfMember(data, pos);
    this.methods = pos;
    pos += 2;
    for (let i = data.readUInt16BE(this.methods); i > 0; i--) {
      const end = endOfMember(data, pos);
      this.members.set(this.names[data.readUInt16BE(pos + 2)] + this.names[data.readUInt16BE(pos + 4)], this.bodies.length);
      this.bodies.push(data.slice(pos, end));
      pos = end;
    }
    this.tail = pos;
  }

  private cp(key: string, build: () => Buffer): number {
    if (!this.cache.has(key)) this.cache.set(key, this.count + this.constants.push(build()) - 1);
    return this.cache.get(key);
  }

  utf(name: string): number {
    return this.cp('u:' + name, () => pack(1, word(name.length), Buffer.from(name, 'ascii')));
  }

  cls(name: string): number {
    return this.cp('c:' + name, () => pack(7, word(this.utf(name))));
  }

  text(value: string): Buffer {
    return pack(0x13, word(this.cp('s:' + value, () => pack(8, word(this.utf(value))))));
  }

  op(op: number, type: string, name: string, desc: string): Buffer {
    const tag = op >= 0xb2 && op <= 0xb5 ? 9 : 10;
    const pair = this.cp('p:' + name + desc, () => pack(12, word(this.utf(name)), word(this.utf(desc))));
    const ref = this.cp(tag + ':' + type + ':' + pair, () => pack(tag, word(this.cls(type)), word(pair)));
    return pack(op, word(ref));
  }

  field(flags: number, name: string, type: string, value?: number, signature?: string): void {
    const constant = signature ? pack(word(1), word(this.utf('Signature')), length(2), word(this.utf(signature))) :
      value === undefined ? word(0) : pack(word(1), word(this.utf('ConstantValue')), length(2),
      word(this.cp('i:' + value, () => pack(3, length(value)))));
    this.newFields.push(pack(word(flags), word(this.utf(name)), word(this.utf(type)), constant));
  }

  private index(key: string): number {
    if (!this.members.has(key)) throw new Error('Missing SDK method ' + this.owner + '.' + key);
    return this.members.get(key);
  }

  access(key: string, flags: number): void {
    const i = this.index(key);
    this.bodies[i] = pack(word(flags), this.bodies[i].slice(2));
  }

  private code(body: Buffer, stack: number, locals: number): Buffer {
    return pack(word(this.utf('Code')), length(body.length + 12), word(stack), word(locals),
      length(body.length), body, word(0), word(0));
  }

  defaultMethod(key: string, stack: number, locals: number, body: Buffer): void {
    const i = this.index(key), original = this.bodies[i];
    if (!(original.readUInt16BE(0) & 0x400)) throw new Error('Expected abstract SDK method: ' + key);
    this.bodies[i] = pack(word(original.readUInt16BE(0) & ~0x400), original.slice(2, 6),
      word(original.readUInt16BE(6) + 1), original.slice(8), this.code(body, stack, locals));
  }

  /** Change a single invoke while retaining the handler and frame offsets. */
  replaceCall(key: string, offset: number, replacement: Buffer): void {
    const i = this.index(key), body = Buffer.from(this.bodies[i]);
    for (let p = 8; p < body.length; p += 6 + body.readUInt32BE(p + 2)) {
      if (this.names[body.readUInt16BE(p)] !== 'Code') continue;
      const at = p + 14 + offset;
      if (offset + 3 > body.readUInt32BE(p + 10) || body[at] !== 0xb6 || replacement.length !== 3)
        throw new Error('Unexpected invocation in ' + this.owner + '.' + key);
      replacement.copy(body, at);
      this.bodies[i] = body;
      return;
    }
    throw new Error('Missing Code: ' + key);
  }

  change(key: string, modify: (body: Buffer) => Buffer, stack: number, replaceAll = false): void {
    const i = this.index(key), old = this.bodies[i];
    for (let p = 8; p < old.length; p += 6 + old.readUInt32BE(p + 2)) {
      if (this.names[old.readUInt16BE(p)] !== 'Code') continue;
      const before = old.slice(p + 14, p + 14 + old.readUInt32BE(p + 10));
      if (!replaceAll && old.readUInt16BE(p + 14 + before.length) !== 0) throw new Error('Unexpected handlers: ' + key);
      const after = this.code(modify(before), Math.max(stack, old.readUInt16BE(p + 6)), old.readUInt16BE(p + 8));
      this.bodies[i] = pack(old.slice(0, p), after, old.slice(p + 6 + old.readUInt32BE(p + 2)));
      return;
    }
    throw new Error('Missing Code: ' + key);
  }

  append(key: string, stack: number, extra: Buffer): void {
    this.change(key, before => {
      if (before[before.length - 1] !== 0xb1) throw new Error('Unexpected return: ' + key);
      return pack(before.slice(0, -1), extra, 0xb1);
    }, stack);
  }

  method(flags: number, name: string, desc: string, stack: number, locals: number, body: Buffer,
      errors: string[] = [], signature?: string): void {
    if (this.members.has(name + desc)) throw new Error('Duplicate method: ' + this.owner + '.' + name + desc);
    const attrs = [this.code(body, stack, locals)];
    if (errors.length) attrs.push(pack(word(this.utf('Exceptions')), length(2 + errors.length * 2),
      word(errors.length), ...errors.map(type => word(this.cls(type)))));
    if (signature) attrs.push(pack(word(this.utf('Signature')), length(2), word(this.utf(signature))));
    this.extras.push(pack(word(flags), word(this.utf(name)), word(this.utf(desc)), word(attrs.length), ...attrs));
  }

  delegate(flags: number, name: string, desc: string, target: string, errors: string[] = [],
      signature?: string, operation = name): void {
    const args: string[] = desc.slice(1, desc.indexOf(')')).match(/\[*(?:L[^;]+;|[BSCIFJZD])/g) || [];
    const result = desc.slice(desc.indexOf(')') + 1);
    if (!(flags & 8)) args.unshift('L' + this.owner + ';');
    let locals = 0;
    const loads = args.map(type => {
      const tag = type[0];
      const load = tag === 'J' ? 0x16 : tag === 'L' || tag === '[' ? 0x19 : 0x15;
      const instruction = pack(load, locals);
      locals += tag === 'J' ? 2 : 1;
      return instruction;
    });
    const ret = result === 'V' ? 0xb1 : result === 'J' ? 0xad :
      result[0] === 'L' || result[0] === '[' ? 0xb0 : 0xac;
    const call = this.op(0xb8, target, operation, '(' + args.join('') + ')' + result);
    this.method(flags, name, desc, Math.max(2, locals), locals, pack(...loads, call, ret), errors, signature);
  }

  emit(): Buffer {
    const d = this.data;
    return pack(d.slice(0, 8), word(this.count + this.constants.length), d.slice(10, this.cpEnd),
      ...this.constants, d.slice(this.cpEnd, this.fields), word(d.readUInt16BE(this.fields) + this.newFields.length),
      d.slice(this.fields + 2, this.methods), ...this.newFields, word(this.bodies.length + this.extras.length),
      ...this.bodies, ...this.extras, d.slice(this.tail));
  }
}

function channelApi(p: Overlay): void {
  const helper = 'java/nio/channels/DoppioChannelOps';
  switch (p.owner) {
    case 'sun/nio/ch/DefaultAsynchronousChannelProvider': {
      const implementation = 'sun/nio/ch/DoppioAsyncProvider';
      p.change('create()Ljava/nio/channels/spi/AsynchronousChannelProvider;', () => pack(
        0xbb, word(p.cls(implementation)), 0x59, p.op(0xb7, implementation, '<init>', '()V'), 0xb0), 2, true);
      return;
    }
    case 'sun/nio/ch/SelectorProviderImpl': {
      const pipe = 'sun/nio/ch/DoppioPipe';
      p.change('openPipe()Ljava/nio/channels/Pipe;', () => pack(
        0xbb, word(p.cls(pipe)), 0x59, 0x2a, p.op(0xb7, pipe, '<init>', '(L' + provider + ';)V'), 0xb0), 3, true);
      const datagram = 'sun/nio/ch/DoppioDatagramChannel';
      for (const parameter of ['', family]) {
        const signature = 'openDatagramChannel(' + parameter + ')Ljava/nio/channels/DatagramChannel;';
        const protocol = parameter ? pack(0x2b) : pack();
        p.change(signature, () => pack(0xbb, word(p.cls(datagram)), 0x59, 0x2a, protocol,
          p.op(0xb7, datagram, '<init>', '(L' + provider + ';' + parameter + ')V'), 0xb0), 4, true);
      }
      for (const kind of ['SocketChannel', 'ServerSocketChannel']) {
        const implementation = 'sun/nio/ch/Doppio' + kind;
        const result = 'Ljava/nio/channels/' + kind + ';';
        for (const parameter of ['', family]) {
          const descriptor = '(' + parameter + ')' + result;
          const protocol = parameter ? pack(0x2b) : p.op(0xb2, 'java/net/StandardProtocolFamily', 'INET6',
            'Ljava/net/StandardProtocolFamily;');
          const code = pack(0xbb, word(p.cls(implementation)), 0x59, 0x2a, protocol,
            p.op(0xb7, implementation, '<init>', '(L' + provider + ';' + family + ')V'), 0xb0);
          if (parameter) p.method(1, 'open' + kind, descriptor, 4, 2, code, io);
          else p.change('open' + kind + descriptor, () => code, 4, true);
        }
      }
      return;
    }
    case 'sun/nio/ch/PollSelectorProvider':
    case 'sun/nio/ch/EPollSelectorProvider': {
      const selector = 'sun/nio/ch/DoppioSelector';
      p.change('openSelector()Ljava/nio/channels/spi/AbstractSelector;', () => pack(
        0xbb, word(p.cls(selector)), 0x59, 0x2a, p.op(0xb7, selector, '<init>', '(L' + provider + ';)V'), 0xb0), 3, true);
      return;
    }
    case 'java/nio/channels/Channels':
      p.delegate(9, 'newReader', '(Ljava/nio/channels/ReadableByteChannel;' + charset + ')Ljava/io/Reader;', helper);
      p.delegate(9, 'newWriter', '(Ljava/nio/channels/WritableByteChannel;' + charset + ')Ljava/io/Writer;', helper);
      return;
    case 'java/nio/channels/SelectionKey':
      for (const op of ['interestOpsOr', 'interestOpsAnd']) p.delegate(1, op, '(I)I', helper);
      return;
    case 'java/nio/channels/Selector':
      for (const [op, suffix] of [['select', ''], ['select', 'J'], ['selectNow', '']]) {
        const desc = '(' + consumer + suffix + ')I';
        const signature = desc.replace(consumer, 'Ljava/util/function/Consumer<Ljava/nio/channels/SelectionKey;>;');
        if (op === 'select' && !suffix) {
          p.method(1, op, desc, 4, 2, pack(0x2a, 0x2b, 0x09,
            p.op(0xb6, p.owner, op, '(' + consumer + 'J)I'), 0xac), io, signature);
        } else p.delegate(1, op, desc, helper, io, signature);
      }
      return;
    case 'java/nio/channels/SocketChannel':
    case 'java/nio/channels/ServerSocketChannel': {
      const desc = '(' + family + ')L' + p.owner + ';';
      const operation = 'open' + p.owner.split('/').pop();
      p.method(9, 'open', desc, 2, 1, pack(p.op(0xb8, provider, 'provider', '()L' + provider + ';'),
        0x2a, p.op(0xb8, 'java/util/Objects', 'requireNonNull', '(' + objectType + ')' + objectType),
        0xc0, word(p.cls('java/net/ProtocolFamily')), p.op(0xb6, provider, operation, desc), 0xb0), io);
      return;
    }
    case provider:
      // A custom selector provider opts into each protocol family explicitly.
      for (const channel of ['SocketChannel', 'ServerSocketChannel']) {
        p.method(1, 'open' + channel, '(' + family + ')Ljava/nio/channels/' + channel + ';', 3, 2,
          pack(0x2b, p.op(0xb8, 'java/util/Objects', 'requireNonNull', '(' + objectType + ')' + objectType),
            0x57, unsupported(p, 'Protocol family not supported')), io);
      }
      return;
    case 'java/nio/channels/FileChannel':
    case 'sun/nio/ch/FileChannelImpl': {
      const desc = '(Ljava/nio/channels/FileChannel$MapMode;JJLjava/lang/foreign/Arena;)Ljava/lang/foreign/MemorySegment;';
      if (p.owner === 'java/nio/channels/FileChannel') p.method(1, 'map', desc, 2, 7, unsupported(p), io);
      else p.method(1, 'map', desc, 7, 7, pack(0x2a, 0x2b, 0x20, 0x16, 4, 0x19, 6,
        p.op(0xb8, 'java/lang/foreign/DoppioMapped', 'map', '(Ljava/nio/channels/FileChannel;' + desc.slice(1)), 0xb0), io);
      return;
    }
  }
}

function unsupported(p: Overlay, message?: string): Buffer {
  const type = 'java/lang/UnsupportedOperationException';
  return pack(0xbb, word(p.cls(type)), 0x59, message ? p.text(message) : Buffer.alloc(0),
    p.op(0xb7, type, '<init>', message ? '(Ljava/lang/String;)V' : '()V'), 0xbf);
}

function fileApi(p: Overlay): void {
  if (p.owner === 'java/nio/file/FileSystems') {
    // All four entry points share the provider search and ZIP diagnostics.
    const existing = '(' + path + loader + ')' + files;
    p.change('newFileSystem' + existing, () => pack(0x2a, 0x2b, p.op(0xb8,
      'java/nio/file/DoppioFileSystems', 'newFileSystem', existing), 0xb0), 2, true);
    for (const suffix of ['', map, map + loader]) {
      const desc = '(' + path + suffix + ')' + files;
      p.delegate(9, 'newFileSystem', desc, 'java/nio/file/DoppioFileSystems', io,
        suffix ? desc.replace(map, 'Ljava/util/Map<Ljava/lang/String;*>;') : undefined);
    }
  } else {
    const links = '[Ljava/nio/file/LinkOption;', basic = 'Ljava/nio/file/attribute/BasicFileAttributes;';
    const helper = 'java/nio/file/spi/DoppioProvider';
    p.delegate(0x81, 'exists', '(' + path + links + ')Z', helper);
    p.delegate(0x81, 'readAttributesIfExists', '(' + path + 'Ljava/lang/Class;' + links + ')' + basic, helper,
      io, '<A::' + basic + '>(' + path + 'Ljava/lang/Class<TA;>;' + links + ')TA;');
  }
}

function networkApi(p: Overlay): void {
  const helper = 'java/net/DoppioNetwork', url = 'Ljava/net/URL;', auth = 'Ljava/net/Authenticator;';
  const inet = 'Ljava/net/InetAddress;', nic = 'Ljava/net/NetworkInterface;';
  switch (p.owner) {
    case 'java/net/Authenticator': {
      const result = 'Ljava/net/PasswordAuthentication;';
      const fields = ['Host', 'Site', 'Port', 'Protocol', 'Prompt', 'Scheme', 'URL', 'AuthType'];
      const types = [stringType, inet, 'I', stringType, stringType, stringType, url, 'Ljava/net/Authenticator$RequestorType;'];
      const input = types.join('') + ')' + result;
      p.method(9, 'getDefault', '()' + auth, 1, 0, pack(p.op(0xb2, p.owner, 'theAuthenticator', auth), 0xb0));
      p.delegate(9, 'requestPasswordAuthentication', '(' + auth + input, helper);
      const assign = fields.map((name, i) => pack(0x2a, types[i] === 'I' ? 0x15 : 0x19, i + 1,
        p.op(0xb5, p.owner, 'requesting' + name, types[i])));
      // Use the instance lock so it is held across the virtual callback, including exceptional returns.
      p.method(0x21, 'requestPasswordAuthenticationInstance', '(' + input, 2, 9,
        pack(0x2a, p.op(0xb7, p.owner, 'reset', '()V'), ...assign, 0x2a,
          p.op(0xb6, p.owner, 'getPasswordAuthentication', '()' + result), 0xb0));
      break;
    }
    case 'java/net/NetworkInterface': {
      // Doppio's host creates a leaf interface via this SDK constructor.
      p.append('<init>(' + stringType + 'I[' + inet + ')V', 2, pack(0x2a, 0x03, 0xbd, word(p.cls(p.owner)),
        p.op(0xb5, p.owner, 'childs', '[' + nic)));
      const stream = '()Ljava/util/stream/Stream';
      for (const name of ['networkInterfaces', 'subInterfaces', 'inetAddresses']) {
        const all = name === 'networkInterfaces';
        p.delegate(all ? 9 : 1, name, stream + ';', helper, all ? ['java/net/SocketException'] : [],
          stream + '<' + (name === 'inetAddresses' ? inet : nic) + '>;');
      }
      break;
    }
    case 'java/net/ProxySelector':
      p.delegate(9, 'of', '(Ljava/net/InetSocketAddress;)Ljava/net/ProxySelector;', helper);
      break;
    case 'java/net/URL':
      p.delegate(9, 'of', '(Ljava/net/URI;Ljava/net/URLStreamHandler;)' + url, helper, ['java/net/MalformedURLException']);
      break;
    case 'java/net/URLConnection': {
      const fallback = p.op(0xb2, p.owner, 'defaultUseCaches', 'Z');
      p.delegate(9, 'setDefaultUseCaches', '(' + stringType + 'Z)V', helper);
      p.method(9, 'getDefaultUseCaches', '(' + stringType + ')Z', 2, 1,
        pack(0x2a, fallback, p.op(0xb8, helper, 'cache', '(' + stringType + 'Z)Z'), 0xac));
      p.append('<init>(' + url + ')V', 3, pack(0x2a, 0x2b, fallback,
        p.op(0xb8, helper, 'initialCache', '(' + url + 'Z)Z'), p.op(0xb5, p.owner, 'useCaches', 'Z')));
      break;
    }
    case 'java/net/HttpURLConnection':
      p.delegate(1, 'setAuthenticator', '(' + auth + ')V', helper);
      break;
    case 'java/net/URLEncoder':
    case 'java/net/URLDecoder':
      p.delegate(9, p.owner.endsWith('Encoder') ? 'encode' : 'decode', '(' + stringType + charset + ')' + stringType, helper);
      break;
    case 'java/net/Inet4Address':
    case 'java/net/Inet6Address':
    case 'java/net/InetAddress': {
      const is4 = p.owner.endsWith('4Address'), literals = 'java/net/DoppioLiterals';
      const desc = '(' + stringType + ')' + (is4 ? 'Ljava/net/Inet4Address;' : inet);
      p.delegate(9, 'ofLiteral', desc, literals, [], undefined, is4 ? 'ipv4' : p.owner.endsWith('6Address') ? 'ipv6' : 'ofLiteral');
      if (is4) p.delegate(9, 'ofPosixLiteral', desc, literals);
      break;
    }
  }
}

// Append an enum constant without changing any existing ordinal, including the
// backing array used by values(), valueOf(), and Enum.getEnumConstants().
function enumValue(p: Overlay, names: string[]): void {
  const type = 'L' + p.owner + ';', name = names[names.length - 1];
  p.field(0x4019, name, type);
  const elements = names.map((value, i) => pack(0x59, 3 + i, p.op(0xb2, p.owner, value, type), 0x53));
  p.append('<clinit>()V', 4, pack(0xbb, word(p.cls(p.owner)), 0x59, p.text(name), 2 + names.length,
    p.op(0xb7, p.owner, '<init>', '(' + stringType + 'I)V'), p.op(0xb3, p.owner, name, type),
    0x10, names.length, 0xbd, word(p.cls(p.owner)), ...elements, p.op(0xb3, p.owner, '$VALUES', '[' + type)));
}

function socketApi(p: Overlay): void {
  const option = 'Ljava/net/SocketOption;', set = 'Ljava/util/Set;';
  const options = '()Ljava/util/Set<Ljava/net/SocketOption<*>;>;';
  const helper = 'java/net/DoppioSockets', type = 'L' + p.owner + ';';
  const throwable = 'Ljava/lang/Throwable;';
  switch (p.owner) {
    case 'java/net/StandardProtocolFamily':
      enumValue(p, ['INET', 'INET6', 'UNIX']);
      break;
    case 'java/net/StandardSocketOptions': {
      const inner = p.owner + '$StdSocketOption';
      p.field(0x19, 'SO_REUSEPORT', option, undefined, 'Ljava/net/SocketOption<Ljava/lang/Boolean;>;');
      p.append('<clinit>()V', 4, pack(0xbb, word(p.cls(inner)), 0x59, p.text('SO_REUSEPORT'),
        0x13, word(p.cls('java/lang/Boolean')), p.op(0xb7, inner, '<init>', '(' + stringType + 'Ljava/lang/Class;)V'),
        p.op(0xb3, p.owner, 'SO_REUSEPORT', option)));
      break;
    }
    case 'java/net/SocketOptions':
      p.field(0x19, 'SO_REUSEPORT', 'I', 14);
      break;
    case 'java/net/SocketException': {
      const both = '(' + stringType + throwable + ')V', cause = '(' + throwable + ')V';
      p.method(1, '<init>', both, 3, 3, pack(0x2a, 0x2b, 0x2c, p.op(0xb7, io[0], '<init>', both), 0xb1));
      p.method(1, '<init>', cause, 2, 2, pack(0x2a, 0x2b, p.op(0xb7, io[0], '<init>', cause), 0xb1));
      break;
    }
    case 'java/net/PlainDatagramSocketImpl': {
      const datagrams = 'java/net/DoppioDatagrams', impl = 'Ljava/net/DatagramSocketImpl;';
      const getter = '(' + option + ')' + objectType, setter = '(' + option + objectType + ')V';
      p.change('getOption' + getter, () => pack(0x2a, 0x2b,
        p.op(0xb8, datagrams, 'get', '(' + impl + getter.slice(1)), 0xb0), 2, true);
      p.change('setOption' + setter, () => pack(0x2a, 0x2b, 0x2c,
        p.op(0xb8, datagrams, 'set', '(' + impl + setter.slice(1)), 0xb1), 3, true);
      p.method(4, 'supportedOptions', '()' + set, 1, 1,
        pack(p.op(0xb8, datagrams, 'supported', '()' + set), 0xb0), [], options);
      break;
    }
    case 'java/net/SocketImpl':
    case 'java/net/DatagramSocketImpl': {
      // The modern provider base advertises no typed options. Do not route
      // these through the SDK's legacy integer API: inherited implementations
      // would otherwise silently accept unsupported options in a browser.
      for (const key of ['getOption(' + option + ')' + objectType, 'setOption(' + option + objectType + ')V']) {
        p.access(key, 4);
        p.change(key, () => pack(0x2b, p.op(0xb8, 'java/util/Objects', 'requireNonNull',
          '(' + objectType + ')' + objectType), 0x57, unsupported(p, 'unsupported option')), 3, true);
      }
      p.method(4, 'supportedOptions', '()' + set, 1, 1,
        pack(p.op(0xb8, 'java/util/Collections', 'emptySet', '()' + set), 0xb0), [], options);
      break;
    }
    case 'java/net/Socket':
    case 'java/net/ServerSocket':
    case 'java/net/DatagramSocket': {
      if (p.owner === 'java/net/ServerSocket') p.access('<init>(Ljava/net/SocketImpl;)V', 4);
      const generic = '<T:Ljava/lang/Object;>(Ljava/net/SocketOption<TT;>;';
      p.delegate(1, 'getOption', '(' + option + ')' + objectType, helper, io, generic + ')TT;');
      p.delegate(1, 'setOption', '(' + option + objectType + ')' + type, helper, io, generic + 'TT;)' + type);
      p.field(0x42, 'doppioOptions', set);
      p.method(1, 'supportedOptions', '()' + set, 3, 1, pack(0x2a, 0x59, 0x59,
        p.op(0xb4, p.owner, 'doppioOptions', set),
        p.op(0xb8, helper, 'options', '(' + objectType + set + ')' + set), 0x5a,
        p.op(0xb5, p.owner, 'doppioOptions', set), 0xb0), [], options);
      if (p.owner === 'java/net/DatagramSocket') {
        const datagrams = 'java/net/DoppioDatagrams';
        p.replaceCall('getLocalAddress()Ljava/net/InetAddress;', 25,
          p.op(0xb8, datagrams, 'normalizeWildcard', '(Ljava/net/InetAddress;)Z'));
        p.replaceCall('bind(Ljava/net/SocketAddress;)V', 140,
          p.op(0xb8, datagrams, 'bindFailed', '(Ljava/net/DatagramSocketImpl;)V'));
        p.replaceCall('connect(Ljava/net/SocketAddress;)V', 59,
          p.op(0xb8, datagrams, 'checkedPort', '(Ljava/net/InetSocketAddress;)I'));
        p.change('connect(Ljava/net/InetAddress;I)V', () => pack(0x2a, 0x2b, 0x1c,
          p.op(0xb8, datagrams, 'connect', '(Ljava/net/DatagramSocket;Ljava/net/InetAddress;I)V'), 0xb1), 3, true);
        for (const name of ['joinGroup', 'leaveGroup']) {
          p.delegate(1, name, '(Ljava/net/SocketAddress;Ljava/net/NetworkInterface;)V', helper, io);
        }
      }
      break;
    }
  }
}

function tlsParameters(p: Overlay): void {
  const helper = 'javax/net/ssl/DoppioTLS', array = '[' + stringType;
  const app = 'applicationProtocols', retransmit = 'enableRetransmissions', packet = 'maximumPacketSize';
  for (const name of ['ApplicationProtocols', 'SignatureSchemes', 'NamedGroups']) {
    const field = name[0].toLowerCase() + name.slice(1);
    p.field(2, field, array);
    p.method(1, 'get' + name, '()' + array, 1, 1, pack(0x2a, p.op(0xb4, p.owner, field, array),
      p.op(0xb8, helper, 'copy', '(' + array + ')' + array), 0xb0));
    p.method(1, 'set' + name, '(' + array + ')V', 3, 2, pack(0x2a, 0x2b, p.text(name),
      p.op(0xb8, helper, 'checked', '(' + array + stringType + ')' + array), p.op(0xb5, p.owner, field, array), 0xb1));
  }
  p.field(2, retransmit, 'Z');
  p.field(2, packet, 'I');
  p.method(1, 'getEnableRetransmissions', '()Z', 1, 1, pack(0x2a, p.op(0xb4, p.owner, retransmit, 'Z'), 0xac));
  p.method(1, 'setEnableRetransmissions', '(Z)V', 2, 2, pack(0x2a, 0x1b, p.op(0xb5, p.owner, retransmit, 'Z'), 0xb1));
  p.method(1, 'getMaximumPacketSize', '()I', 1, 1, pack(0x2a, p.op(0xb4, p.owner, packet, 'I'), 0xac));
  p.method(1, 'setMaximumPacketSize', '(I)V', 2, 2, pack(0x2a, 0x1b, p.op(0xb8, helper, 'packetSize', '(I)I'),
    p.op(0xb5, p.owner, packet, 'I'), 0xb1));
  for (const args of ['', array, array + array]) {
    // Initialize before the SDK invokes any overridable methods in this constructor.
    p.change('<init>(' + args + ')V', body => {
      if (body[0] !== 0x2a || body[1] !== 0xb7) throw new Error('Unexpected SSLParameters constructor');
      return pack(body.slice(0, 4), 0x2a, 0x04, p.op(0xb5, p.owner, retransmit, 'Z'),
        0x2a, 0x03, 0xbd, word(p.cls('java/lang/String')), p.op(0xb5, p.owner, app, array), body.slice(4));
    }, 2);
  }
}

function tlsApi(p: Overlay): void {
  const result = 'javax/net/ssl/SSLEngineResult', session = 'Ljavax/net/ssl/SSLSession;';
  switch (p.owner) {
    case 'javax/net/ssl/SSLContext':
      // Install only the opt-in TLSv1.3 provider. Keep the SDK's provider
      // lookup and leave the default SSLContext and all other protocols alone.
      p.change('getInstance(Ljava/lang/String;)Ljavax/net/ssl/SSLContext;', before =>
        pack(0x2a, p.op(0xb8, 'javax/net/ssl/DoppioTLS13', 'install', '(Ljava/lang/String;)V'), before), 3);
      break;
    case 'javax/net/ssl/SSLParameters':
      tlsParameters(p);
      break;
    case 'javax/net/ssl/SSLEngineResult$HandshakeStatus':
      enumValue(p, ['NOT_HANDSHAKING', 'FINISHED', 'NEED_TASK', 'NEED_WRAP', 'NEED_UNWRAP', 'NEED_UNWRAP_AGAIN']);
      break;
    case 'javax/net/ssl/SSLEngineResult': {
      const args = '(L' + result + '$Status;L' + result + '$HandshakeStatus;II';
      // Store n + 1 so the existing validated four-argument constructor's
      // default zero means -1. Java long addition/subtraction wraps exactly.
      const field = 'doppioSequencePlusOne';
      p.field(0x12, field, 'J');
      p.method(1, '<init>', args + 'J)V', 5, 7, pack(0x2a, 0x2b, 0x2c, 0x1d, 0x15, 4,
        p.op(0xb7, p.owner, '<init>', args + ')V'), 0x2a, 0x16, 5, 0x0a, 0x61,
        p.op(0xb5, p.owner, field, 'J'), 0xb1));
      p.method(0x11, 'sequenceNumber', '()J', 4, 1, pack(0x2a, p.op(0xb4, p.owner, field, 'J'), 0x0a, 0x65, 0xad));
      p.change('toString()' + stringType, body => pack(body.slice(0, -1), 0x2a,
        p.op(0xb6, p.owner, 'sequenceNumber', '()J'),
        p.op(0xb8, 'javax/net/ssl/DoppioTLS', 'describe', '(' + stringType + 'J)' + stringType), 0xb0), 3);
      break;
    }
    case 'java/net/SecureCacheResponse':
    case 'javax/net/ssl/HttpsURLConnection':
      p.method(1, 'getSSLSession', '()Ljava/util/Optional;', 1, 1,
        pack(p.op(0xb8, 'java/util/Optional', 'empty', '()Ljava/util/Optional;'), 0xb0), [],
        '()Ljava/util/Optional<' + session + '>;');
      break;
    case 'javax/net/ssl/SSLHandshakeException':
    case 'javax/net/ssl/SSLKeyException':
    case 'javax/net/ssl/SSLPeerUnverifiedException':
    case 'javax/net/ssl/SSLProtocolException': {
      const desc = '(' + stringType + 'Ljava/lang/Throwable;)V';
      p.method(1, '<init>', desc, 3, 3, pack(0x2a, 0x2b, 0x2c, p.op(0xb7, 'javax/net/ssl/SSLException', '<init>', desc), 0xb1));
      break;
    }
    // As in the JDK, these optional operations require an overriding provider.
    case 'javax/net/ssl/SSLSession':
      p.defaultMethod('getPeerCertificateChain()[Ljavax/security/cert/X509Certificate;', 3, 1,
        unsupported(p, 'This method is deprecated and marked for removal. Use the getPeerCertificates() method instead.'));
      break;
    case 'javax/net/ssl/ExtendedSSLSession': {
      const error = ['javax/net/ssl/SSLKeyException'];
      const unavailable = unsupported(p, 'Underlying provider does not implement the method');
      p.method(1, 'getStatusResponses', '()Ljava/util/List;', 2, 1, unsupported(p), [], '()Ljava/util/List<[B>;');
      p.method(1, 'exportKeyingMaterialData', '(' + stringType + '[BI)[B', 3, 4, unavailable, error);
      p.method(1, 'exportKeyingMaterialKey', '(' + stringType + stringType + '[BI)Ljavax/crypto/SecretKey;',
        3, 5, unavailable, error);
      break;
    }
    case 'javax/net/ssl/SSLEngine':
    case 'javax/net/ssl/SSLSocket': {
      const bi = 'Ljava/util/function/BiFunction', selector = 'HandshakeApplicationProtocolSelector';
      const signature = bi + '<L' + p.owner + ';Ljava/util/List<' + stringType + '>;' + stringType + '>;';
      for (const method of ['getApplicationProtocol', 'getHandshakeApplicationProtocol']) {
        p.method(1, method, '()' + stringType, 2, 1, unsupported(p));
      }
      p.method(1, 'get' + selector, '()' + bi + ';', 2, 1, unsupported(p), [], '()' + signature);
      p.method(1, 'set' + selector, '(' + bi + ';)V', 2, 2, unsupported(p), [], '(' + signature + ')V');
      break;
    }
  }
}

export function applyNetworkOverlays(type: string, data: Buffer): Buffer {
  const owner = type.slice(1, -1);
  const p = new Overlay(data, owner);
  switch (owner) {
    case 'java/nio/charset/Charset':
      p.delegate(9, 'forName', '(' + stringType + charset + ')' + charset, 'java/nio/charset/DoppioCharsets');
      break;
    case 'java/nio/charset/StandardCharsets': {
      const init: Buffer[] = [];
      for (const name of ['UTF_32', 'UTF_32BE', 'UTF_32LE']) {
        p.field(0x19, name, charset);
        init.push(pack(p.text(name.replace('_', '-')), p.op(0xb8, 'java/nio/charset/Charset',
          'forName', '(' + stringType + ')' + charset), p.op(0xb3, owner, name, charset)));
      }
      p.append('<clinit>()V', 1, pack(...init));
      break;
    }
    case 'java/nio/channels/Channels':
    case 'java/nio/channels/SelectionKey':
    case 'java/nio/channels/Selector':
    case 'java/nio/channels/SocketChannel':
    case 'java/nio/channels/ServerSocketChannel':
    case 'java/nio/channels/FileChannel':
    case 'sun/nio/ch/FileChannelImpl':
    case 'sun/nio/ch/DefaultAsynchronousChannelProvider':
    case 'sun/nio/ch/SelectorProviderImpl':
    case 'sun/nio/ch/PollSelectorProvider':
    case 'sun/nio/ch/EPollSelectorProvider':
    case provider:
      channelApi(p);
      break;
    case 'java/nio/file/FileSystems':
    case 'java/nio/file/spi/FileSystemProvider':
      fileApi(p);
      break;
    case 'java/net/Authenticator':
    case 'java/net/HttpURLConnection':
    case 'java/net/Inet4Address':
    case 'java/net/Inet6Address':
    case 'java/net/InetAddress':
    case 'java/net/NetworkInterface':
    case 'java/net/ProxySelector':
    case 'java/net/URL':
    case 'java/net/URLConnection':
    case 'java/net/URLDecoder':
    case 'java/net/URLEncoder':
      networkApi(p);
      break;
    case 'java/net/DatagramSocket':
    case 'java/net/DatagramSocketImpl':
    case 'java/net/PlainDatagramSocketImpl':
    case 'java/net/ServerSocket':
    case 'java/net/Socket':
    case 'java/net/SocketException':
    case 'java/net/SocketImpl':
    case 'java/net/SocketOptions':
    case 'java/net/StandardProtocolFamily':
    case 'java/net/StandardSocketOptions':
      socketApi(p);
      break;
    case 'java/net/SecureCacheResponse':
    case 'javax/net/ssl/ExtendedSSLSession':
    case 'javax/net/ssl/HttpsURLConnection':
    case 'javax/net/ssl/SSLContext':
    case 'javax/net/ssl/SSLEngine':
    case 'javax/net/ssl/SSLEngineResult':
    case 'javax/net/ssl/SSLEngineResult$HandshakeStatus':
    case 'javax/net/ssl/SSLHandshakeException':
    case 'javax/net/ssl/SSLKeyException':
    case 'javax/net/ssl/SSLParameters':
    case 'javax/net/ssl/SSLPeerUnverifiedException':
    case 'javax/net/ssl/SSLProtocolException':
    case 'javax/net/ssl/SSLSession':
    case 'javax/net/ssl/SSLSocket':
      tlsApi(p);
      break;
    default:
      return data;
  }
  return p.emit();
}
