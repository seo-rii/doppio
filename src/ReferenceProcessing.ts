import type * as JVMTypes from '../includes/JVMTypes';
import type {JVMThread} from './threading';
import {ThreadStatus} from './enums';
import host from './global';

type Reference = JVMTypes.java_lang_ref_Reference;
type Target = JVMTypes.java_lang_Object;
type Queue = JVMTypes.java_lang_ref_ReferenceQueue;
type Link<T> = {deref(): T | undefined};
interface Slot {
  reference: Link<Reference>;
  target: Link<Target>;
  discovered: boolean;
}

const field = 'java/lang/ref/Reference/referent';
const processors = new WeakMap<object, ReferenceProcessing>();

// This is a per-VM retention budget, not an estimate of the Java heap.
// Bound unknown object graphs by entry count and typed-array roots by bytes.
// New large backing buffers add demand until the host collects them.
const maxSoftEntries = 2048;
const maxSoftBytes = 16 * 1024 * 1024;
const demandLimit = 32 * 1024 * 1024;

class SoftRetention {
  // Only a live wrapper protects a target. The recency list must never root
  // either one, even when a referent points back to its own wrapper.
  private retained = new WeakMap<Reference, Target>();
  private recency = new Map<Slot, number>();
  private bytes = 0;
  private demand = 0;
  private allocations: {register(buffer: object, bytes: number): void};

  constructor(Registry: any) {
    this.allocations = new Registry((bytes: number) => { this.demand -= bytes; });
  }

  public allocate(buffer: ArrayBuffer): void {
    this.allocations.register(buffer, buffer.byteLength);
    this.demand += buffer.byteLength;
    if (this.demand >= demandLimit) this.releaseAll();
  }

  public protect(slot: Slot, reference: Reference, target: Target): void {
    if (this.demand >= demandLimit) return;
    const array = (<any> target).array;
    const cost = ArrayBuffer.isView(array) ? array.byteLength : 0;
    const prior = this.recency.get(slot);
    if (prior !== undefined) {
      this.recency.delete(slot);
      this.bytes -= prior;
    }
    if (cost > maxSoftBytes) {
      this.retained.delete(reference);
      return;
    }
    while (this.recency.size >= maxSoftEntries || this.bytes + cost > maxSoftBytes) {
      this.release(this.recency.keys().next().value);
    }
    this.retained.set(reference, target);
    this.recency.set(slot, cost);
    this.bytes += cost;
  }

  public release(slot: Slot): void {
    const cost = this.recency.get(slot);
    if (cost === undefined) return;
    this.recency.delete(slot);
    this.bytes -= cost;
    const reference = slot.reference.deref();
    if (reference) this.retained.delete(reference);
  }

  public releaseAll(): void {
    // Drop only this VM's retention. The host still decides reachability;
    // neither demand nor an allocation failure is a queue notification.
    this.retained = new WeakMap<Reference, Target>();
    this.recency.clear();
    this.bytes = 0;
  }
}

/**
 * One registry per guest VM. Neither the registry holdings nor the pending
 * list retain a Reference or the referent. If the wrapper dies first, retire
 * its other registration without resurrecting it or delivering an event.
 */
export class ReferenceProcessing {
  private registry: {register(target: object, value: Slot, token: Slot): void;
    unregister(token: Slot): boolean};
  private pending = new Set<Slot>();
  private waiting: (reference: Reference) => void;
  private stopped = false;
  public bound = false;
  private soft: SoftRetention;
  private softSlots = new WeakMap<Reference, Slot>();

  constructor(private Weak: any, private Registry: any) {
    this.registry = new Registry((slot: Slot) => {
      if (this.stopped || !slot.target || slot.discovered) return;
      slot.discovered = true;
      this.soft?.release(slot);
      this.registry.unregister(slot);
      if (!slot.reference.deref()) {
        slot.target = null;
        return;
      }
      this.pending.add(slot);
      this.signal();
    });
  }

  public attach(reference: Reference, target: Target, queued: boolean, soft = false): void {
    if (this.stopped) return;
    const slot: Slot = {reference: new this.Weak(reference), target: new this.Weak(target), discovered: false};
    // Keep field get/put semantics for interpreted, JIT and reflective accesses.
    // No closure over the constructor argument containing the Java referent.
    this.install(reference, slot);
    if (soft) {
      if (!this.soft) this.soft = new SoftRetention(this.Registry);
      this.softSlots.set(reference, slot);
      this.soft.protect(slot, reference, target);
    }
    if (queued || soft) this.registry.register(reference, slot, slot);
    if (queued) this.registry.register(target, slot, slot);
  }

  public access(reference: Reference, target: Target): void {
    const slot = this.softSlots.get(reference);
    if (!this.stopped && slot && slot.target && !slot.discovered) this.soft.protect(slot, reference, target);
  }

