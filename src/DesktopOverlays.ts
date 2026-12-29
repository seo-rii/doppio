/**
 * Desktop bootstrap additions run after the shared overlays. Retain existing
 * constant pool indices, untouched member bytes, and the SDK's class attributes.
 */
interface Member {
  start: number;
  end: number;
  name: string;
  descriptor: string;
}
type PoolReader = (data: Buffer, names: {[index: number]: string}, refs?: number[], offsets?: number[]) => {count: number; offset: number};
type Skip = (data: Buffer, offset: number) => number;
type Code = (number | Buffer)[];

function u2(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16BE(n, 0);
  return b;
}
function u4(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n, 0);
  return b;
}
function bytes(code: Code): Buffer {
  return Buffer.concat(code.map(part => typeof part === 'number' ? Buffer.from([part]) : part));
}

class Desktop {
  private offsets: number[] = [];
  private names: {[index: number]: string} = {};
  private constants: Buffer[] = [];
  private next: number;
  private poolEnd: number;
  private owner: number;
  private interfaces: number[] = [];
  private fields: Member[];
  private methods: Member[];
  private newFields: Buffer[] = [];
  private newMethods: Buffer[] = [];
  private changes = new Map<Member, Buffer>();
  private end: number;

  constructor(public name: string, private data: Buffer, poolReader: PoolReader, skip: Skip) {
    const pool = poolReader(data, this.names, undefined, this.offsets);
    this.next = pool.count;
    this.poolEnd = pool.offset;
    this.owner = data.readUInt16BE(pool.offset + 2);
    let pos = pool.offset + 8 + 2 * data.readUInt16BE(pool.offset + 6);
    const members = (): Member[] => {
      const list: Member[] = [], count = data.readUInt16BE(pos);
      pos += 2;
      for (let i = 0; i < count; i++) {
        const end = skip(data, pos);
        list.push({start: pos, end, name: this.names[data.readUInt16BE(pos + 2)],
          descriptor: this.names[data.readUInt16BE(pos + 4)]});
        pos = end;
      }
      return list;
    };
    this.fields = members();
    this.methods = members();
    this.end = pos;
  }

