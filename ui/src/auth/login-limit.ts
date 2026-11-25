// In-memory brake on failed sign-ins, per username (lower case). Five failures within 10 minutes lock the name for
// 60 seconds; the lock also refuses the right password. Unknown names are counted too, so the lock does not show
// which accounts exist. State lives in the process, so a restart clears it.
const MAX_FAILURES = 5;
const WINDOW_MS = 10 * 60 * 1000;
const LOCK_MS = 60 * 1000;
const PRUNE_ABOVE = 1000;

export class LoginLimiter {
  private readonly failures = new Map<string, number[]>(); // times (ms) of recent failures
  private readonly lockedUntil = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  isLocked(key: string): boolean {
    const until = this.lockedUntil.get(key);
    if (until === undefined) return false;
    if (until > this.now()) return true;
    this.lockedUntil.delete(key);
    return false;
  }

  recordFailure(key: string): void {
    const now = this.now();
    const recent = (this.failures.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
    recent.push(now);
    if (recent.length >= MAX_FAILURES) {
      this.failures.delete(key);
      this.lockedUntil.set(key, now + LOCK_MS);
    } else {
      this.failures.set(key, recent);
    }
    if (this.failures.size > PRUNE_ABOVE) this.prune(now);
  }

  recordSuccess(key: string): void {
    this.failures.delete(key);
    this.lockedUntil.delete(key);
  }

  private prune(now: number): void {
    for (const [key, times] of this.failures) {
      if (times.every((t) => now - t >= WINDOW_MS)) this.failures.delete(key);
    }
  }
}
