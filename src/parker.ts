import {ThreadStatus} from './enums';
import {JVMThread} from './threading';
import assert from './assert';
import gLong from './gLong';
import scheduleThreadTimeout from './ThreadTimer';

interface ParkWait {
  resume: () => void;
  onCancel?: () => void;
  cancelTimer?: () => void;
}

/** A permit is a single bit. A suspended frame has a distinct, revocable registration. */
export default class Parker {
  private permits: { [ref: number]: boolean } = {};
  private waits: { [ref: number]: ParkWait } = {};

  public park(thread: JVMThread, cb: () => void, onCancel?: () => void, delay?: gLong): void {
    const ref = thread.getRef();
    assert(!this.waits[ref] && thread.getStatus() !== ThreadStatus.PARKED, 'Thread is already parked');
    if (this.permits[ref] || thread.isInterrupted() || (delay && !delay.greaterThan(gLong.ZERO))) {
      // The normal native return path will complete this frame synchronously.
      delete this.permits[ref];
      if (onCancel) onCancel();
      return;
    }
    const wait: ParkWait = {resume: cb, onCancel};
    this.waits[ref] = wait;
    if (delay) {
      wait.cancelTimer = scheduleThreadTimeout(() => {
        if (this.waits[ref] === wait) this.completelyUnpark(thread);
      }, delay);
    }
    thread.setStatus(ThreadStatus.PARKED);
  }

  public unpark(thread: JVMThread): void {
    if (thread.getStatus() === ThreadStatus.NEW || thread.getStatus() === ThreadStatus.TERMINATED) return;
    if (this.isParked(thread)) this.completelyUnpark(thread);
    else this.permits[thread.getRef()] = true;
  }

  /** Timeout and interruption wake only a current wait, never grant a future permit. */
  public completelyUnpark(thread: JVMThread): void {
    const ref = thread.getRef(), wait = this.waits[ref];
    if (!wait) return;
    delete this.waits[ref];
    if (wait.cancelTimer) wait.cancelTimer();
    if (thread.getStatus() === ThreadStatus.PARKED) {
      thread.setStatus(ThreadStatus.ASYNC_WAITING);
      wait.resume();
    } else if (wait.onCancel) wait.onCancel();
  }

  /** Halt and thread exit drop the permit and registration without scheduling a return. */
  public cancel(thread: JVMThread): void {
    const ref = thread.getRef(), wait = this.waits[ref];
    delete this.permits[ref];
    delete this.waits[ref];
    if (wait) {
      if (wait.cancelTimer) wait.cancelTimer();
      if (wait.onCancel) wait.onCancel();
    }
  }

  public isTimedPark(thread: JVMThread): boolean {
    const wait = this.waits[thread.getRef()];
    return !!(wait && wait.cancelTimer);
  }

  public isParked(thread: JVMThread): boolean {
    return !!this.waits[thread.getRef()];
  }
}
