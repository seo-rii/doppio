import type Monitor from './Monitor';
import type {JVMThread} from './threading';
import type {Method} from './methods';
import type {ClassLoader} from './ClassLoader';
import Long from './gLong';
import * as util from './util';
import {ThreadStatus, MethodHandleReferenceKind as Kind} from './enums';

/** Only the embedding application can install a library. */
export interface JNILibrary {
  name: string;
  path: string;
  helper?: string;
  binding?: string;
  methods: string[];
}
const grants = new WeakMap<object, Library[]>();
const LINK = 'Ljava/lang/UnsatisfiedLinkError;';
const LIMIT = 32 * 1024 * 1024;
const sizes: {[key: string]: number} = {Z:1,B:1,C:2,S:2,I:4,J:8,F:4,D:8};
const builtins = new Set(['zip','net','nio','awt','fontmanager','management']);

export function registerJNI(vm: object, option: JNILibrary): void {
  const list = grants.get(vm) || [];
  if (!option || !option.name || /[\/\0]/.test(option.name) || builtins.has(option.name) ||
      !!option.helper===!!option.binding || ![option.path,option.helper || option.binding].every(p => typeof p === 'string' && p[0] === '/' && !p.includes('\0')) ||
      !Array.isArray(option.methods) || !option.methods.length ||
      !option.methods.every(m => typeof m === 'string' && /^[^.\0(]+\.[^(/.\0]+\([^\0]*\).+$/.test(m))) {
    throw new TypeError('JNI registration requires a name, absolute host paths and explicit JVM method descriptors');
  }
  if (list.some(item => item.option.name === option.name || item.option.path === option.path ||
      option.methods.some(method => item.allowed.has(method)))) throw new TypeError('Duplicate JNI grant');
  list.push(new Library(Object.assign({},option)));
  grants.set(vm,list);
}
export function stopJNI(vm: object): void {
  const libs = grants.get(vm);
  grants.delete(vm);
  if (libs) for (const lib of libs) lib.close();
}

export function loadJNI(thread: JVMThread, arg: {toString(): string}, absolute: boolean): void {
  if (!arg) return thread.throwNewException('Ljava/lang/NullPointerException;', 'library name');
  const name = arg.toString();
  if (!absolute && builtins.has(name)) return;
  if ((absolute && name.charAt(0) !== '/') || (!absolute && name.includes('/'))) {
    return thread.throwNewException(LINK,absolute ? 'Expecting an absolute path of the library: '+name :
      'Directory separator should not appear in library name: '+name);
  }
  const library = (grants.get(thread.getJVM()) || []).find(l => (absolute ? l.option.path : l.option.name) === name);
  if (!library) return thread.throwNewException(LINK,absolute ? "Can't load library: "+name : 'no '+name+' in java.library.path');
  const caller = thread.getStackTrace().reverse().find(f => ['Ljava/lang/Runtime;','Ljava/lang/System;'].indexOf(f.method.cls.getInternalName())<0);
  library.load(thread,caller ? caller.method.cls.getLoader() : thread.getBsCl());
}

function identity(m: Method): string {
  return util.descriptor2typestr(m.cls.getInternalName()) + '.' + m.signature;
}
export function tryJNI(thread: JVMThread, method: Method, args: IArguments): boolean {
  const libs = grants.get(thread.getJVM());
  if (!libs) return false;
  const lib = libs.find(item => item.loader === method.cls.getLoader() && item.allowed.has(identity(method)));
  if (!lib) return false;
  const params = Array.prototype.slice.call(args,1);
  if (method.isStatic) params.unshift(method.cls.getClassObject(thread));
  lib.submit(new Frame(thread,lib,method,params));
  return true;
}

// JNI escapes UTF-16 code units individually, including surrogate pairs.
function mangle(value: string): string {
  if (/(^|\/)[0-3]/.test(value)) throw new Error('Ambiguous JNI symbol');
  return value.replace(/[^a-zA-Z0-9]/g, ch => ch === '/' ? '_' : ch === '_' ? '_1' :
    ch === ';' ? '_2' : ch === '[' ? '_3' : '_0'+('000'+ch.charCodeAt(0).toString(16)).slice(-4));
}
function modified(s: string): Buffer {
  const data = Buffer.alloc(s.length*3);
  let p=0;
  for (let i=0; i<s.length; i++) {
    const c=s.charCodeAt(i);
    if (c>0 && c<128) data[p++]=c;
    else {
      if (c>2047) { data[p++]=224|(c>>12); data[p++]=128|((c>>6)&63); }
      else data[p++]=192|(c>>6);
      data[p++]=128|(c&63);
    }
  }
  return data.slice(0,p);
}
function decode(bytes: Buffer): string {
  let text='';
  for (let i=0; i<bytes.length;) {
    const a=bytes[i++];
    if (a<128) text+=String.fromCharCode(a);
    else {
      if (a<192 || a>=240 || i>=bytes.length || (bytes[i]&192)!==128) throw new Error('Invalid modified UTF-8');
      const b=bytes[i++]&63;
      if (a<224) text+=String.fromCharCode(((a&31)<<6)|b);
      else {
        if (i>=bytes.length || (bytes[i]&192)!==128) throw new Error('Invalid modified UTF-8');
        text+=String.fromCharCode(((a&15)<<12)|(b<<6)|(bytes[i++]&63));
      }
    }
  }
  return text;
}

interface Handle {type: number; value: any;}
class Library {
  public loader: ClassLoader;
  public binding: any;
  public attached=new Map<JVMThread,AttachedStream>();
  public sequence=0;
  public allowed: Set<string>;
  public refs = new Map<number,Handle>();
  public members: any[] = [null];
  public registered = new Map<Method,number>();
  public next = 1;
  private child: any;
  private active: Frame[] = [];
  private queue: Frame[] = [];
  private bytes = Buffer.alloc(0);
  private loaded = false;

  constructor(public option: JNILibrary) {
    this.allowed = new Set(option.methods);
  }

  public load(thread: JVMThread, loader: ClassLoader): void {
    const host = typeof process !== 'undefined' && <any>process;
    if (!host || host.platform !== 'linux' || typeof host.getBuiltinModule !== 'function') {
      return thread.throwNewException(LINK,'JNI helper requires Linux Node');
    }
    if (this.loader && this.loader !== loader) return thread.throwNewException(LINK,'Already loaded in another classloader');
    if (this.loaded || this.active.some(f => f.thread===thread)) return;
    const frame = new Frame(thread,this);
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    if (this.child) { this.queue.push(frame); return; }
    this.loader=loader;
    this.active.push(frame);
    try {
      const feature=thread.getJVM().getSystemProperty('doppio.java.release')==='21' ? 21 : 24;
      let child: any;
      if (this.option.binding) {
        const file=this.option.binding;
        const binding=this.binding=host.getBuiltinModule('node:module').createRequire(file)(file);
        const Socket=host.getBuiltinModule('node:net').Socket;
        const connect=(fd: number) => new Socket({fd,readable:true,writable:true});
        const group=thread.getJVMObject()['java/lang/Thread/group'];
        const fd=binding.open(this.option.path,feature,(stream: number) => {
          const socket=connect(stream);
          if (this.child!==child) return socket.destroy();
          new AttachedStream(this,thread,group,socket);
        });
        const socket=connect(fd);
        child=this.child={stdio:[null,null,null,socket,socket],
          on:socket.on.bind(socket), kill:()=>socket.destroy()};
      } else {
        child=this.child=host.getBuiltinModule('node:child_process').spawn(this.option.helper,
          [this.option.path,String(feature)],{stdio:['ignore','inherit','inherit','pipe','pipe']});
      }
      const failed=() => { if (this.child===child) this.fail('JNI helper stopped'); };
      child.on('error',failed);
      child.on('close',failed);
      child.stdio[3].on('error',failed);
      child.stdio[4].on('error',failed);
      child.stdio[4].on('data',(chunk: Buffer) => {
        if (this.child !== child) return;
        try { this.receive(chunk); } catch (err) { this.fail(String(err)); }
      });
    } catch (err) { this.fail('Cannot start JNI helper'); }
  }

  public submit(frame: Frame): void {
    frame.thread.setStatus(ThreadStatus.ASYNC_WAITING);
    const stream=this.attached.get(frame.thread);
    if (stream) return stream.submit(frame);
    const parent = this.active[this.active.length-1];
    if (parent && parent.thread!==frame.thread) { this.queue.push(frame); return; }
    this.active.push(frame);
    try { this.send('C',frame.encode()); } catch (err) { this.fail(String(err)); }
  }

  private send(tag: string, data?: Buffer): void {
    sendPacket(this.child.stdio[3],tag,data);
  }

  private receive(chunk: Buffer): void {
    this.bytes=Buffer.concat([this.bytes,chunk]);
    while (this.bytes.length>=40) {
      const packet=this.bytes, length=packet.readUInt32LE(0);
      if (length>LIMIT) throw new Error('Invalid JNI length');
      if (packet.length<40+length) return;
      const data=packet.slice(40,40+length);
      this.bytes=packet.slice(40+length);
      const op=packet.toString('ascii',20,40).split('\0')[0];
      const frame=this.active[this.active.length-1], child=this.child;
      const a=packet.readUInt32LE(4);
      if (op==='done') {
        if (a>=2) return this.fail(a===3?'Unsupported JNI version':'Cannot load native library');
        this.active.pop();
        this.loaded=true;
        frame.complete(a,data);
        while (this.active.length===0 && this.queue.length) {
          const next=this.queue.shift();
          if (next.method) this.submit(next);
          else next.complete(0,Buffer.alloc(0));
        }
      } else {
        frame.request(op,a,packet.readInt32LE(8),packet.readInt32LE(12),packet.readInt32LE(16),data)
          .then(value => {
            if (child===this.child) this.send(value===null?'!':'=',value===null?undefined:value);
          }).catch(err => { if (child===this.child) this.fail(String(err)); });
      }
    }
  }

  private fail(message: string): void {
    const frames=this.active.concat(this.queue);
    this.close();
    const seen=new Set<JVMThread>();
    for (const frame of frames) {
      if (!seen.has(frame.thread) && frame.thread.getStatus()!==ThreadStatus.TERMINATED) {
        seen.add(frame.thread);
        frame.thread.throwNewException(LINK,message);
      }
    }
  }

  public close(): void {
    if (this.child) {
      const child=this.child;
      if (this.active.length || !this.loaded) child.kill('SIGKILL');
      else {
        this.send('Q');
        child.stdio[3].end();
      }
    }
    this.attached.forEach(stream=>stream.close());
    for (const frame of this.active) frame.clearLocals();
    this.binding=null;
    this.child=null;
    this.loaded=false;
    this.loader=null;
    this.bytes=Buffer.alloc(0);
    this.active=[];
    this.queue=[];
    this.refs.clear();
    this.members=[null];
    this.registered.clear();
  }
}

/** Every attached pthread owns its local references, pending exception and
 * Java stack. Its stream can progress while the loading thread is in join(). */
class AttachedStream {
  // JNI acquisitions may outlive the frame performing MonitorEnter.
  public monitors: Monitor[]=[];
  private bytes=Buffer.alloc(0);
  private thread: JVMThread;
  private frames: Frame[]=[];
  private release: () => void;
  private stopped=false;

  constructor(private lib: Library, private creator: JVMThread, private group: any, private stream: any) {
    stream.on('error',()=>this.close());
    stream.on('close',()=>this.close());
    stream.on('data',(chunk: Buffer)=>{
      try { this.receive(chunk); } catch (err) { this.close(); }
    });
  }

  public submit(frame: Frame): void {
    this.frames.push(frame);
    try { sendPacket(this.stream,'C',frame.encode()); }
    catch (error) { this.close(); }
  }

  private attach(group: number, daemon: number, name: string): void {
    const bs=this.creator.getBsCl();
    const type:any=bs.getInitializedClass(this.creator,'Ljava/lang/Thread;');
    const ctor=type.getConstructor(this.creator), obj=new ctor(this.creator);
    const owner=group ? this.lib.refs.get(group) : null;
    const thread: JVMThread=this.thread=obj.$thread;
    this.lib.attached.set(thread,this);
    obj['java/lang/Thread/priority']=5;
    obj['java/lang/Thread/daemon']=daemon;
    obj['java/lang/Thread/group']=owner ? owner.value : this.group;
    const frame=new Frame(thread,this.lib);
    this.frames.push(frame);
    // Keep a stack boundary until DetachCurrentThread. An empty callback
    // stack would otherwise cause the scheduler to terminate this thread.
    thread.runWithExceptionBoundary<void>(finish=>{
      this.release=()=>finish();
      const failed=()=>sendPacket(this.stream,'=',Buffer.alloc(8,255));
      obj['<init>(Ljava/lang/ThreadGroup;Ljava/lang/String;)V'](thread,
          [obj['java/lang/Thread/group'],util.initString(bs,name)],(error:any)=>{
        if (error) return failed();
        obj['java/lang/Thread/contextClassLoader']=null;
        obj['java/lang/Thread/daemon']=daemon;
        obj['java/lang/Thread/group']['add(Ljava/lang/Thread;)V'](thread,[obj],(err:any)=>{
          if (err) return failed();
          thread.setStatus(ThreadStatus.ASYNC_WAITING);
          sendPacket(this.stream,'=',Buffer.alloc(8));
        });
      });
    },()=>thread.setStatus(ThreadStatus.TERMINATED));
  }

  private receive(chunk: Buffer): void {
    this.bytes=Buffer.concat([this.bytes,chunk]);
    while (!this.stopped && this.bytes.length>=40) {
      const p=this.bytes,n=p.readUInt32LE(0);
      if (n>LIMIT) return this.close();
      if (p.length<40+n) return;
      this.bytes=p.slice(40+n);
      const op=p.toString('ascii',20,40).split('\0')[0];
      const a=p.readUInt32LE(4), b=p.readInt32LE(8), c=p.readInt32LE(12), d=p.readInt32LE(16);
      const body=p.slice(40,40+n);
      if (!this.thread) {
        if (op!=='attach') return this.close();
        this.attach(a,b,c ? decode(body) : 'Thread-'+this.lib.sequence++);
      } else if (op==='detach') {
        if (this.frames.length!==1) return this.close();
        this.detach();
      } else if (op==='done') {
        if (this.frames.length<2) return this.close();
        this.frames.pop().complete(a,body);
      } else {
        this.frames[this.frames.length-1].request(op,a,b,c,d,body).then(value=>{
          if (!this.stopped) sendPacket(this.stream,value===null?'!':'=',value || undefined);
        }).catch(()=>this.close());
      }
    }
  }

  private detach(): void {
    const thread=this.thread;
    const finish=()=>{
      if (this.stopped) return;
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      thread.onTermination(()=>{
        if (!this.stream.destroyed) {
          sendPacket(this.stream,'=',Buffer.alloc(8));
          this.stream.end();
        }
      });
      this.finish();
    };
    // Give a still-attached thread its usual Java uncaught exception
    // dispatch. Its handler may re-enter this library on the same pthread.
    const error=this.frames[0].takePending();
    if (error) {
      thread.getJVMObject()['dispatchUncaughtException(Ljava/lang/Throwable;)V'](
        thread,[error],finish);
    } else finish();
  }

  private finish(): void {
    if (this.stopped) return;
    this.stopped=true;
    if (this.thread) {
      this.lib.attached.delete(this.thread);
      while (this.monitors.length) {
        const monitor=this.monitors.pop();
        if (monitor.getOwner()===this.thread) monitor.exit(this.thread);
      }
      for (const frame of this.frames) frame.clearLocals();
      if (this.frames.length===1 && this.release && this.thread.getStatus()===ThreadStatus.ASYNC_WAITING)
        this.release();
      else this.thread.halt();
    }
    this.frames=[];
  }
  public close(): void {
    this.stream.destroy();
    this.finish();
  }
}

function sendPacket(stream: any, tag: string, data: Buffer=Buffer.alloc(0)): void {
  if (data.length>=LIMIT) throw new Error('JNI message too large');
  const prefix=Buffer.alloc(5);
  prefix.writeUInt32LE(data.length+1,0);
  prefix[4]=tag.charCodeAt(0);
  stream.write(Buffer.concat([prefix,data]));
}

class Frame {
  private locals: number[][]=[[]];
  private pending: any=null;
  public takePending(): any {
    const value=this.pending;
    this.pending=null;
    return value;
  }
  constructor(public thread: JVMThread,private lib: Library,public method?: Method,private params?: any[]) {}

  private ref(value: any,type=1): number {
    if (value==null) return 0;
    const id=this.lib.next++;
    if (id>=0x7fffffff) throw new Error('JNI reference limit');
    if (type===1) this.locals[this.locals.length-1].push(id);
    if (type===3) value=new (<any>globalThis).WeakRef(value);
    this.lib.refs.set(id,{type,value});
    return id;
  }

  private get(id: number): any {
    if (!id) return null;
    const entry=this.lib.refs.get(id);
    if (!entry) throw new Error('Stale JNI reference');
    return entry.type===3 ? entry.value.deref() || null : entry.value;
  }

  private pins=new Map<object,()=>void>();

  public clearLocals(): void {
    while (this.locals.length) this.pop();
    this.pins.forEach(unpin=>unpin());
    this.pins.clear();
  }

  private segmentBuffer(buffer:any,capacity:number,op:string,missing:Buffer):Buffer {
    const type=buffer.getClass().getInternalName();
    const typed=/^Ljava\/nio\/ByteBufferAs(Char|Short|Int|Long|Float|Double)BufferR?([BL]);$/.exec(type);
    let width=1,offset=0;
    if (typed) {
      const prefix='java/nio/ByteBufferAs'+typed[1]+'Buffer'+typed[2]+'/';
      width=({Char:2,Short:2,Int:4,Float:4,Long:8,Double:8} as {[key:string]:number})[typed[1]];
      offset=buffer[prefix+'offset'];
      buffer=buffer[prefix+'bb'];
    }
    const view=buffer && buffer['java/nio/DoppioSegmentBuffer/segment'];
    if (!view) return missing;
    const key='java/lang/foreign/DoppioSegment/';
    const arena=view[key+'arena'], owner=view[key+'region'];
    const heap=this.thread.getJVM().getHeap(), allocation=heap.region(owner);
    if (!allocation || !arena || !arena['java/lang/foreign/DoppioArena/alive']) return missing;
    const confined=arena['java/lang/foreign/DoppioArena/owner'];
    if (confined && confined!==this.thread.getJVMObject()) return missing;
    const start=view[key+'start'], size=view[key+'length'];
    if (!Number.isInteger(start) || !Number.isInteger(size) || !Number.isInteger(offset) ||
        start<0 || size>allocation.size-start || offset<0 || capacity*width>size-offset) return missing;
    if (op==='capacity') return this.word(capacity);
    if (!this.pins.has(owner)) this.pins.set(owner,heap.pinRegion(owner));
    const bytes=heap.get_buffer(allocation.base+start+offset,Math.max(1,capacity*width));
    return this.lib.binding.address(bytes);
  }

  private pop(): void {
    for (const id of this.locals.pop()) this.lib.refs.delete(id);
  }

  private put(out: Buffer, offset: number, type: string, value: any): void {
    switch (type[0]) {
      case 'V': return;
      case 'Z': case 'B': out[offset]=value; break;
      case 'C': case 'S': out.writeUInt16LE(value&65535,offset); break;
      case 'I': out.writeInt32LE(value,offset); break;
      case 'F': out.writeFloatLE(value,offset); break;
      case 'D': out.writeDoubleLE(value,offset); break;
      case 'J':
        out.writeInt32LE(value.getLowBits(),offset);
        out.writeInt32LE(value.getHighBits(),offset+4);
        break;
      default: out.writeUInt32LE(this.ref(value),offset);
    }
  }

  private read(data: Buffer, offset: number, type: string): any {
    switch (type[0]) {
      case 'V': return;
      case 'Z': return data[offset] & 1;
      case 'B': return data.readInt8(offset);
      case 'C': return data.readUInt16LE(offset);
      case 'S': return data.readInt16LE(offset);
      case 'I': return data.readInt32LE(offset);
      case 'J': return Long.fromBits(data.readInt32LE(offset),data.readInt32LE(offset+4));
      case 'F': return data.readFloatLE(offset);
      case 'D': return data.readDoubleLE(offset);
      default: return this.get(data.readUInt32LE(offset));
    }
  }

  public encode(): Buffer {
    const m=this.method;
    const short='Java_'+mangle(util.descriptor2typestr(m.cls.getInternalName()))+'_'+mangle(m.name);
    const long=short+'__'+mangle(m.parameterTypes.join(''));
    const kinds=m.returnType[0]+m.parameterTypes.map(t=>t[0]).join('');
    const input=Buffer.alloc(4+kinds.length*8);
    input.writeUInt32LE(this.lib.registered.get(m)||0,0);
    this.put(input,4,'L',this.params[0]);
    m.parameterTypes.forEach((type,i)=>this.put(input,12+8*i,type,this.params[i+1]));
    return Buffer.concat([input.slice(0,4),Buffer.from(short+'\0'+long+'\0'+kinds+'\0'),input.slice(4)]);
  }

  public complete(error: number, data: Buffer): void {
    const type=this.method ? this.method.returnType : 'V';
    const result=error || this.pending ? null : this.read(data,0,type);
    this.clearLocals();
    if (this.thread.getStatus()===ThreadStatus.TERMINATED) return;
    if (this.pending) this.thread.throwException(this.pending);
    else if (error) this.thread.throwNewException(LINK,identity(this.method));
    else if (type==='J' || type==='D') this.thread.asyncReturn(result,null);
    else if (type==='V') this.thread.asyncReturn();
    else this.thread.asyncReturn(result);
  }

  private resolve(name: string): Promise<any> {
    const descriptor=name[0]==='[' ? name : 'L'+name+';';
    return new Promise(resolve => this.lib.loader.initializeClass(this.thread,descriptor,resolve,false));
  }

  private async exception(name: string, message: string, cls?: any): Promise<null> {
    const type=cls || await this.resolve('java/lang/'+name);
    if (type) {
      const ctor=type.getConstructor(this.thread), object=new ctor(this.thread);
      await new Promise<void>(resolve => {
        object['<init>(Ljava/lang/String;)V'](this.thread,[message===null ? null :
          util.initString(this.thread.getBsCl(),message)],(err: any)=>{
          this.pending=err || object;
          this.thread.setStatus(ThreadStatus.ASYNC_WAITING);
          resolve();
        });
      });
    }
    return null;
  }

  private word(n: number): Buffer {
    const out=Buffer.alloc(8);
    out.writeInt32LE(n|0,0);
    return out;
  }

  private async invoke(receiver: any, m: Method, kind: number, data: Buffer): Promise<Buffer> {
    const args: any[]=[];
    if (kind===2) {
      const ctor=receiver.$cls.getConstructor(this.thread);
      receiver=new ctor(this.thread);
    }
    if (!m.isStatic) args.push(receiver);
    m.parameterTypes.forEach((type,i)=>{
      args.push(this.read(data,i*8,type));
      if (type==='J' || type==='D') args.push(null);
    });
    const op=m.isStatic ? Kind.INVOKESTATIC : kind>=2 ? Kind.INVOKESPECIAL : Kind.INVOKEVIRTUAL;
    return new Promise<Buffer>(resolve=>{
      m.getVMTargetBridgeMethod(this.thread,op)(this.thread,m.rawDescriptor,args,(err,rv)=>{
        this.thread.setStatus(ThreadStatus.ASYNC_WAITING);
        if (err) { this.pending=err; resolve(null); return; }
        const out=Buffer.alloc(8);
        this.put(out,0,kind===2?'L':m.returnType,kind===2?receiver:rv);
        resolve(out);
      });
    });
  }

  public async request(op: string,a: number,b: number,c: number,d: number,data: Buffer): Promise<Buffer> {
    const handles=this.lib.refs, object=()=>this.get(a);
    const text=()=>object().toString() as string;
    const out=Buffer.alloc(8);
    switch (op) {
      case 'ref': return this.word(this.ref(object(),b));
      case 'delete': handles.delete(a); return out;
      case 'type': return this.word(handles.has(a)?handles.get(a).type:0);
      case 'same': return this.word(+(object()===this.get(b)));
      case 'push':
        if (a>65536) return this.word(-1);
        this.locals.push([]);
        return out;
      case 'pop': {
        const saved=object();
        if (this.locals.length<2) throw new Error('JNI frame underflow');
        this.pop();
        return this.word(this.ref(saved));
      }
      case 'class': return this.word(this.ref(object().getClass().getClassObject(this.thread)));
      case 'super': {
        const cls=object().$cls, parent=cls.getSuperClass();
        return this.word(!parent || cls.accessFlags.isInterface() ? 0 : this.ref(parent.getClassObject(this.thread)));
      }
      case 'instance': return this.word(+(!object() || object().getClass().isCastable(this.get(b).$cls)));
      case 'assignable': return this.word(+object().$cls.isCastable(this.get(b).$cls));
      case 'direct': {
        if (!this.lib.binding || data.length!==8 || a>0x7fffffff) return out;
        const type=await this.resolve('java/nio/DirectByteBuffer');
        if (!type) return null;
        let offset: number;
        try {
          const view=this.lib.binding.view(data,a);
          offset=this.thread.getJVM().getHeap().borrow(view,data);
        } catch (error) { return this.exception('OutOfMemoryError','JNI native buffer'); }
        const ctor=type.getConstructor(this.thread), buffer=new ctor(this.thread);
        return new Promise<Buffer>(resolve=>{
          buffer['<init>(JI)V'](this.thread,[Long.fromNumber(offset),null,a],(err: any)=>{
            this.thread.setStatus(ThreadStatus.ASYNC_WAITING);
            if (err) { this.pending=err; resolve(null); }
            else resolve(this.word(this.ref(buffer)));
          });
        });
      }
      case 'capacity': case 'address': {
        const buffer=object();
        const direct=this.thread.getBsCl().getLoadedClass('Lsun/nio/ch/DirectBuffer;');
        if (op==='capacity') out.fill(255);
        if (!this.lib.binding || !buffer) return out;
        const capacity=buffer['java/nio/Buffer/capacity'];
        if (!Number.isInteger(capacity) || capacity<0) return out;
        if (!direct || !buffer.getClass().isCastable(direct))
          return this.segmentBuffer(buffer,capacity,op,out);
        if (op==='capacity') return this.word(capacity);
        const offset=buffer['java/nio/Buffer/address'].toNumber();
        if (!Number.isSafeInteger(offset) || offset<=0) return out;
        const heap=this.thread.getJVM().getHeap();
        if (offset>=heap.size) return heap.borrowedPointer(offset) || out;
        const bytes=heap.get_buffer(offset,Math.max(1,capacity));
        return bytes.length>=Math.max(1,capacity) ? this.lib.binding.address(bytes) : out;
      }
      case 'define': {
        // Use the supplied loader's ordinary Java definition path, including
        // package checks, duplicate detection and exception delivery.
        const loader=object();
        if (!loader) return this.exception('SecurityException','JNI bootstrap definition is disabled');
        if (b<0 || b>data.length) throw new Error('Invalid JNI class data');
        const name=c ? util.initString(this.thread.getBsCl(),decode(data.slice(0,b)).replace(/\//g,'.')) : null;
        const size=data.length-b;
        const bytes=util.newArray<any>(this.thread,this.thread.getBsCl(),'[B',size);
        for (let i=0; i<size; i++) bytes.array[i]=data.readInt8(b+i);
        return new Promise<Buffer>(resolve => {
          loader['defineClass(Ljava/lang/String;[BII)Ljava/lang/Class;'](this.thread,[name,bytes,0,size],
            (err: any,result: any) => {
              this.thread.setStatus(ThreadStatus.ASYNC_WAITING);
              if (err) { this.pending=err; resolve(null); }
              else resolve(this.word(this.ref(result)));
            });
        });
      }
      case 'find': {
        const name=decode(data), loader=this.lib.loader;
        const cached=loader.getInitializedClass(this.thread,name[0]==='['?name:'L'+name+';');
        if (cached) return this.word(this.ref(cached.getClassObject(this.thread)));
        const cls=this.thread.getBsCl().getInitializedClass(this.thread,'Ljava/lang/Class;');
        const owner:any=(<any>cls).getConstructor(this.thread);
        const binary=util.initString(this.thread.getBsCl(),name.replace(/\//g,'.'));
        const result=await new Promise<any>(resolve=>{
          owner['java/lang/Class/forName(Ljava/lang/String;ZLjava/lang/ClassLoader;)Ljava/lang/Class;'](
            this.thread,[binary,1,loader.getLoaderObject()],(err: any,rv: any)=>{
              this.thread.setStatus(ThreadStatus.ASYNC_WAITING);
              if (err && err.getClass().getInternalName()!=='Ljava/lang/ClassNotFoundException;') this.pending=err;
              resolve(rv);
            });
        });
        if (this.pending) return null;
        if (!result) return this.exception('NoClassDefFoundError',name);
        return this.word(this.ref(result));
      }
      case 'throw': this.pending=object(); return out;
      case 'throwNew': return this.exception('',b?decode(data):null,object().$cls);
      case 'exception': return this.word(this.ref(this.pending));
      case 'check': return this.word(+(this.pending!==null));
      case 'describe':
        if (this.pending) console.error(this.pending.getClass().getInternalName(),String(this.pending['java/lang/Throwable/detailMessage']));
        this.pending=null;
        return out;
      case 'clear': this.pending=null; return out;
      case 'newUTF': case 'newString':
        return this.word(this.ref(util.initString(this.thread.getBsCl(),op==='newUTF'?decode(data):data.toString('utf16le'))));
      case 'length': return this.word(text().length);
      case 'utfLength': return this.word(modified(text()).length);
      case 'chars': return Buffer.from(text(),'utf16le');
      case 'utf': return modified(text());
      case 'utfRegion': case 'charRegion': {
        const s=text();
        if (b<0 || c<0 || b>s.length-c) return this.exception('StringIndexOutOfBoundsException','JNI string region');
        const part=s.substring(b,b+c);
        return op==='utfRegion'?modified(part):Buffer.from(part,'utf16le');
      }
      case 'newArray': case 'newObjects': {
        const objects=op==='newObjects', n=objects?b:a|0;
        const component=objects ? object().$cls.getInternalName() : String.fromCharCode(b);
        if (n<0) return this.exception('NegativeArraySizeException',String(n));
        if (n>LIMIT/(sizes[component]||8)) return this.exception('OutOfMemoryError','JNI array limit');
        const array=util.newArray<any>(this.thread,objects?object().$cls.getLoader():this.thread.getBsCl(),'['+component,n);
        if (objects && c) array.array.fill(this.get(c));
        return this.word(this.ref(array));
      }
      case 'arrayLength': return this.word(object().array.length);
      case 'getObject': case 'setObject': {
        const obj=object();
        if (b<0 || b>=obj.array.length) return this.exception('ArrayIndexOutOfBoundsException',String(b));
        if (op==='getObject') return this.word(this.ref(obj.array[b]));
        const value=this.get(c);
        if (value && !value.getClass().isCastable(obj.getClass().getComponentClass())) {
          return this.exception('ArrayStoreException',value.getClass().getInternalName());
        }
        obj.array[b]=value;
        return out;
      }
      case 'arrayBytes': case 'elements': case 'release': case 'read': case 'write': {
        const array=object(), values=array.array, type=array.getClass().getInternalName().slice(1), width=sizes[type];
        if (!width || d && type!==String.fromCharCode(d)) throw new Error('JNI array type mismatch');
        if (op==='arrayBytes') return this.word(values.length*width);
        if (op==='elements'||op==='release') c=values.length;
        if (b<0 || c<0 || b>values.length-c) return this.exception('ArrayIndexOutOfBoundsException',String(b));
        if (c*width>=LIMIT) return this.exception('OutOfMemoryError','JNI array limit');
        if (op==='read'||op==='elements') {
          const buf=Buffer.alloc(width*c);
          for (let i=0;i<c;i++) this.put(buf,width*i,type,values[b+i]);
          return buf;
        }
        if (data.length!==width*c) throw new Error('Invalid JNI transfer length');
        for (let i=0;i<c;i++) values[b+i]=this.read(data,width*i,type);
        return out;
      }
      case 'member': {
        const cls=object().$cls, split=data.indexOf(0);
        const name=decode(data.slice(0,split)), desc=decode(data.slice(split+1));
        const member=b>=2 ? cls.methodLookup(name+desc) : cls.fieldLookup(name,desc);
        if (!member || (b===4 ? !member.accessFlags.isNative() || !this.lib.allowed.has(identity(member)) ||
            member.cls.getLoader()!==this.lib.loader : member.isStatic!==!!(b&1))) {
          return this.exception(b>=2?'NoSuchMethodError':'NoSuchFieldError',name);
        }
        let index=this.lib.members.indexOf(member);
        if (index<0) index=this.lib.members.push(member)-1;
        if (b===4) this.lib.registered.set(member,index);
        return this.word(index);
      }
      case 'unregister':
        this.lib.registered.forEach((id,m)=>{ if (m.cls===object().$cls) this.lib.registered.delete(m); });
        return out;
      case 'enter': case 'exit': {
        if (!a) { await this.exception('NullPointerException','JNI monitor'); return this.word(-1); }
        const monitor=object().getMonitor(), attached=this.lib.attached.get(this.thread);
        if (op==='exit') {
          if (monitor.getOwner()!==this.thread) {
            await this.exception('IllegalMonitorStateException','JNI monitor');
            return this.word(-1);
          }
          monitor.exit(this.thread);
          if (attached) {
            const index=attached.monitors.lastIndexOf(monitor);
            if (index>=0) attached.monitors.splice(index,1);
          }
        } else {
          await new Promise<void>(resolve=>{
            const acquired=()=>{ this.thread.setStatus(ThreadStatus.ASYNC_WAITING); resolve(); };
            if (monitor.enter(this.thread,acquired)) resolve();
          });
          if (attached) attached.monitors.push(monitor);
        }
        return out;
      }
      case 'virtual': case 'module': {
        const target=object();
        const signature=op==='virtual'?'isVirtual()Z':'getModule()Ljava/lang/Module;';
        if (op==='virtual' && (!target || typeof target[signature]!=='function')) return out;
        return new Promise<Buffer>(resolve=>{
          target[signature](this.thread,[],(err: any,rv: any)=>{
            this.thread.setStatus(ThreadStatus.ASYNC_WAITING);
            if (err) { this.pending=err; resolve(null); return; }
            resolve(this.word(op==='virtual' ? rv : this.ref(rv)));
          });
        });
      }
      case 'reflect': {
        const member=this.lib.members[a];
        if (!member || member.isStatic!==!!b) throw new Error('Invalid reflected JNI member');
        return new Promise<Buffer>(resolve=>member.reflector(this.thread,(value: any)=>{
          this.thread.setStatus(ThreadStatus.ASYNC_WAITING);
          resolve(this.word(this.ref(value)));
        }));
      }
      case 'unreflect': {
        const value=object(), prefix=util.descriptor2typestr(value.getClass().getInternalName())+'/';
        const owner=value[prefix+'clazz'].$cls, index=value[prefix+'slot'];
        const member=b ? owner.getMethodFromSlot(index) : owner.getFieldFromSlot(index);
        let id=this.lib.members.indexOf(member);
        if (id<0) id=this.lib.members.push(member)-1;
        return b ? Buffer.concat([this.word(id).slice(0,4),modified(member.rawDescriptor)]) : this.word(id);
      }
      case 'alloc': {
        const ctor=object().$cls.getConstructor(this.thread);
        return this.word(this.ref(new ctor(this.thread)));
      }
      case 'call': return this.invoke(object(),this.lib.members[b],c,data);
      case 'getField': case 'setField': {
        const field=this.lib.members[b];
        const owner=field.isStatic?field.cls.getConstructor(this.thread):object();
        if (op==='getField') this.put(out,0,field.rawDescriptor,owner[field.fullName]);
        else owner[field.fullName]=this.read(data,0,field.rawDescriptor);
        return out;
      }
      default: throw new Error('Unknown JNI operation '+op);
    }
  }
}
