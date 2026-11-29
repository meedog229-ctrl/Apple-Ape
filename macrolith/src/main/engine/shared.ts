import { INPUT_SLOT_COUNT, KEY_BY_ID, MOUSE_BY_ID, type MouseButton } from '../../shared/keys';

/** How long after injection a matching hook event is still attributed to us. */
const INJECT_WINDOW_MS = 250;

/**
 * State shared between the main thread (global hook) and playback workers.
 *
 *  - injectCount/injectAt: worker increments a per-key counter just before SendInput; when the
 *    hook sees that key it consumes the counter and treats the event as synthetic. This keeps
 *    macros from triggering hotkeys or being re-recorded, without relying on OS-specific flags.
 *  - held: physical key state maintained by the hook, read by "Key Held" conditions.
 */
export class SharedInputState {
  readonly injectCount: Int32Array;
  readonly injectAt: Int32Array;
  readonly held: Int32Array;

  private constructor(private bufs: { count: SharedArrayBuffer; at: SharedArrayBuffer; held: SharedArrayBuffer; epoch: number }) {
    this.injectCount = new Int32Array(bufs.count);
    this.injectAt = new Int32Array(bufs.at);
    this.held = new Int32Array(bufs.held);
  }

  static create(): SharedInputState {
    const mk = () => new SharedArrayBuffer(INPUT_SLOT_COUNT * 4);
    return new SharedInputState({ count: mk(), at: mk(), held: mk(), epoch: Date.now() });
  }

  static from(t: ReturnType<SharedInputState['transfer']>): SharedInputState {
    return new SharedInputState(t);
  }

  transfer() {
    return this.bufs;
  }

  private stamp(): number {
    return (Date.now() - this.bufs.epoch) | 0;
  }

  markInjected(slot: number) {
    Atomics.store(this.injectAt, slot, this.stamp());
    Atomics.add(this.injectCount, slot, 1);
  }

  /** Called by the hook for every event. Returns true if the event was produced by playback. */
  consumeInjected(slot: number): boolean {
    if (Atomics.load(this.injectCount, slot) <= 0) return false;
    if (this.stamp() - Atomics.load(this.injectAt, slot) > INJECT_WINDOW_MS) {
      Atomics.store(this.injectCount, slot, 0); // stale (event never reached the hook)
      return false;
    }
    Atomics.sub(this.injectCount, slot, 1);
    return true;
  }

  setHeld(slot: number, down: boolean) {
    Atomics.store(this.held, slot, down ? 1 : 0);
  }

  isHeld(id: string): boolean {
    const slot = KEY_BY_ID.get(id)?.slot ?? MOUSE_BY_ID.get(id as MouseButton)?.slot;
    return slot !== undefined && Atomics.load(this.held, slot) === 1;
  }
}
