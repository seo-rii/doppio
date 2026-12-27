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

  constructor(private Weak: any, Registry: any) {
    this.registry = new Registry((slot: Slot) => {
      if (this.stopped || !slot.target || slot.discovered) return;
      slot.discovered = true;
      this.registry.unregister(slot);
      if (!slot.reference.deref()) {
        slot.target = null;
        return;
      }
      this.pending.add(slot);
      this.signal();
    });
  }

  public attach(reference: Reference, target: Target, queued: boolean): void {
    const slot: Slot = {reference: new this.Weak(reference), target: new this.Weak(target), discovered: false};
    // Keep field get/put semantics for interpreted, JIT and reflective accesses.
    // No closure over the constructor argument containing the Java referent.
    this.install(reference, slot);
    if (queued) {
      this.registry.register(reference, slot, slot);
      this.registry.register(target, slot, slot);
    }
  }

  private install(reference: Reference, slot: Slot): void {
    Object.defineProperty(reference, field, {
      configurable: true, enumerable: true,
      get: () => slot.target ? slot.target.deref() || null : null,
      set: (value: Target) => {
        if (this.registry) this.registry.unregister(slot);
        this.pending.delete(slot);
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

/** Retain the SDK Reference constructor's NULL sentinel and queue initialization.
 * Only WeakReference and PhantomReference call this bridge, never SoftReference.
 * Legacy sun.misc.Cleaner has a separate action owner and no queue delivery. */
export function constructReference(thread: JVMThread, reference: Reference, target: Target,
    queue: Queue = null): void {
  thread.setStatus(ThreadStatus.ASYNC_WAITING);
  reference['java/lang/ref/Reference/<init>(Ljava/lang/Object;Ljava/lang/ref/ReferenceQueue;)V'](
    thread, [target, queue], error => {
      if (error) return thread.throwException(error);
      if (target !== null && typeof host.WeakRef === 'function' &&
          typeof host.FinalizationRegistry === 'function') {
        const work = processor(thread);
        const queued = queue !== null && reference.getClass().getInternalName() !== 'Lsun/misc/Cleaner;';
        work.attach(reference, target, queued);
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
