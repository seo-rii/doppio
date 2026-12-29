import {NativeLibrary} from './NativeABI';
import type {JVMThread} from './threading';
import Long from './gLong';
import {ThreadStatus} from './enums';

/** The embedder supplies both the executable paths and the complete ABI.
 * Signatures are return kind followed by the parameter kinds. */
export interface ForeignLibrary {
  name: string;
  path: string;
  helper?: string;
  binding?: string;
  symbols: {[name: string]: string};
}
const grants = new WeakMap<object, (ScalarLibrary|NativeLibrary)[]>();
const owners = new WeakMap<object, ScalarLibrary|NativeLibrary>();
const invalid = 'Ljava/lang/IllegalArgumentException;';
const closed = 'Ljava/lang/IllegalStateException;';

export function registerForeign(vm: object, options: ForeignLibrary): void {
  const list = grants.get(vm) || [];
  const names = options && options.symbols ? Object.keys(options.symbols) : [];
  if (!options || typeof options.name !== 'string' || !options.name || /[\/\0]/.test(options.name) ||
      ['doppio','doppio.wasm'].indexOf(options.name) >= 0 ||
      !!options.helper===!!options.binding || ![options.path,options.helper || options.binding].every(p => typeof p === 'string' && p[0] === '/' && !p.includes('\0')) ||
      !names.length || names.length > 256 || names.some(n => !/^[a-zA-Z_][a-zA-Z_0-9]{0,255}$/.test(n) ||
        typeof options.symbols[n] !== 'string' || !options.binding && !/^[VZBCSIJFD][ZBCSIJFD]{0,32}$/.test(options.symbols[n]))) {
    throw new TypeError('Expected absolute host paths and explicit scalar signatures');
  }
  if (list.some(lib => lib.name === options.name || lib.path === options.path)) {
    throw new TypeError('Duplicate foreign library grant');
  }
  const symbols=new Map(names.map(n => [n, options.symbols[n]] as [string,string]));
  list.push(options.binding ? new NativeLibrary(options.name,options.path,options.binding,symbols) :
    new ScalarLibrary(options.name,options.path,options.helper,symbols));
  grants.set(vm,list);
}

export function stopForeign(vm: object): void {
  const libs = grants.get(vm);
  grants.delete(vm);
  if (libs) for (const lib of libs) lib.stop();
}
export function openForeign(thread: JVMThread, token: object, name: string): void {
  const lib = (grants.get(thread.getJVM()) || []).find(l => l.name === name || l.path === name);
  if (!lib || !token || owners.has(token)) return thread.throwNewException(invalid,'Library unavailable');
  if (lib instanceof NativeLibrary) owners.set(token,lib);
  lib.open(thread,token);
}
export function closeForeign(token: object): void {
  const lib = owners.get(token);
  if (lib) lib.release(token);
  owners.delete(token);
}
export function lookupForeign(token: object, name: string): string {
  const lib = owners.get(token);
  return lib && lib.symbols.get(name);
}
export function callForeign(thread: JVMThread, token: object, name: string, abi: string,
                            words: Long[], state: ArrayLike<number> & Request['state']): void {
  const lib = owners.get(token);
  if (!lib) return thread.throwNewException(closed,'Library unavailable');
  if (lib.symbols.get(name) !== abi || !words || words.length+1 !== abi.length || (state && !state.length))
    return thread.throwNewException(invalid,'Invalid foreign call');
  lib.call(thread,name,words,state);
}

export function callExtended(thread:JVMThread,token:object,name:string,abi:string,words:Long[],views:any[],
                             state:{[i:number]:number},memory:(view:any)=>Buffer):void {
  const lib=owners.get(token);
  if (!(lib instanceof NativeLibrary) || lib.symbols.get(name)!==abi)
    return thread.throwNewException(invalid,'Native ABI mismatch');
  lib.call(thread,name,words,state,views,memory);
}

interface Request {
  thread: JVMThread;
  state: {[i: number]: number};
}

class ScalarLibrary {
  private child: any;
  private tokens = new Set<object>();
  private opening: JVMThread[] = [];
  private queue: Request[] = [];
  private bytes = Buffer.alloc(0);

  constructor(public name: string, public path: string, private helper: string,
              public symbols: Map<string,string>) {}

  public open(thread: JVMThread, token: object): void {
    const host = typeof process !== 'undefined' && <any>process;
    if (!host || host.platform !== 'linux' || typeof host.getBuiltinModule !== 'function')
      return thread.throwNewException(invalid,'Foreign library requires Linux Node');
    this.tokens.add(token);
    owners.set(token,this);
    if (this.child && !this.opening.length) return;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    this.opening.push(thread);
    if (this.child) return;
    const args = [this.path,'--scalar'];
    this.symbols.forEach((signature,name) => args.push(name,signature));
    try {
      const child = this.child = host.getBuiltinModule('node:child_process').spawn(this.helper,args,
        {stdio:['ignore','inherit','inherit','pipe','pipe']});
      const failure = () => { if (this.child === child) this.fail(); };
      child.on('error',failure);
      child.on('close',failure);
      child.stdio[3].on('error',failure);
      child.stdio[4].on('error',failure);
      child.stdio[4].on('data',(chunk: Buffer) => {
        if (this.child === child) this.receive(chunk);
      });
    } catch (err) { this.fail(); }
  }

  public call(thread: JVMThread, name: string, words: Long[], state: Request['state']): void {
    const packet = Buffer.alloc(9+8*words.length);
    packet.writeUInt32LE(packet.length-4,0);
    packet[4] = 70; // F
    packet.writeUInt32LE(Array.from(this.symbols.keys()).indexOf(name),5);
    for (let i=0; i<words.length; i++) {
      packet.writeInt32LE(words[i].getLowBits(),9+i*8);
      packet.writeInt32LE(words[i].getHighBits(),13+i*8);
    }
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    this.queue.push({thread,state});
    this.child.stdio[3].write(packet);
  }

  private receive(chunk: Buffer): void {
    this.bytes = Buffer.concat([this.bytes,chunk]);
    while (this.bytes.length >= 48) {
      const packet = this.bytes;
      this.bytes = packet.slice(48);
      if (packet.readUInt32LE(0) !== 8 || packet.readUInt32LE(4) !== 0 ||
          packet.toString('ascii',20,25) !== 'done\0') return this.fail();
      if (this.opening.length) {
        for (const thread of this.opening.splice(0)) thread.asyncReturn();
      } else {
        const call = this.queue.shift();
        if (!call) return this.fail();
        if (call.state) call.state[0] = packet.readInt32LE(8);
        call.thread.asyncReturn(Long.fromBits(packet.readInt32LE(40),packet.readInt32LE(44)),null);
      }
    }
  }

  public release(token: object): void {
    owners.delete(token);
    this.tokens.delete(token);
    if (!this.tokens.size) this.stop();
  }
  private fail(): void {
    const loads = this.opening, calls = this.queue;
    this.stop();
    for (const thread of loads) thread.throwNewException(invalid,'Cannot load library or resolve exports');
    for (const call of calls) call.thread.throwNewException(closed,'Foreign library stopped');
  }
  public stop(): void {
    if (this.child) {
      if (this.opening.length || this.queue.length) this.child.kill('SIGKILL');
      else this.child.stdio[3].end(Buffer.from([1,0,0,0,81])); // Q
    }
    this.child = null;
    this.tokens.forEach(token => owners.delete(token));
    this.tokens.clear();
    this.opening = [];
    this.queue = [];
    this.bytes = Buffer.alloc(0);
  }
}
