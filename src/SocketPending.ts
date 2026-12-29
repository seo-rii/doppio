import type {JVMThread} from './threading';
import {ThreadStatus} from './enums';

/** One pending native call. A halted thread drops the token before aborting. */
export class SocketPending {
  private timer: ReturnType<typeof setTimeout>;
  private abort: () => void;

  constructor(private thread: JVMThread, socket: {close(): void}, timeout = 0, expire?: () => void) {
    this.abort = () => socket.close();
    thread.abortHostRequest = this.abort;
    thread.setStatus(ThreadStatus.ASYNC_WAITING);
    if (timeout > 0) this.timer = setTimeout(expire, timeout);
  }

  public finish(value?: number, error?: string, message?: string, halt = false): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.thread.abortHostRequest !== this.abort) return;
    this.thread.abortHostRequest = null;
    if (halt || this.thread.getStatus() !== ThreadStatus.ASYNC_WAITING) return;
    if (error) this.thread.throwNewException(error, message);
    else if (value === undefined) this.thread.asyncReturn();
    else this.thread.asyncReturn(value);
  }
}
