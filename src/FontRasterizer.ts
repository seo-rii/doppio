import type {JVMThread} from './threading';
import type {JVMArray} from '../includes/JVMTypes';
import {newArray} from './util';

interface FreeType {
  memory: WebAssembly.Memory;
  font_buffer(length: number): number;
  font_open(face: number): number;
  outline(index: number, size: number, xx: number, xy: number, yx: number, yy: number,
          italic: number, bold: number): number;
  glyph(index: number, size: number, mode: number, fractional: number,
        xx: number, xy: number, yx: number, yy: number, italic: number, bold: number): number;
}

interface Engine {
  api: FreeType;
  bytes?: JVMArray<number>;
  index?: number;
}

// No user class path lookup or guest-supplied executable bytes. Read only
// the VM's already-mounted bootstrap jar, and require an import-free module.
const engines = new WeakMap<object, Engine>();
function load(thread: JVMThread): Engine {
  if (typeof WebAssembly === 'undefined') return null;
  for (const entry of thread.getBsCl().getClassPathItems()) {
    if (!/(^|[\\/])doppio\.jar$/.test(entry.getPath()) || !entry.tryLoadResourceSync) continue;
    const bytes = entry.tryLoadResourceSync('/fonts/freetype.wasm');
    if (!bytes) continue;
    const module = new WebAssembly.Module(new Uint8Array(bytes));
    if (WebAssembly.Module.imports(module).length !== 0) return null;
    const exports = new WebAssembly.Instance(module).exports;
    return {api: exports as unknown as FreeType};
  }
  return null;
}

export function rasterize(thread: JVMThread, font: JVMArray<number>, request: JVMArray<number>,
                          outline = false): JVMArray<number> {
  if (!font || !request || request.array.length !== 11) return null;
  const p = request.array;
  const vm = thread.getJVM();
  if (p[0] < 0 || p[1] < 0 || p[2] <= 0 || p[2] > 65536 || [0, 2, 3, 4].indexOf(p[3]) === -1) return null;
  for (let i = 5; i < 9; i++) if (Math.abs(p[i]) > 16 * 65536) return null;
  if (!font.array.length || font.array.length > 16 * 1024 * 1024) return null;
  try {
    if (!engines.has(vm)) engines.set(vm, load(thread));
    const engine = engines.get(vm);
    if (!engine) return null;
    const api = engine.api;
    if (engine.bytes !== font || engine.index !== p[0]) {
      engine.bytes = null;
      const dest = api.font_buffer(font.array.length);
      if (!dest) return null;
      new Uint8Array(api.memory.buffer, dest, font.array.length).set(font.array);
      if (!api.font_open(p[0])) return null;
      engine.bytes = font;
      engine.index = p[0];
    }

    if (outline) {
      const address = api.outline(p[1], p[2], p[5], p[6], p[7], p[8], p[9], p[10]);
      if (!address) return null;
      const length = new Int32Array(api.memory.buffer, address, 1)[0];
      if (length < 6 || length > 1024 * 1024) return null;
      const words = new Int32Array(api.memory.buffer, address + 4, length - 1);
      const path = newArray<number>(thread, thread.getBsCl(), '[I', words.length);
      for (let i = 0; i < words.length; i++) path.array[i] = words[i];
      return path;
    }
    const result = api.glyph(p[1], p[2], p[3], p[4], p[5], p[6], p[7], p[8], p[9], p[10]);
    if (!result) return null;
    // FreeType may grow linear memory. Reacquire views after the call.
    const info = new Int32Array(api.memory.buffer, result, 9);
    const width = info[2], height = info[3], pitch = info[4], mono = info[5] === 1;
    if (width < 0 || height < 0 || width * height > 4 * 1024 * 1024 || pitch < 0 ||
        (!mono && [2, 5, 6].indexOf(info[5]) === -1 && width && height)) return null;
    const bitmap = new Uint8Array(api.memory.buffer, info[6], pitch * height);
    const mask = newArray<number>(thread, thread.getBsCl(), '[B', width * height);
    for (let y = 0; y < height; y++) {
      const row = y * pitch;
      for (let x = 0; x < width; x++) {
        const sample = mono ? (bitmap[row + (x >> 3)] & (128 >> (x & 7)) ? 255 : 0) : bitmap[row + x];
        mask.array[y * width + x] = (sample << 24) >> 24;
      }
    }
    p[0] = info[0]; p[1] = info[1]; p[2] = width; p[3] = height;
    p[4] = info[5]; p[5] = info[7]; p[6] = info[8];
    return mask;
  } catch (error) {
    // Browsers may disallow WebAssembly compilation. A trap while parsing
    // an invalid face invalidates only this VM's isolated rasterizer.
    if (error instanceof WebAssembly.CompileError) engines.set(vm, null);
    else if (error instanceof WebAssembly.RuntimeError || error instanceof RangeError) engines.delete(vm);
    else throw error;
    return null;
  }
}
