import * as util from './util';
import type {JVMThread} from './threading';
import Long from './gLong';
import {ThreadStatus} from './enums';

const invalid='Ljava/lang/IllegalArgumentException;';
const closed='Ljava/lang/IllegalStateException;';
const segment='java/lang/foreign/DoppioSegment/';
const fn='java/lang/foreign/DoppioLinker$Function/';

interface Shape {
  text: string;
  result: string;
  arguments: string[];
}
interface Call {
  thread: JVMThread;
  shape: Shape;
  state: {[i:number]:number};
  views: any[];
  output: Buffer;
  records: {source:Buffer; bytes:Buffer; offsets:number[]; pointers:Buffer[]}[];
  arrays: Map<Long[],{bytes:Buffer; initial?: Long[]}>;
  pointers: {base:Long; index:number; size:number}[];
  data: Buffer;
  error?: any;
  invalidPointer?: boolean;
}

/** Parse only the host registration. Parentheses declare synchronous
 * callbacks. The Java descriptor represents such an argument as ADDRESS. */
function parse(text: string): Shape {
  const bad=()=>new TypeError('Invalid native ABI signature');
  if (text.length>512) throw bad();
  let i=0;
  function type(depth: number): string {
    const start=i, ch=text[i++];
    if (!ch || depth>16) throw bad();
    if ('ZBCSIJFD'.indexOf(ch)>=0 || ch==='P' || (!start && ch==='V')) return ch;
    if (ch==='(' && !depth && start) {
      const end=text.indexOf(')',i);
      const callback=text.slice(i,end);
      if (end<0 || /[(:]/.test(callback)) throw bad();
      parse(callback);
      i=end+1;
    } else if (ch==='{') {
      let count=0;
      while (text[i]!=='}') { type(depth+1); count++; }
      i++;
      if (count<1 || count>256) throw bad();
    } else throw bad();
    return text.slice(start,i);
  }
  const result=type(0), args:string[]=[];
  let variadic=false;
  while (i<text.length) {
    if (text[i]===':') {
      if (variadic) throw bad();
      variadic=true;
      i++;
      continue;
    }
    const arg=type(0);
    if (variadic && 'ZBCSF'.indexOf(arg)>=0) throw bad();
    args.push(arg);
  }
  if (args.length>32) throw bad();
  return {text,result,arguments:args};
}
// Natural Linux LP64 layout. Only parse the validated host registration.
// Relocate pointer members in private copies, never in guest-visible bytes.
function recordShape(kind:string):{size:number; offsets:number[]} {
  const align=(n:number,a:number)=>Math.ceil(n/a)*a;
  const widths:{[key:string]:number}={Z:1,B:1,S:2,C:2,I:4,F:4,J:8,D:8,P:8};
  let i=0;
  function layout():{size:number; alignment:number; offsets:number[]} {
    const type=kind[i++];
    if (type!=='{') return {size:widths[type],alignment:widths[type],offsets:type==='P'?[0]:[]};
    let size=0, alignment=1;
    const offsets:number[]=[];
    while (kind[i]!=='}') {
      const field=layout();
      size=align(size,field.alignment);
      for (const slot of field.offsets) offsets.push(size+slot);
      size+=field.size;
      alignment=Math.max(alignment,field.alignment);
    }
    i++;
    return {size:align(size,alignment),alignment,offsets};
  }
  return layout();
}
function read(bytes:Buffer, offset=0): Long {
  return Long.fromBits(bytes.readInt32LE(offset),bytes.readInt32LE(offset+4));
}
function put(bytes:Buffer, offset:number, value:Long): void {
  bytes.writeInt32LE(value.getLowBits(),offset);
  bytes.writeInt32LE(value.getHighBits(),offset+4);
}

export class NativeLibrary {
  public symbols=new Map<string,string>();
  private exports: Shape[]=[];
  private socket:any;
  private opened=false;
  private binding:any;
  private tokens=new Set<object>();
  private opening:JVMThread[]=[];
  private active:Call[]=[];
  private queue:Call[]=[];
  private bytes=Buffer.alloc(0);

  constructor(public name:string, public path:string, private addon:string, symbols:Map<string,string>) {
    symbols.forEach((value,key)=>{
      this.exports.push(parse(value));
      this.symbols.set(key,value.replace(/\([^)]*\)/g,'P'));
    });
  }

  public open(thread:JVMThread, token:object): void {
    this.tokens.add(token);
    if (this.opened) return;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    this.opening.push(thread);
    if (this.socket) return;
    try {
      const host=<any>process;
      if (host.platform!=='linux' || typeof host.getBuiltinModule!=='function') return this.fail();
      this.binding=host.getBuiltinModule('node:module').createRequire(this.addon)(this.addon);
      const fd=this.binding.openForeign(this.path,24,()=>{});
      const Socket=host.getBuiltinModule('node:net').Socket;
      const socket=this.socket=new Socket({fd,readable:true,writable:true});
      const failure=()=>{ if (this.socket===socket) this.fail(); };
      socket.on('close',failure);
      socket.on('error',failure);
      socket.on('data',(data:Buffer)=>{
        if (this.socket!==socket) return;
        try { this.receive(data); } catch (err) { failure(); }
      });
      let body='', i=0;
      this.symbols.forEach((_,key)=>body+=key+'\0'+this.exports[i++].text+'\0');
      this.send('B',Buffer.from(body));
    } catch (err) { this.fail(); }
  }

  private send(tag:string, data=Buffer.alloc(0)): void {
    const head=Buffer.alloc(5);
    head.writeUInt32LE(1+data.length,0);
    head[4]=tag.charCodeAt(0);
    this.socket.write(Buffer.concat([head,data]));
  }

  public call(thread:JVMThread,name:string,words:Long[],state:Call['state'],views:any[]=[],memory?:(segment:any)=>Buffer): void {
    if (!this.opened) return thread.throwNewException(closed,'Native library unavailable');
    const index=Array.from(this.symbols.keys()).indexOf(name), shape=this.exports[index];
    if (!shape || !words || words.length!==shape.arguments.length)
      return thread.throwNewException(invalid,'Invalid native call');
    const data=Buffer.alloc(4+12*words.length);
    data.writeUInt32LE(index,0);
    const call:Call={thread,shape,state,views,output:null,pointers:[],records:[],data,arrays:new Map()};
    const storage=(view:any):Buffer=>{
      const owner=view[segment+'region'], array=owner['java/lang/foreign/DoppioRegion/array'];
      if (!array) return memory(view);
      const data=array.array, start=view[segment+'start'], length=view[segment+'length'];
      const width=owner['java/lang/foreign/DoppioRegion/width'];
      if (start<0 || length<0 || length>data.length*width-start) throw new Error('Array bounds');
      if (ArrayBuffer.isView(data) && start+length<=data.byteLength)
        return Buffer.from(data.buffer,data.byteOffset+start,length);
      // The VM represents Java longs as two-word objects. Share one native
      // mirror per array during a call, preserving overlapping slice aliases.
      if (array.getClass().getInternalName()!=='[J') throw new Error('Expected primitive storage');
      if (!call.arrays.has(data)) call.arrays.set(data,{bytes:Buffer.alloc(data.length*8)});
      return call.arrays.get(data).bytes.slice(start,start+length);
    };
    try {
      if (shape.result[0]==='{') {
        call.output=storage(views[0]);
        if (!call.output) throw new Error('Missing return storage');
      }
      let next=words.length+1;
      for (let i=0;i<words.length;i++) {
        const kind=shape.arguments[i], view=views[i+1], pos=4+12*i;
        if (kind[0]==='(') {
          const callback=view[segment+'function'];
          if (!callback || !callback[fn+'target'] || callback[fn+'signature'].toString()!==kind.slice(1,-1))
            throw new Error('Incompatible callback signature');
        } else if (kind==='P' || kind[0]==='{') {
          let bytes=storage(view);
          if (!bytes && kind==='P') continue;
          if (!bytes || !bytes.length) throw new Error('Expected an accessible segment');
          if (kind[0]==='{' && kind.includes('P')) {
            const record=recordShape(kind);
            if (bytes.length<record.size) throw new Error('Truncated structure');
            const source=bytes, pointers:Buffer[]=[];
            bytes=Buffer.alloc(record.size);
            call.records.push({source,bytes,offsets:record.offsets,pointers});
            for (const slot of record.offsets) {
              const index=next++;
              const target=storage(views[index]);
              if (!target) pointers.push(Buffer.alloc(8));
              else {
                if (!target.length) throw new Error('Untracked pointer member');
                const address=this.binding.address(target);
                pointers.push(address);
                call.pointers.push({index,base:read(address),size:target.length});
              }
            }
          }
          const pointer=this.binding.address(bytes);
          pointer.copy(data,pos);
          data.writeUInt32LE(bytes.length,pos+8);
          if (kind==='P') call.pointers.push({index:i+1,base:read(pointer),size:bytes.length});
        } else put(data,pos,words[i]);
      }
    } catch (err) { return thread.throwNewException(invalid,String(err)); }
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    const top=this.active[this.active.length-1];
    if (top && top.thread!==thread) this.queue.push(call);
    else this.submit(call);
  }
  private submit(call:Call):void {
    call.arrays.forEach((mirror,array)=>{
      mirror.initial=array.slice();
      for (let i=0;i<array.length;i++) put(mirror.bytes,i*8,array[i]);
    });
    for (const record of call.records) {
      record.source.copy(record.bytes,0,0,record.bytes.length);
      record.offsets.forEach((slot,i)=>record.pointers[i].copy(record.bytes,slot));
    }
    this.active.push(call);
    this.send('F',call.data);
  }
  private receive(data:Buffer):void {
    this.bytes=Buffer.concat([this.bytes,data]);
    while (this.bytes.length>=40) {
      const packet=this.bytes, length=packet.readUInt32LE(0);
      if (length>32*1024*1024) return this.fail();
      if (packet.length<40+length) return;
      const result=packet.slice(40,40+length);
      this.bytes=packet.slice(40+length);
      const op=packet.toString('ascii',20,40).split('\0')[0];
      if (op==='upcall') {
        this.callback(packet.readUInt32LE(4),packet.readUInt32LE(8),result);
        continue;
      }
      if (op!=='done' || packet.readUInt32LE(4)!==0) return this.fail();
      if (!this.opened) {
        this.opened=true;
        for (const thread of this.opening.splice(0)) thread.asyncReturn();
        continue;
      }
      const call=this.active.pop();
      if (call.state) call.state[0]=packet.readInt32LE(8);
      if (call.output && call.shape.result.includes('P')) {
        if (!this.relocateRecord(call,call.shape.result,result,false)) call.invalidPointer=true;
      }
      if (call.output && !call.error && !call.invalidPointer && result.length<=call.output.length) result.copy(call.output);
      call.arrays.forEach((mirror,array)=>{
        // Keep concurrent writes to unrelated elements, including those
        // outside a slice or used solely as a by-value argument.
        for (let i=0;i<array.length;i++) {
          const updated=read(mirror.bytes,i*8);
          if (!updated.equals(mirror.initial[i])) array[i]=updated;
        }
      });
      if (call.error) call.thread.throwException(call.error);
      else if (call.invalidPointer) call.thread.throwNewException(invalid,'Untracked native pointer');
      else this.complete(call,result);
      if (!this.active.length && this.queue.length) this.submit(this.queue.shift());
    }
  }
  private encodePointer(call:Call,pointer:Long):Long {
    if (pointer.isZero()) return Long.ZERO;
    // Prefer a view that contains the address over a one-past-the-end pointer.
    let best:Long=null, remaining=-1;
    for (const p of call.pointers) {
      const delta=pointer.subtract(p.base);
      if (delta.isNegative() || delta.toNumber()>p.size) continue;
      const available=p.size-delta.toNumber();
      if (available>remaining) {
        best=Long.fromBits(delta.getLowBits(),p.index);
        remaining=available;
      }
    }
    return best;
  }
  private decodePointer(call:Call,word:Long):Long {
    if (word.isZero()) return Long.ZERO;
    const p=call.pointers.find(entry=>entry.index===word.getHighBits());
    const delta=word.getLowBits()>>>0;
    return p && delta<=p.size ? p.base.add(Long.fromNumber(delta)) : null;
  }
  // Translate in transport storage only. Discard the entire record if
  // even one field cannot be related to storage held by this call.
  private relocateRecord(call:Call,kind:string,bytes:Buffer,toNative:boolean):boolean {
    const record=recordShape(kind);
    if (record.size!==bytes.length) return false;
    for (const slot of record.offsets) {
      const raw=read(bytes,slot);
      const value=toNative ? this.decodePointer(call,raw) : this.encodePointer(call,raw);
      if (!value) return false;
      put(bytes,slot,value);
    }
    return true;
  }
  private complete(call:Call,result:Buffer):void {
    let value=Long.ZERO;
    if (call.output) {
      if (result.length>call.output.length) return call.thread.throwNewException(invalid,'Struct return size mismatch');
    } else if (call.shape.result==='P') {
      // A returned pointer may only refer back into a live input segment.
      // Transport a view index and relative offset instead of a host address.
      value=this.encodePointer(call,read(result));
      if (!value) return call.thread.throwNewException(invalid,'Untracked pointer result');
    } else value=read(result);
    call.thread.asyncReturn(value,null);
  }
  private callback(index:number,outputSize:number,body:Buffer):void {
    const call=this.active[this.active.length-1], socket=this.socket;
    const words: Long[]=[];
    const signature=parse(call.shape.arguments[index].slice(1,-1));
    const offset=signature.arguments.length*8;
    if (offset>body.length || outputSize>32*1024*1024 ||
        !!outputSize!==(signature.result[0]==='{')) return this.fail();
    const reject=()=>{
      call.invalidPointer=true;
      this.send('=',Buffer.alloc(outputSize||8));
    };
    let length=offset;
    for (let i=0;i<signature.arguments.length;i++) {
      const raw=read(body,i*8);
      const kind=signature.arguments[i];
      if (kind[0]==='{') {
        const end=length+raw.toNumber();
        if (end<length || end>body.length) return this.fail();
        if (!this.relocateRecord(call,kind,body.slice(length,end),false)) return reject();
        length=end;
      }
      const word=kind==='P'?this.encodePointer(call,raw):raw;
      if (!word) return reject();
      words.push(word);
    }
    if (length!==body.length) return this.fail();
    const records=util.newArray<number>(call.thread,call.thread.getBsCl(),'[B',length-offset);
    for (let i=offset;i<length;i++) records.array[i-offset]=body.readInt8(i);
    const output=util.newArray<number>(call.thread,call.thread.getBsCl(),'[B',outputSize);
    // Only genuine pointer arguments are eligible for a callback result.
    // A by-value argument may alias the same region as a pointer.
    const exposed=new Array(call.views.length).fill(null);
    for (const p of call.pointers) exposed[p.index]=call.views[p.index];
    const segments=util.newArrayFromData<any>(call.thread,call.thread.getBsCl(),
      '[Ljava/lang/foreign/MemorySegment;',exposed);
    const values=util.newArrayFromData<any>(call.thread,call.thread.getBsCl(),'[J',words);
    call.views[index+1]['nativeCallback([J[Ljava/lang/foreign/MemorySegment;[B[B)J'](
      call.thread,[values,segments,records,output],(err:any,result:Long)=>{
      if (this.socket!==socket) return;
      call.thread.setStatus(ThreadStatus.ASYNC_WAITING);
      const reply=Buffer.alloc(outputSize||8);
      if (err) call.error=err;
      else if (outputSize) {
        const bytes=Buffer.from(output.array as any);
        if (!this.relocateRecord(call,signature.result,bytes,true)) return reject();
        return this.send('=',bytes);
      } else if (signature.result==='P') {
        const pointer=this.decodePointer(call,result);
        if (!pointer) return reject();
        put(reply,0,pointer);
      } else put(reply,0,result);
      this.send('=',reply);
    });
  }
  public release(token:object):void {
    if (this.tokens.delete(token) && this.tokens.size===0) this.stop();
  }
  private fail():void {
    const waiting=this.opening.splice(0);
    const pending=this.active.concat(this.queue);
    this.stop();
    for (const t of waiting) t.throwNewException(invalid,'Failed to load native symbols');
    const seen=new Set<JVMThread>();
    for (const call of pending) if (!seen.has(call.thread)) {
      seen.add(call.thread);
      call.thread.throwNewException(closed,'Native library stopped');
    }
  }
  public stop():void {
    if (this.socket) {
      if (this.active.length || !this.opened) this.socket.destroy();
      else this.socket.end(Buffer.from([1,0,0,0,81]));
    }
    this.socket=null;
    this.binding=null;
    this.tokens.clear();
    this.active=[];
    this.queue=[];
    this.opening=[];
    this.opened=false;
    this.bytes=Buffer.alloc(0);
  }
}