  private cp(item: Buffer): Buffer {
    this.constants.push(item);
    return u2(this.next++);
  }
  private utf(s: string): Buffer {
    const value = Buffer.from(s, 'utf8');
    return this.cp(bytes([1, u2(value.length), value]));
  }
  cls(name: string): Buffer {
    return name === this.name ? u2(this.owner) : this.cp(bytes([7, this.utf(name)]));
  }
  integer(n: number): Buffer { return this.cp(bytes([3, u4(n)])); }
  remove(name: string, desc: string): void {
    this.methods.splice(this.methods.indexOf(this.find(name, desc)), 1);
  }
  string(s: string): Buffer { return this.cp(bytes([8, this.utf(s)])); }
  ref(name: string, descriptor: string, owner = this.name, tag = 10): Buffer {
    const target = this.cls(owner), pair = this.cp(bytes([12, this.utf(name), this.utf(descriptor)]));
    return this.cp(bytes([tag, target, pair]));
  }
  private methodIndex(owner: string, name: string, descriptor: string): number {
    const data = this.data;
    for (let i = 1; i < this.offsets.length; i++) {
      const offset = this.offsets[i];
      if (offset === undefined || data[offset] !== 10) continue;
      const host = this.offsets[data.readUInt16BE(offset + 1)], nt = this.offsets[data.readUInt16BE(offset + 3)];
      if (this.names[data.readUInt16BE(host + 1)] === owner &&
          this.names[data.readUInt16BE(nt + 1)] === name && this.names[data.readUInt16BE(nt + 3)] === descriptor) return i;
    }
    throw new Error('Missing SDK method reference ' + owner + '.' + name);
  }
  /** Retarget only the specified symbolic method reference, without rewriting
   * instruction offsets or sharing an edited buffer with another runtime. */
  redirect(owner: string, name: string, descriptor: string, to: string, target = owner): void {
    const offset = this.offsets[this.methodIndex(owner, name, descriptor)];
    const pair = this.cp(bytes([12, this.utf(to), this.utf(descriptor)]));
    this.data = Buffer.from(this.data);
    if (target !== owner) this.cls(target).copy(this.data, offset + 1);
    pair.copy(this.data, offset + 3);
  }
  spinnerEditorFont(helper: string): void {
    // Both editor replacement and font changes use this same call pair.
    // Keep the SDK's UIResource check, listener ordering and stack frames.
    const getter = this.methodIndex('javax/swing/JSpinner', 'getFont', '()Ljava/awt/Font;');
    const setter = this.methodIndex('javax/swing/JTextField', 'setFont', '(Ljava/awt/Font;)V');
    const pattern = bytes([0xb6, u2(getter), 0xb6, u2(setter)]);
    const replacement = bytes([0xb8, this.ref('spinnerFont', '(Ljavax/swing/JSpinner;)Ljava/awt/Font;', helper)]);
    const m = this.find('propertyChange', '(Ljava/beans/PropertyChangeEvent;)V');
    let attr = m.start + 8;
    while (attr < m.end && this.names[this.data.readUInt16BE(attr)] !== 'Code')
      attr += 6 + this.data.readUInt32BE(attr + 2);
    if (attr >= m.end) throw new Error('Missing spinner handler code');
    const start = attr + 14, end = start + this.data.readUInt32BE(attr + 10);
    this.data = Buffer.from(this.data);
    let changes = 0;
    for (let pc = start; pc + pattern.length <= end; pc++) {
      if (!this.data.slice(pc, pc + pattern.length).equals(pattern)) continue;
      replacement.copy(this.data, pc);
      changes++;
    }
    if (changes !== 2) throw new Error('Unexpected spinner editor font dispatch');
  }
  fieldRef(name: string, descriptor: string, owner = this.name): Buffer {
    return this.ref(name, descriptor, owner, 9);
  }
  implement(name: string): void {
    this.interfaces.push(this.cls(name).readUInt16BE(0));
  }
  private find(name: string, desc?: string): Member {
    const item = (desc ? this.methods : this.fields).find(m => m.name === name && (!desc || m.descriptor === desc));
    if (!item) throw new Error('Missing SDK member ' + this.name + '.' + name + (desc || ''));
    return item;
  }
  alias(name: string, desc: string, alias: string, flags: number): void {
    const m = this.find(name, desc);
    this.changes.set(m, bytes([u2(flags), this.utf(alias), this.data.slice(m.start + 4, m.end)]));
  }
  flags(name: string, flags: number, desc?: string): void {
    const m = this.find(name, desc);
    this.changes.set(m, bytes([u2(flags), this.data.slice(m.start + 2, m.end)]));
  }
  field(name: string, desc: string, flags: number, value?: string): void {
    const attributes = value === undefined ? u2(0) : bytes([u2(1), this.utf('ConstantValue'), u4(2), this.string(value)]);
    this.newFields.push(bytes([u2(flags), this.utf(name), this.utf(desc), attributes]));
  }
  private args(desc: string, flags: number): {loads: Code; locals: number} {
    const loads: Code = [];
    let locals = 0;
    if (!(flags & 8)) { loads.push(0x2a); locals++; }
    for (const arg of desc.slice(1, desc.indexOf(')')).match(/\[*(?:L[^;]+;|[ZBCSIJFD])/g) || []) {
      loads.push(arg[0] === '[' || arg[0] === 'L' ? 0x19 :
        arg === 'F' ? 0x17 : arg === 'D' ? 0x18 : arg === 'J' ? 0x16 : 0x15, locals);
      locals += arg === 'D' || arg === 'J' ? 2 : 1;
    }
    return {loads, locals};
  }
  method(name: string, desc: string, flags: number, code: Code, signature?: string, errors: string[] = [],
      replace = false, frames: number[] = [], handler?: {start: number; end: number; pc: number}): void {
    const attrs: Buffer[] = [];
    if (code) {
      const body = bytes(code), locals = this.args(desc, flags).locals;
      // Branch targets have unchanged locals. A runtime exception handler
      // has the same locals and the exception as its only stack element.
      const delta = frames.map((pc, i) => i === 0 ? pc : pc - frames[i - 1] - 1);
      let handlers = Buffer.alloc(0);
      const entries: Code = [...delta];
      if (handler) {
        const type = this.cls('java/lang/RuntimeException');
        handlers = bytes([u2(handler.start), u2(handler.end), u2(handler.pc), type]);
        const previous = frames.length ? frames[frames.length - 1] : -1;
        entries.push(64 + handler.pc - previous - 1, 7, type);
      }
      const count = frames.length + (handler ? 1 : 0), stackMap = bytes(entries);
      const map = count ? bytes([this.utf('StackMapTable'), u4(stackMap.length + 2), u2(count), stackMap]) : Buffer.alloc(0);
      attrs.push(bytes([this.utf('Code'), u4(body.length + 12 + map.length + handlers.length),
        u2(locals + 8), u2(locals), u4(body.length), body, u2(handler ? 1 : 0), handlers, u2(count ? 1 : 0), map]));
    }
    if (signature) attrs.push(bytes([this.utf('Signature'), u4(2), this.utf(signature)]));
    if (errors.length) attrs.push(bytes([this.utf('Exceptions'), u4(2 + 2 * errors.length), u2(errors.length),
      ...errors.map(e => this.cls(e))]));
    const item = bytes([u2(flags), this.utf(name), this.utf(desc), u2(attrs.length), ...attrs]);
    if (replace) this.changes.set(this.find(name, desc), item);
    else this.newMethods.push(item);
  }
  delegate(name: string, desc: string, flags: number, helper: string, options: {
      target?: string; receiver?: string; extra?: string; after?: Code; signature?: string; errors?: string[]; replace?: boolean
    } = {}): void {
    const end = desc.indexOf(')'), ret = desc.slice(end + 1);
    const owner = flags & 8 ? '' : 'L' + (options.receiver || this.name) + ';';
    const target = '(' + owner + desc.slice(1, end) + (options.extra || '') + ')' + ret;
    this.method(name, desc, flags, [...this.args(desc, flags).loads, ...(options.after || []),
      0xb8, this.ref(options.target || name, target, helper),
      ret === 'V' ? 0xb1 : ret === 'F' ? 0xae : 'L['.indexOf(ret[0]) >= 0 ? 0xb0 : 0xac],
      options.signature, options.errors, options.replace);
  }
  // Extend straight-line initialization at its terminal return. Existing jump
  // targets and stack map frame offsets remain valid.
  initialize(code: Code, constructor?: string): void {
    if (!constructor && !this.methods.some(m => m.name === '<clinit>')) {
      this.method('<clinit>', '()V', 8, [...code, 0xb1]);
      return;
    }
    const m = this.find(constructor ? '<init>' : '<clinit>', constructor || '()V');
    let attr = m.start + 8;
    while (attr < m.end && this.names[this.data.readUInt16BE(attr)] !== 'Code') attr += 6 + this.data.readUInt32BE(attr + 2);
    if (attr >= m.end) throw new Error('Missing initializer Code in ' + this.name);
    const body = bytes(code), length = this.data.readUInt32BE(attr + 10), last = attr + 14 + length - 1;
    if (this.data[last] !== 0xb1) throw new Error('Unexpected initializer exit in ' + this.name);
    this.changes.set(m, bytes([this.data.slice(m.start, attr + 2), u4(this.data.readUInt32BE(attr + 2) + body.length),
      u2(Math.max(8, this.data.readUInt16BE(attr + 6))), this.data.slice(attr + 8, attr + 10),
      u4(length + body.length), this.data.slice(attr + 14, last), body, this.data.slice(last, m.end)]));
  }
  finish(): Buffer {
    const data = this.data, cp = this.poolEnd, count = data.readUInt16BE(cp + 6);
    const emit = (item: Member) => this.changes.get(item) || data.slice(item.start, item.end);
    return Buffer.concat([data.slice(0, 8), u2(this.next), data.slice(10, cp), ...this.constants,
      data.slice(cp, cp + 6), u2(count + this.interfaces.length), data.slice(cp + 8, cp + 8 + 2 * count),
      ...this.interfaces.map(u2), u2(this.fields.length + this.newFields.length), ...this.fields.map(emit), ...this.newFields,
      u2(this.methods.length + this.newMethods.length), ...this.methods.map(emit), ...this.newMethods, data.slice(this.end)]);
  }
}

const swing = 'javax/swing/DoppioSwing';
const action = 'Ljavax/accessibility/AccessibleAction;', context = 'Ljavax/accessibility/AccessibleContext;';
const slider = 'Ljavax/swing/JSlider;';

function addAll(c: Desktop): void {
  const field = c.name === 'javax/swing/DefaultListModel' ? 'delegate' : 'objects';
  for (const index of ['', 'I']) {
    c.delegate('addAll', '(' + index + 'Ljava/util/Collection;)V', 1, swing, {
      receiver: 'javax/swing/AbstractListModel', extra: 'Ljava/util/Vector;',
      after: [0x2a, 0xb4, c.fieldRef(field, 'Ljava/util/Vector;')],
      signature: '(' + index + 'Ljava/util/Collection<+TE;>;)V'
    });
  }
}

function accessible(c: Desktop, isSlider: boolean): void {
  c.implement('javax/accessibility/AccessibleAction');
  c.method('getAccessibleActionCount', '()I', 1, [isSlider ? 5 : 4, 0xac]);
  const description = '(I)Ljava/lang/String;';
  c.method('getAccessibleActionDescription', description, 1, [0x1b, 0xb8,
    c.ref(isSlider ? 'describeAdjustment' : 'describeSelection', description, swing), 0xb0]);
  if (!isSlider) {
    c.method('getAccessibleAction', '()' + action, 1, [
      0x2a, 0x2a, 0xb7, c.ref('getCurrentAccessibleContext', '()' + context),
      0xb8, c.ref('listAction', '(' + action + context + ')' + action, swing), 0xb0
    ], undefined, [], true);
    c.method('doAccessibleAction', '(I)Z', 1, [
      0x2a, 0xb4, c.fieldRef('parent', 'Ljavax/swing/JList;'),
      0x2a, 0xb4, c.fieldRef('indexInParent', 'I'), 0x1b,
      0xb8, c.ref('select', '(Ljavax/swing/JList;II)Z', swing), 0xac]);
    return;
  }
  const event = 'Ljavax/swing/event/ChangeEvent;';
  c.implement('javax/swing/event/ChangeListener');
  c.field('oldModelValue', 'I', 2);
  const value = c.fieldRef('oldModelValue', 'I'), outer = c.fieldRef('this$0', slider);
  c.initialize([0x2a, 0x2b, 0x2a, 0xb8, c.ref('watch', '(' + slider + 'Ljavax/swing/event/ChangeListener;)I', swing),
    0xb5, value], '(' + slider + ')V');
  c.method('stateChanged', '(' + event + ')V', 1, [
    0x2a, 0x2a, 0x2b, 0x2a, 0xb4, outer, 0x2a, 0xb4, value,
    0xb8, c.ref('changed', '(' + context + event + slider + 'I)I', swing), 0xb5, value, 0xb1]);
  c.method('getAccessibleAction', '()' + action, 1, [0x2a, 0xb0]);
  c.method('doAccessibleAction', '(I)Z', 1, [0x2a, 0xb4, outer, 0x2a, 0xb4, value, 0x1b,
    0xb8, c.ref('adjust', '(' + slider + 'II)Z', swing), 0xac]);
}

const geometry = 'java/awt/geom/DoppioGeometry';
function curve(c: Desktop): void {
  c.delegate('getBounds2D', '()Ljava/awt/geom/Rectangle2D;', 1, geometry, {receiver: 'java/awt/Shape'});
}
function path(c: Desktop): void {
  c.delegate('getBounds2D', '()Ljava/awt/geom/Rectangle2D;', 0x31, geometry,
    {receiver: 'java/awt/Shape', replace: true});
  c.delegate('trimToSize', '()V', 0x11, geometry);
}
function inheritBounds(c: Desktop): void {
  c.remove('getBounds2D', '()Ljava/awt/geom/Rectangle2D;');
}

function resolutionHints(c: Desktop): void {
  const sdk = 'sun/awt/SunHints', key = 'KEY_RESOLUTION_VARIANT', keyType = 'Ljava/awt/RenderingHints$Key;';
  const object = 'Ljava/lang/Object;', sdkKey = 'Lsun/awt/SunHints$Key;', sdkValue = 'sun/awt/SunHints$Value';
  const readKey = c.fieldRef(key, sdkKey, sdk);
  c.field(key, keyType, 0x19);
  const init: Code = [0xb2, readKey, 0xb3, c.fieldRef(key, keyType)];
  const old = ['DEFAULT', 'OFF', 'ON'];
  ['DEFAULT', 'BASE', 'SIZE_FIT', 'DPI_FIT'].forEach((name, i) => {
    const prefix = 'VALUE_RESOLUTION_VARIANT_';
    c.field(prefix + name, object, 0x19);
    if (i < old.length) init.push(0xb2, c.fieldRef(prefix + old[i], object, sdk));
    else init.push(0xbb, c.cls(sdkValue), 0x59, 0xb2, readKey, 0x06, 0x13,
      c.string('Choose image resolutions based only on the DPI of the screen'),
      0xb7, c.ref('<init>', '(' + sdkKey + 'ILjava/lang/String;)V', sdkValue));
    init.push(0xb3, c.fieldRef(prefix + name, object));
  });
  c.initialize(init);
}

function shapingRanges(c: Desktop): void {
  const range = 'L' + c.name + ';', values = c.fieldRef('$VALUES', '[' + range);
  const init: Code = [];
  function add(name: string, ordinal: number, zero: number, start: number, end: number): void {
    c.field(name, range, 0x4019);
    init.push(0xbb, c.cls(c.name), 0x59, 0x13, c.string(name), 0x10, ordinal,
      0x13, c.integer(zero), 0x13, c.integer(start), 0x13, c.integer(end),
      0xb7, c.ref('<init>', '(Ljava/lang/String;IIII)V'), 0xb3, c.fieldRef(name, range));
  }
  add('SINHALA', 35, 0x0de6, 0x0d80, 0x0e00);
  add('MYANMAR_TAI_LAING', 36, 0xa9f0, 0xa9e0, 0xaa00);
  init.push(0xb2, values, 0x10, 37, 0xb8, c.ref('copyOf', '([Ljava/lang/Object;I)[Ljava/lang/Object;', 'java/util/Arrays'),
    0xc0, c.cls('[' + range), 0x59, 0x10, 35, 0xb2, c.fieldRef('SINHALA', range), 0x53,
    0x59, 0x10, 36, 0xb2, c.fieldRef('MYANMAR_TAI_LAING', range), 0x53, 0xb3, values);
  c.initialize(init);
}

const trigger = 'Ljava/awt/dnd/DragGestureEvent;', peer = 'Ljava/awt/dnd/peer/DragSourceContextPeer;';
const drag = trigger + 'Ljava/awt/Cursor;Ljava/awt/Image;Ljava/awt/Point;' +
  'Ljava/awt/datatransfer/Transferable;Ljava/awt/dnd/DragSourceListener;';
const dragArgs: Code = [0x2b, 0x2c, 0x2d, 0x19, 4, 0x19, 5, 0x19, 6];

const dragContext = 'java/awt/dnd/DragSourceContext', contextType = 'L' + dragContext + ';';
const dragFactory = '(' + drag + ')' + contextType;
const launchArgs = '(' + contextType + 'Ljava/awt/Image;Ljava/awt/Point;)V';
const invalidDrag = 'java/awt/dnd/InvalidDnDOperationException';

function dragSource(c: Desktop): void {
  c.method('createDragSourceContext', dragFactory, 4, [
    0xbb, c.cls(dragContext), 0x59, ...dragArgs, 0xb7, c.ref('<init>', '(' + drag + ')V', dragContext), 0xb0]);

  // The modern factory is virtual. Its returned context owns the drag peer,
  // including when a subclass supplies a specialized context.
  const active = c.ref('setDragDropInProgress', '(Z)V', 'sun/awt/dnd/SunDragSourceContextPeer');
  const flavor = 'Ljava/awt/datatransfer/FlavorMap;';
  const start: Code = [
    4, 0xb8, active,
    0x19, 7, 0xc6, u2(9), 0x2a, 0x19, 7, 0xb5, c.fieldRef('flavorMap', flavor),
    0x2a, ...dragArgs, 0xb6, c.ref('createDragSourceContext', dragFactory),
    0x2d, 0x19, 4, 0xb8, c.ref('doppioLaunch', launchArgs, dragContext)
  ];
  const end = bytes(start).length;
  c.method('startDrag', '(' + drag + flavor + ')V', 1,
    [...start, 0xb1, 3, 0xb8, active, 0xbf], undefined, [invalidDrag], true, [15],
    {start: 4, end, pc: end + 1});
}

function sourceContext(c: Desktop): void {
  c.method('<init>', '(' + drag + ')V', 1, [
    0x2a, 0xb8, c.ref('getDefaultToolkit', '()Ljava/awt/Toolkit;', 'java/awt/Toolkit'),
    0x2b, 0xb6, c.ref('createDragSourceContextPeer', '(' + trigger + ')' + peer, 'java/awt/Toolkit'),
    ...dragArgs, 0xb7, c.ref('<init>', '(' + peer + drag + ')V'), 0xb1]);
  c.method('doppioLaunch', launchArgs, 0x1008, [
    0x2a, 0xc7, u2(11), 0xbb, c.cls(invalidDrag), 0x59, 0xb7, c.ref('<init>', '()V', invalidDrag), 0xbf,
    0x2a, 0xb4, c.fieldRef('peer', peer), 0x2a, 0x59, 0xb6, c.ref('getCursor', '()Ljava/awt/Cursor;'),
    0x2b, 0x2c, 0xb9, c.ref('startDrag', '(' + contextType + 'Ljava/awt/Cursor;Ljava/awt/Image;Ljava/awt/Point;)V',
      'java/awt/dnd/peer/DragSourceContextPeer', 11), 5, 0, 0xb1
  ], undefined, [], false, [12]);
}

function popup(c: Desktop): void {
  const args = 'Ljava/awt/Component;Ljava/awt/Component;II', result = ')Ljavax/swing/Popup;';
  const select = '(' + args + result, forced = '(' + args + 'Z' + result;
  const errors = ['java/lang/IllegalArgumentException'];
  c.alias('getPopup', select, 'doppioSelectPopup', 0x1002);
  c.method('getPopup', select, 1, [0x2a, 0x2b, 0x2c, 0x1d, 0x15, 4, 3, 0xb6, c.ref('getPopup', forced), 0xb0],
    undefined, errors);
  c.method('getPopup', forced, 4, [
    0x15, 5, 0x99, u2(17), 0x2a, 0x2b, 0x2c, 0xb8, c.ref('contents', '(Ljava/awt/Component;)Ljava/awt/Component;', swing),
    0x1d, 0x15, 4, 5, 0xb7, c.ref('getPopup', '(' + args + 'I' + result), 0xb0,
    0x2a, 0x2b, 0x2c, 0x1d, 0x15, 4, 0xb7, c.ref('doppioSelectPopup', select), 0xb0
  ], undefined, errors, false, [19]);
}

const chooser = 'javax/swing/colorchooser/', panel = 'L' + chooser + 'ColorPanel;';
const spinner = 'L' + chooser + 'SlidingSpinner;', color = 'Ljava/awt/Color;';
function colorControls(c: Desktop): void {
  const alpha = c.ref('doppioAlpha', '()' + spinner);
  c.method('doppioAlpha', '()' + spinner, 0x1000, [
    0x2a, 0xb4, c.fieldRef('spinners', '[' + spinner), 0x2a, 0xb4, c.fieldRef('model', 'L' + chooser + 'ColorModel;'),
    0xb6, c.ref('getCount', '()I', chooser + 'ColorModel'), 4, 0x64, 0x32, 0xb0]);
  c.method('colorChanged', '()V', 0, [
    0x2a, 0x2a, 3, 0xb7, c.ref('getColor', '(I)I'), 0x2a, 0xb6, alpha,
    0xb8, c.ref('color', '(I' + spinner + ')' + color, chooser + 'DoppioColor'),
    0xb5, c.fieldRef('color', color), 0x2a, 0x2a, 0xb4, c.fieldRef('color', color),
    0xb8, c.ref('notifyChooser', '(' + panel + color + ')V', chooser + 'DoppioColor'), 0xb1
  ], undefined, [], true);
}
function transparency(c: Desktop): void {
  // Uninstalled panels expose their models without needing font metrics.
  // Attach their real controls at buildChooser in a headless environment.
  const helper = chooser + 'DoppioColor', model = 'L' + chooser + 'ColorModel;', init = '(' + model + ')V';
  c.field('doppioColor', 'L' + helper + ';', 0x1012);
  const state = c.fieldRef('doppioColor', 'L' + helper + ';'), settings: Code = [0x2a, 0xb4, state];
  const prepare = c.ref('doppioPrepare', '()V');
  const assign: Code = [];
  for (const [name, type] of [['panel', panel], ['slider', 'L' + chooser + 'DiagramComponent;'],
      ['diagram', 'L' + chooser + 'DiagramComponent;'], ['text', 'Ljavax/swing/JFormattedTextField;'],
      ['label', 'Ljavax/swing/JLabel;']]) {
    c.flags(name, 2);
    assign.push(0x2a, ...settings, 0xb4, c.fieldRef(name, type, helper), 0xb5, c.fieldRef(name, type));
  }
  c.method('doppioPrepare', '()V', 0x1002, [
    ...settings, 0x2a, 0xb4, c.fieldRef('model', model), 0xb6, c.ref('prepare', init, helper),
    ...assign, ...settings, 0x2a, 0xb4, c.fieldRef('panel', panel), 0xb6,
    c.ref('doppioAlpha', '()' + spinner, chooser + 'ColorPanel'), 0xb6, c.ref('attach', '(' + spinner + ')V', helper), 0xb1
  ]);
  c.method('doppioPrepareDisplay', '()V', 0x1002, [
    0xb8, c.ref('isHeadless', '()Z', 'java/awt/GraphicsEnvironment'), 0x9a, u2(7), 0x2a, 0xb7, prepare, 0xb1
  ], undefined, [], false, [10]);
  c.method('<init>', init, 0, [
    0x2a, 0xb7, c.ref('<init>', '()V', chooser + 'AbstractColorChooserPanel'),
    0x2a, 0x2b, 0xb5, c.fieldRef('model', model),
    0x2a, 0xbb, c.cls(helper), 0x59, 0xb7, c.ref('<init>', '()V', helper), 0xb5, state,
    0x2a, 0xb7, c.ref('doppioPrepareDisplay', '()V'), 0xb1
  ], undefined, [], true);
  c.alias('buildChooser', '()V', 'doppioBuild', 0x1002);
  c.method('buildChooser', '()V', 4, [
    0x2a, 0xb7, prepare, 0x2a, 0xb7, c.ref('doppioBuild', '()V'), ...settings, 0xb6, c.ref('update', '()V', helper), 0xb1
  ]);
  const options = {extra: 'L' + helper + ';', after: settings};
  c.delegate('isColorTransparencySelectionEnabled', '()Z', 1, helper, options);
  c.delegate('setColorTransparencySelectionEnabled', '(Z)V', 1, helper, options);
}

function fileSystem(c: Desktop): void {
  for (const pair of [['getChooserComboBoxFiles', 'fileChooserComboBoxFolders'],
                     ['getChooserShortcutPanelFiles', 'fileChooserShortcutPanelFolders']]) {
    c.method(pair[0], '()[Ljava/io/File;', pair[0].includes('Shortcut') ? 0x11 : 1, [
      0x13, c.string(pair[1]), 0xb8, c.ref('get', '(Ljava/lang/String;)Ljava/lang/Object;', 'sun/awt/shell/ShellFolder'),
      0xc0, c.cls('[Ljava/io/File;'), 0xb0]);
  }
  const shell = 'javax/swing/filechooser/DoppioShell';
  c.delegate('getSystemIcon', '(Ljava/io/File;II)Ljavax/swing/Icon;', 1, shell);
  c.delegate('getLinkLocation', '(Ljava/io/File;)Ljava/io/File;', 1, shell, {errors: ['java/io/FileNotFoundException']});
  c.delegate('isLink', '(Ljava/io/File;)Z', 1, shell);
}

const viewHelper = 'javax/swing/text/DoppioViews', wrappedView = 'javax/swing/text/WrappedPlainView';
const integerWrappedLine = '(IILjava/awt/Graphics;II)V';

function textView(c: Desktop): void {
  const password = c.name === 'javax/swing/text/PasswordView', wrapped = c.name === wrappedView;
  for (const selected of [false, true]) {
    c.delegate(selected ? 'drawSelectedText' : 'drawUnselectedText', '(Ljava/awt/Graphics2D;FFII)F', 4, viewHelper, {
      receiver: password ? c.name : 'javax/swing/text/View', target: password ? 'password' : 'text',
      extra: 'Z', after: [selected ? 4 : 3], errors: ['javax/swing/text/BadLocationException']
    });
  }
  if (password) {
    c.delegate('drawEchoCharacter', '(Ljava/awt/Graphics2D;FFC)F', 4, viewHelper);
  } else {
    const paint = wrapped ? integerWrappedLine : '(ILjava/awt/Graphics;II)V';
    if (!wrapped) c.redirect(c.name, 'drawLine', paint, 'doppioPaintLine');
    c.delegate('doppioPaintLine', paint, 0x1000, viewHelper, {target: 'paintLine'});
    c.delegate('drawLine', (wrapped ? '(II' : '(I') + 'Ljava/awt/Graphics2D;FF)V', 4, viewHelper);
  }
}

const overlays: {[name: string]: (c: Desktop) => void} = {
  'java/awt/geom/Path2D': c => c.method('trimToSize', '()V', 0x401, null),
  'java/awt/geom/Path2D$Float': path,
  'java/awt/geom/Path2D$Double': path,
  'java/awt/geom/QuadCurve2D': curve,
  'java/awt/geom/QuadCurve2D$Float': inheritBounds,
  'java/awt/geom/QuadCurve2D$Double': inheritBounds,
  'java/awt/geom/CubicCurve2D': curve,
  'java/awt/geom/CubicCurve2D$Float': inheritBounds,
  'java/awt/geom/CubicCurve2D$Double': inheritBounds,
  'java/awt/RenderingHints': resolutionHints,
  'java/awt/font/NumericShaper$Range': shapingRanges,
  'java/awt/Font': c => {
    const helper = 'java/awt/DoppioFonts';
    c.delegate('textRequiresLayout', '([CII)Z', 9, helper);
    for (const source of ['File', 'InputStream']) {
      c.delegate('createFonts', '(Ljava/io/' + source + ';)[Ljava/awt/Font;', 9, helper,
        {errors: ['java/awt/FontFormatException', 'java/io/IOException']});
    }
    // An explicitly created face already has its true physical handle. Avoid
    // starting a native desktop font manager just to recover the same face.
    const handle = c.fieldRef('font2DHandle', 'Lsun/font/Font2DHandle;');
    const getter = '()Lsun/font/Font2D;';
    c.alias('getFont2D', getter, 'doppioPlatformFont', 0x1002);
    c.method('getFont2D', getter, 2, [
      0x2a, 0xb4, c.fieldRef('createdFont', 'Z'), 0x99, u2(18), 0x2a, 0xb4, handle, 0xc6, u2(11),
      0x2a, 0xb4, handle, 0xb4, c.fieldRef('font2D', 'Lsun/font/Font2D;', 'sun/font/Font2DHandle'), 0xb0,
      0x2a, 0xb7, c.ref('doppioPlatformFont', getter), 0xb0
    ], undefined, [], false, [22]);
  },
  'sun/font/FontDesignMetrics': c => {
    // Preserve the SDK FontMetrics implementation. Only the desktop cache
    // probes SunFontManager and its X11-specific alternate composites.
    const args = '(Ljava/awt/Font;Ljava/awt/font/FontRenderContext;)', signature = args + 'L' + c.name + ';';
    c.alias('getMetrics', signature, 'doppioPlatformMetrics', 0x100a);
    c.method('getMetrics', signature, 9, [
      0xb8, c.ref('isHeadless', '()Z', 'java/awt/GraphicsEnvironment'), 0x99, u2(13),
      0xbb, c.cls(c.name), 0x59, 0x2a, 0x2b, 0xb7, c.ref('<init>', args + 'V'), 0xb0,
      0x2a, 0x2b, 0xb8, c.ref('doppioPlatformMetrics', signature), 0xb0
    ], undefined, [], false, [16]);
  },
  'sun/font/FontManagerFactory': c => {
    const getter = '()Lsun/font/FontManager;', manager = 'sun/font/DoppioFontManager';
    c.alias('getInstance', getter, 'doppioPlatformManager', 0x100a);
    c.method('getInstance', getter, 0x29, [
      0xb8, c.ref('isHeadless', '()Z', 'java/awt/GraphicsEnvironment'), 0x99, u2(7),
      0xb2, c.fieldRef('INSTANCE', 'L' + manager + ';', manager), 0xb0,
      0xb8, c.ref('doppioPlatformManager', getter), 0xb0
    ], undefined, [], false, [10]);
    c.method('doppioCurrentManager', getter, 0x28,
      [0xb2, c.fieldRef('instance', 'Lsun/font/FontManager;'), 0xb0]);
  },
  'sun/font/GlyphLayout': c => {
    c.redirect('sun/font/SunLayoutEngine', 'instance', '()Lsun/font/GlyphLayout$LayoutEngineFactory;',
      'instance', 'sun/font/DoppioLayoutEngine');
  },
  'sun/font/TrueTypeFont': c => {
    const strike = 'sun/font/DoppioStrike', desc = 'Lsun/font/FontStrikeDesc;';
    const create = '(' + desc + ')Lsun/font/FontStrike;';
    c.method('createStrike', create, 0, [
      0xb8, c.ref('isHeadless', '()Z', 'java/awt/GraphicsEnvironment'), 0x99, u2(13),
      0xbb, c.cls(strike), 0x59, 0x2a, 0x2b, 0xb7, c.ref('<init>', '(L' + c.name + ';' + desc + ')V', strike), 0xb0,
      0x2a, 0x2b, 0xb7, c.ref('createStrike', create, 'sun/font/FileFont'), 0xb0
    ], undefined, [], false, [16]);
    // A manager, when present, can pool this file. Opening a user-supplied
    // face must also work before a platform manager has been selected.
    c.redirect('sun/font/FontManagerFactory', 'getInstance', '()Lsun/font/FontManager;', 'doppioCurrentManager');
  },
  'java/awt/dnd/DragSource': dragSource,
  'java/awt/dnd/DragSourceContext': sourceContext,
  'java/awt/dnd/DropTarget': c => {
    const type = 'Ljava/awt/peer/ComponentPeer;';
    c.method('doppioAttach', '(' + type + ')V', 0x1002, [
      0x2b, 0xc6, u2(8), 0x2a, 0x2b, 0xb6, c.ref('addNotify', '(' + type + ')V'), 0xb1
    ], undefined, [], false, [9]);
    c.method('addNotify', '()V', 1, [
      0x2a, 0x2a, 0xb4, c.fieldRef('component', 'Ljava/awt/Component;'), 0xb6, c.ref('getPeer', '()' + type, 'java/awt/Component'),
      0xb7, c.ref('doppioAttach', '(' + type + ')V'), 0xb1]);
    c.method('removeNotify', '()V', 1, [
      0x2a, 0x2a, 0xb4, c.fieldRef('componentPeer', type), 0xb6, c.ref('removeNotify', '(' + type + ')V'), 0xb1]);
  },
  'java/awt/Robot': c => c.delegate('createMultiResolutionScreenCapture',
    '(Ljava/awt/Rectangle;)Ljava/awt/image/MultiResolutionImage;', 0x21, 'java/awt/DoppioCapture'),
  'javax/swing/PopupFactory': popup,
  'javax/swing/UIManager': c => {
    const info = '[Ljavax/swing/UIManager$LookAndFeelInfo;';
    c.delegate('createLookAndFeel', '(Ljava/lang/String;)Ljavax/swing/LookAndFeel;', 9, swing, {
      extra: info, after: [0xb2, c.fieldRef('installedLAFs', info)], errors: ['javax/swing/UnsupportedLookAndFeelException']
    });
  },
  'javax/swing/JColorChooser': c => c.delegate('showDialog', '(Ljava/awt/Component;Ljava/lang/String;' + color + 'Z)' + color,
    9, swing, {errors: ['java/awt/HeadlessException']}),
  'javax/swing/colorchooser/AbstractColorChooserPanel': c => {
    c.field('TRANSPARENCY_ENABLED_PROPERTY', 'Ljava/lang/String;', 0x19, 'TransparencyEnabled');
    // AbstractColorChooserPanel has no alpha control. Standard panels override both methods below.
    c.method('isColorTransparencySelectionEnabled', '()Z', 1, [4, 0xac]);
    c.method('setColorTransparencySelectionEnabled', '(Z)V', 1, [0xb1]);
  },
  'javax/swing/colorchooser/ColorChooserPanel': transparency,
  'javax/swing/colorchooser/ColorPanel': colorControls,
  'javax/swing/filechooser/FileSystemView': fileSystem,
  'java/awt/GraphicsEnvironment': c => {
    const getter = '()Ljava/awt/GraphicsEnvironment;', headless = 'java/awt/DoppioHeadless';
    c.alias('createGE', getter, 'doppioDisplayEnvironment', 0x100a);
    c.method('createGE', getter, 0x0a, [
      0xb8, c.ref('isHeadless', '()Z'), 0x99, u2(11), 0xbb, c.cls(headless), 0x59,
      0xb7, c.ref('<init>', '()V', headless), 0xb0, 0xb8, c.ref('doppioDisplayEnvironment', getter), 0xb0
    ], undefined, [], false, [14]);
  },
  'javax/swing/plaf/basic/BasicGraphicsUtils': c => {
    const component = '(Ljavax/swing/JComponent;', text = 'Ljava/lang/String;';
    const drawing = component + 'Ljava/awt/Graphics2D;' + text, measure = component + 'Ljava/awt/FontMetrics;' + text;
    c.delegate('drawString', drawing + 'FF)V', 9, swing);
    c.delegate('drawStringUnderlineCharAt', drawing + 'IFF)V', 9, swing);
    c.delegate('getStringWidth', measure + ')F', 9, swing);
    c.delegate('getClippedString', measure + 'I)' + text, 9, 'sun/swing/SwingUtilities2', {target: 'clipStringIfNecessary'});
  },
  'javax/swing/plaf/synth/SynthGraphicsUtils': c => {
    const icon = '(Ljavax/swing/Icon;Ljavax/swing/plaf/synth/SynthContext;';
    c.delegate('getIconHeight', icon + ')I', 9, swing);
    c.delegate('getIconWidth', icon + ')I', 9, swing);
    c.delegate('paintIcon', icon + 'Ljava/awt/Graphics;IIII)V', 9, swing);
  },
  'javax/swing/text/PlainView': textView,
  'javax/swing/text/PasswordView': textView,
  'javax/swing/text/WrappedPlainView': textView,
  'javax/swing/text/WrappedPlainView$WrappedLine': c =>
    c.redirect(wrappedView, 'drawLine', integerWrappedLine, 'doppioPaintLine'),
  'javax/swing/text/Utilities': c => {
    const layout = 'javax/swing/text/DoppioLayout', segment = '(Ljavax/swing/text/Segment;';
    const width = segment + 'Ljava/awt/FontMetrics;F', tabs = 'Ljavax/swing/text/TabExpander;I';
    c.delegate('drawTabbedText', segment + 'FFLjava/awt/Graphics2D;' + tabs + ')F', 0x19, layout);
    c.delegate('getTabbedTextWidth', width + tabs + ')F', 0x19, layout);
    c.delegate('getTabbedTextOffset', width + 'F' + tabs + 'Z)I', 0x19, layout);
    c.delegate('getBreakLocation', width + 'F' + tabs + ')I', 0x19, layout);
    c.delegate('getRowEnd', '(Ljavax/swing/text/JTextComponent;I)I', 0x19, layout,
      {replace: true, errors: ['javax/swing/text/BadLocationException']});
    for (const name of ['getPositionAbove', 'getPositionBelow']) {
      c.delegate(name, '(Ljavax/swing/text/JTextComponent;IF)I', 0x19, layout,
        {errors: ['javax/swing/text/BadLocationException']});
    }
  },
  'java/awt/Toolkit': c => {
    const graphics = 'java/awt/GraphicsEnvironment';
    c.method('getMenuShortcutKeyMaskEx', '()I', 1, [
      0xb8, c.ref('checkHeadless', '()V', graphics), 0x11, u2(128), 0xac
    ], undefined, ['java/awt/HeadlessException']);

    // The retained Linux toolkit defaults to a display server and an external
    // ATK bridge. In headless mode use its actual no-display implementation.
    const toolkit = 'Ljava/awt/Toolkit;', getter = '()' + toolkit;
    const field = c.fieldRef('toolkit', toolkit), ht = 'sun/awt/HToolkit', headless = 'sun/awt/HeadlessToolkit';
    c.alias('getDefaultToolkit', getter, 'doppioPlatformToolkit', 0x100a);
    c.method('getDefaultToolkit', getter, 0x29, [
      0xb2, field, 0xc7, u2(26), 0xb8, c.ref('isHeadless', '()Z', graphics), 0x99, u2(24),
      0xbb, c.cls(headless), 0x59, 0xbb, c.cls(ht), 0x59,
      0xb7, c.ref('<init>', '()V', ht), 0xb7, c.ref('<init>', '(' + toolkit + ')V', headless),
      0xb3, field, 0xb2, field, 0xb0, 0xb8, c.ref('doppioPlatformToolkit', getter), 0xb0
    ], undefined, [], false, [29, 33]);
  },
  'java/awt/datatransfer/DataFlavor': c => {
    for (const name of ['selectionHtmlFlavor', 'fragmentHtmlFlavor', 'allHtmlFlavor']) c.flags(name, 0x19);
  },
  'javax/swing/event/SwingPropertyChangeSupport': c => c.flags('isNotifyOnEDT', 1, '()Z'),
  'javax/swing/ButtonModel': c => c.method('getGroup', '()Ljavax/swing/ButtonGroup;', 1, [1, 0xb0]),
  'javax/swing/DefaultListModel': addAll,
  'javax/swing/DefaultComboBoxModel': addAll,
  'javax/swing/InputVerifier': c => {
    c.method('verifyTarget', '(Ljavax/swing/JComponent;)Z', 1, [4, 0xac]);
    c.delegate('shouldYieldFocus', '(Ljavax/swing/JComponent;Ljavax/swing/JComponent;)Z', 1, swing);
  },
  'javax/swing/JList$AccessibleJList$AccessibleJListChild': c => accessible(c, false),
  'javax/swing/JSlider$AccessibleJSlider': c => accessible(c, true),
  // The listener above owns value notifications, including direct model changes.
  'javax/swing/JSlider': c => c.delegate('setValue', '(I)V', 1, swing, {replace: true}),
  'javax/swing/plaf/LayerUI': c => {
    const args = 'Ljava/awt/Image;IIIII';
    c.method('imageUpdate', '(' + args + 'Ljavax/swing/JLayer;)Z', 1, [
      0x19, 7, 0x2b, 0x1c, 0x1d, 0x15, 4, 0x15, 5, 0x15, 6,
      0xb6, c.ref('imageUpdate', '(' + args + ')Z', 'javax/swing/JLayer'), 0xac
    ], '(' + args + 'Ljavax/swing/JLayer<+TV;>;)Z');
  },
  'javax/swing/plaf/basic/BasicSpinnerUI': c => {
    const spinner = 'Ljavax/swing/JSpinner;';
    c.alias('installDefaults', '()V', 'doppioSpinnerDefaults', 0x1002);
    c.method('installDefaults', '()V', 4, [
      0x2a, 0xb7, c.ref('doppioSpinnerDefaults', '()V'),
      0x2a, 0xb4, c.fieldRef('spinner', spinner),
      0xb8, c.ref('installSpinnerFont', '(' + spinner + ')V', 'javax/swing/plaf/basic/DoppioText'), 0xb1
    ]);
  },
  'javax/swing/plaf/basic/BasicSpinnerUI$Handler': c => c.spinnerEditorFont('javax/swing/plaf/basic/DoppioText'),
  'javax/swing/plaf/basic/BasicTextUI': c => {
    const helper = 'javax/swing/plaf/basic/DoppioText';
    const event = 'Ljava/beans/PropertyChangeEvent;', change = '(' + event + ')V';
    const dimension = 'Ljava/awt/Dimension;', measure = '(Ljavax/swing/JComponent;)' + dimension;
    const text = 'Ljavax/swing/text/JTextComponent;', rect = 'Ljava/awt/Rectangle;';
    c.field('caretMargin', 'I', 2);
    const width = c.fieldRef('caretMargin', 'I');
    c.alias('installDefaults2', '()V', 'doppioInstallDefaults', 0x1002);
    c.method('installDefaults2', '()V', 2, [
      0x2a, 0xb7, c.ref('doppioInstallDefaults', '()V'),
      0x2a, 0x2a, 0xb4, c.fieldRef('editor', text),
      0xb8, c.ref('initialMargin', '(' + text + ')I', helper), 0xb5, width, 0xb1
    ]);
    c.alias('propertyChange', change, 'doppioPropertyChange', 0x1002);
    c.method('propertyChange', change, 4, [
      0x2a, 0x2b, 0xb7, c.ref('doppioPropertyChange', change),
      0x2a, 0x2b, 0x2a, 0xb4, width, 0xb8, c.ref('changedMargin', '(' + event + 'I)I', helper), 0xb5, width, 0xb1
    ]);
    c.delegate('getPreferredSize', measure, 1, helper, {replace: true, extra: 'I', after: [0x2a, 0xb4, width]});
    for (const name of ['getMinimumSize', 'getMaximumSize']) {
      const alias = 'doppio' + name.slice(3);
      c.alias(name, measure, alias, 0x1002);
      c.method(name, measure, 1, [
        0x2a, 0x2b, 0xb7, c.ref(alias, measure), 0x2a, 0xb4, width,
        0xb8, c.ref('includeCaret', '(' + dimension + 'I)' + dimension, helper), 0xb0
      ]);
    }
    c.alias('getVisibleEditorRect', '()' + rect, 'doppioEditorRect', 0x1002);
    c.method('getVisibleEditorRect', '()' + rect, 4, [
      0x2a, 0xb7, c.ref('doppioEditorRect', '()' + rect), 0x2a, 0xb4, width,
      0xb8, c.ref('reserveCaret', '(' + rect + 'I)' + rect, helper), 0xb0
    ]);
  },
  'javax/swing/plaf/basic/BasicSliderUI': c => c.method('<init>', '()V', 1,
    [0x2a, 0x01, 0xb7, c.ref('<init>', '(' + slider + ')V'), 0xb1]),
  'javax/swing/text/DefaultEditorKit': c => {
    c.field('beginLineUpAction', 'Ljava/lang/String;', 0x19, 'caret-begin-line-and-up');
    c.field('endLineDownAction', 'Ljava/lang/String;', 0x19, 'caret-end-line-and-down');
  }
};

export function applyDesktopOverlays(type: string, data: Buffer, release: number, pool: PoolReader, skip: Skip): Buffer {
  if (!type.startsWith('Ljava/awt/') && !type.startsWith('Ljavax/swing/') && !type.startsWith('Lsun/font/')) return data;
  const name = type.slice(1, -1), transform = overlays[name];
  if (!transform || (name === 'javax/swing/plaf/basic/BasicSliderUI' && release > 21)) return data;
  const c = new Desktop(name, data, pool, skip);
  transform(c);
  return c.finish();
}