  public allocate(buffer: ArrayBuffer): void {
    this.soft?.allocate(buffer);
  }

  public releaseSoft(): void {
    this.soft?.releaseAll();
  }

  private install(reference: Reference, slot: Slot): void {
    Object.defineProperty(reference, field, {
      configurable: true, enumerable: true,
      get: () => slot.target ? slot.target.deref() || null : null,
      set: (value: Target) => {
        if (this.registry) this.registry.unregister(slot);
        this.pending.delete(slot);
        if (this.soft) {
          this.soft.release(slot);
          const owner = slot.reference.deref();
          if (owner) this.softSlots.delete(owner);
        }
        slot.target = value === null ? null : new this.Weak(value);
      }
    });
  }

  public take(deliver: (reference: Reference) => void): void {
    if (this.stopped) return;
    if (this.waiting) throw new Error('Reference handler already waiting');
    this.waiting = deliver;
    this.signal();
  }

  private signal(): void {
    while (this.waiting && this.pending.size) {
      const slot = this.pending.values().next().value;
      this.pending.delete(slot);
      const reference = slot.reference.deref();
      if (!reference || !slot.target) continue;
      const deliver = this.waiting;
      this.waiting = null;
      deliver(reference);
    }
  }

  public stop(): void {
    this.stopped = true;
    this.waiting = null;
    this.pending.clear();
    this.releaseSoft();
    this.soft = null;
    // The registry and its held weak links can go away with this VM.
    this.registry = null;
  }
}

function processor(thread: JVMThread): ReferenceProcessing {
  const vm = thread.getJVM();
  let queue = processors.get(vm);
  if (!queue) {
    queue = new ReferenceProcessing(host.WeakRef, host.FinalizationRegistry);
    processors.set(vm, queue);
  }
  return queue;
}

/** Large typed arrays and VM allocation failures can withdraw soft protection
 * without creating a reference processor for VMs that have never needed one. */
export function noteArrayDemand(thread: JVMThread, buffer: ArrayBuffer): void {
  processors.get(thread.getJVM())?.allocate(buffer);
}

export function releaseSoftReferences(thread: JVMThread): void {
  processors.get(thread.getJVM())?.releaseSoft();
}

export function constructSoftReference(thread: JVMThread, reference: Reference, target: Target,
    queue: Queue = null): void {
  constructReference(thread, reference, target, queue, true);
}

export function readSoftReference(thread: JVMThread, reference: Reference): Target {
  const target = reference[field];
  if (target !== null) processors.get(thread.getJVM())?.access(reference, target);
  return target;
}

/** Retain the SDK Reference constructor's NULL sentinel and queue initialization.
 * Legacy sun.misc.Cleaner has a separate action owner and no queue delivery. */
export function constructReference(thread: JVMThread, reference: Reference, target: Target,
    queue: Queue = null, soft = false): void {
  thread.setStatus(ThreadStatus.ASYNC_WAITING);
  reference['java/lang/ref/Reference/<init>(Ljava/lang/Object;Ljava/lang/ref/ReferenceQueue;)V'](
    thread, [target, queue], error => {
      if (error) return thread.throwException(error);
      if (target !== null && typeof host.WeakRef === 'function' &&
          typeof host.FinalizationRegistry === 'function') {
        const work = processor(thread);
        const queued = queue !== null && reference.getClass().getInternalName() !== 'Lsun/misc/Cleaner;';
        work.attach(reference, target, queued, soft);
        if (queued && !work.bound) {
          thread.import('Ljava/lang/ref/DoppioReferenceHandler;', () => thread.asyncReturn());
          return;
        }
      }
      thread.asyncReturn();
    });
}

/** A real host use after all preceding guest operations. WeakRef keeps its
 * target alive through the end of this ECMAScript job. */
export function reachabilityFence(thread: JVMThread, target: Target): void {
  if (target !== null && typeof host.WeakRef === 'function') new host.WeakRef(target).deref();
}

export const referenceHandler = {
  'bind(Ljava/lang/Thread;)V': (thread: JVMThread, daemon: JVMTypes.java_lang_Thread) => {
    const work = processor(thread);
    daemon.$thread.cleanerQueue = work;
    work.bound = true;
  },
  'processNext()V': (thread: JVMThread) => {
    const work = processor(thread);
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    work.take(reference => {
      if (thread.cleanerQueue !== work || thread.getThreadPool().isHalted() ||
          thread.getStatus() !== ThreadStatus.ASYNC_WAITING) return;
      // Call the SDK implementation directly. Subclass overrides of enqueue
      // must not run in a host finalizer. Queue locking and wakeup stay in Java.
      reference['java/lang/ref/Reference/enqueue()Z'](thread, [], error => {
        if (error) thread.throwException(error);
        else thread.asyncReturn();
      });
    });
  }
};
