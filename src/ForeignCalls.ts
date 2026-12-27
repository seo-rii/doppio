import Long from './gLong';

// This is a closed set of WebAssembly instructions. Neither segment addresses
// nor symbol names supplied by guest code ever become machine code.
type Operation = { signature: string, body: number[], instance?: any };
const exportsByName = new Map<string, Operation>();
function scalar(names: string[], signature: string, ...instructions: number[]): void {
  const op = { signature, body: instructions };
  for (const name of names) exportsByName.set(name, op);
}

// (x ^ (x >> (width - 1))) - (x >> (width - 1))
scalar(['abs'], 'II', 0x20,0, 0x20,0, 0x41,31, 0x75, 0x73, 0x20,0, 0x41,31, 0x75, 0x6b);
scalar(['labs', 'llabs'], 'JJ', 0x20,0, 0x20,0, 0x42,63, 0x87, 0x85, 0x20,0, 0x42,63, 0x87, 0x7d);
for (const [name, code] of [['fabs', 0x99], ['ceil', 0x9b], ['floor', 0x9c],
    ['trunc', 0x9d], ['sqrt', 0x9f]] as [string, number][]) {
  scalar([name], 'DD', 0x20,0, code);
  scalar([name + 'f'], 'FF', 0x20,0, code - 14);
}
scalar(['copysign'], 'DDD', 0x20,0, 0x20,1, 0xa6);
scalar(['copysignf'], 'FFF', 0x20,0, 0x20,1, 0x98);

export function foreignSignature(name: string): string {
  const operation = exportsByName.get(name);
  return operation ? operation.signature : null;
}

function valueType(kind: string): number {
  switch (kind) {
    case 'D': return 0x7c;
    case 'F': return 0x7d;
    case 'J': return 0x7e;
    case 'Z': case 'C': case 'B': case 'S': case 'I': return 0x7f;
    default: throw new TypeError('Unknown scalar type');
  }
}

// At most 32 parameters. Each count and each section size fits a single
// unsigned LEB128 byte. Imports schedule an asynchronous guest frame: its
// continuation, rather than a synchronous Wasm return, produces the result.
function compile(signature: string, body?: number[]): WebAssembly.Module {
  if (!signature || signature.length > 33) throw new TypeError('Invalid function signature');
  const types = signature.slice(1).split('').map(valueType);
  const output = body ? [1, valueType(signature[0])] : [0];
  const bytes = [0, 97, 115, 109, 1, 0, 0, 0];
  function section(id: number, data: number[]): void {
    if (data.length >= 128) throw new RangeError();
    bytes.push(id, data.length, ...data);
  }
  section(1, [1, 0x60, types.length, ...types, ...output]);
  if (!body) section(2, [1, 1, 109, 1, 102, 0, 0]); // import m.f
  section(3, [1, 0]);
  section(7, [1, 1, 102, 0, body ? 0 : 1]); // export f
  const code = [0]; // no locals
  if (body) code.push(...body);
  else {
    for (let i = 0; i < types.length; i++) code.push(0x20, i);
    code.push(0x10, 0);
  }
  code.push(0x0b);
  section(10, [1, code.length, ...code]);
  return new WebAssembly.Module(new Uint8Array(bytes));
}

// The guest represents a long as two words. BigInt conversion via DataView
// avoids an intermediate double, including for values above 2^53.
function unpack(kind: string, bits: Long): any {
  if (kind !== 'D' && kind !== 'F' && kind !== 'J') return bits.getLowBits();
  const view = new DataView(new ArrayBuffer(8));
  view.setInt32(0, bits.getHighBits());
  view.setInt32(4, bits.getLowBits());
  if (kind === 'J') return (<any>view).getBigInt64(0);
  return kind === 'F' ? view.getFloat32(4) : view.getFloat64(0);
}

function pack(kind: string, value: any): Long {
  const view = new DataView(new ArrayBuffer(8));
  switch (kind) {
    case 'D': view.setFloat64(0, value); break;
    case 'F': view.setFloat32(4, value); break;
    case 'J': (<any>view).setBigInt64(0, value); break;
    default: return Long.fromInt(value);
  }
  return Long.fromBits(view.getInt32(4), view.getInt32(0));
}

function params(signature: string, words: Long[]): any[] {
  if (signature.length !== words.length + 1) throw new TypeError('Wrong argument count');
  return words.map((word, i) => unpack(signature[i + 1], word));
}

export function foreignCall(name: string, words: Long[]): Long {
  const op = exportsByName.get(name);
  if (!op) throw new TypeError('Unknown function');
  if (!op.instance) op.instance = new WebAssembly.Instance(compile(op.signature, op.body)).exports;
  return pack(op.signature[0], op.instance.f(...params(op.signature, words)));
}

const adapters = new Map<string, WebAssembly.Module>();
export function foreignCallback(signature: string, words: Long[], dispatch: () => void): void {
  let adapter = adapters.get(signature);
  if (!adapter) {
    adapter = compile(signature);
    if (adapters.size >= 32) adapters.delete(adapters.keys().next().value);
    adapters.set(signature, adapter);
  }
  const instance = new WebAssembly.Instance(adapter, {m: {f: (...values: any[]) => {
    values.forEach((v, i) => { words[i] = pack(signature[i + 1], v); });
    dispatch();
  }}});
  (<any>instance.exports).f(...params(signature, words));
}
