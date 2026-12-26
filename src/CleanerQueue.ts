/**
 * One registry per Cleaner. Holdings are tickets, never the Java referents.
 * Host callbacks may resume the waiting daemon, but only guest code runs
 * actions and arbitrates claims against an explicit clean().
 */
export default class CleanerQueue<T extends object> {
  private registry: {register(target: object, value: T | null, token: object): void;
    unregister(token: object): boolean};
  private registrations = new Set<T>();
  private pending = new Set<T>();
  private ownerGone = false;
  private stopped = false;
  private waiter: (value: T) => void = null;

  constructor(owner: object, Registry: any) {
    this.registry = new Registry((ticket: T) => {
      if (this.stopped) return;
      if (ticket === null) this.ownerGone = true;
      else if (this.registrations.has(ticket)) this.pending.add(ticket);
      this.signal();
    });
    this.registry.register(owner, null, this);
  }

  public track(target: object, ticket: T): void {
    if (this.stopped) throw new Error('Cleaner worker no longer active');
    this.registry.register(target, ticket, ticket);
    this.registrations.add(ticket);
  }

  public retire(ticket: T): void {
    if (!this.registrations.delete(ticket)) return;
    this.registry.unregister(ticket);
    this.pending.delete(ticket);
    this.signal();
  }

  /** A null result ends the worker. Undefined asks it to suspend. */
  public poll(): T | null | undefined {
    const first = this.pending.values().next();
    if (!first.done) {
      const ticket = first.value;
      this.retire(ticket);
      return ticket;
    }
    if (this.stopped || (this.ownerGone && this.registrations.size === 0)) return null;
    return undefined;
  }

  public suspend(wake: (ticket: T) => void): void {
    if (this.waiter) throw new Error('Cleaner already has a waiting worker');
    this.waiter = wake;
    this.signal();
  }

  private signal(): void {
    if (!this.waiter || this.stopped) return;
    const wake = this.waiter;
    this.waiter = null;
    const ticket = this.poll();
    if (ticket === undefined) this.waiter = wake;
    else wake(ticket);
  }

  public stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.waiter = null;
    this.registry.unregister(this);
    this.registrations.forEach(token => this.registry.unregister(token));
    this.registrations.clear();
    this.pending.clear();
  }
}
