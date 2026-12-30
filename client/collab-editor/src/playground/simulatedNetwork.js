/**
 * A network you can make as bad as you like. Every message handed to `send` is delayed, lost, duplicated or overtaken
 * according to the current conditions. Timers and randomness are injected, so tests run it deterministically.
 *
 * Honest note: a real browser WebSocket keeps messages in order and does not lose or duplicate them silently. This
 * simulator is deliberately harsher than that, to show that the sync engine copes with any network, not only a good one.
 */
export const DEFAULT_CONDITIONS = {
  latencyMs: 0,
  jitterMs: 0,
  dropPercent: 0,
  duplicatePercent: 0,
  reorder: false,
};

/** Ready-made conditions for the buttons. */
export const PRESETS = [
  {
    id: "perfect",
    label: "Perfect",
    conditions: { ...DEFAULT_CONDITIONS },
  },
  {
    id: "slow",
    label: "Slow (1 s)",
    conditions: { ...DEFAULT_CONDITIONS, latencyMs: 1000, jitterMs: 200 },
  },
  {
    id: "flaky",
    label: "Flaky wifi",
    conditions: {
      latencyMs: 400,
      jitterMs: 400,
      dropPercent: 25,
      duplicatePercent: 15,
      reorder: true,
    },
  },
  {
    id: "chaos",
    label: "Chaos",
    conditions: {
      latencyMs: 900,
      jitterMs: 900,
      dropPercent: 45,
      duplicatePercent: 40,
      reorder: true,
    },
  },
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, Number(value) || 0));

/** Keeps every setting inside the range the sliders allow, whatever is passed in. */
export function normalizeConditions(input) {
  return {
    latencyMs: clamp(input.latencyMs, 0, 3000),
    jitterMs: clamp(input.jitterMs, 0, 3000),
    dropPercent: clamp(input.dropPercent, 0, 90),
    duplicatePercent: clamp(input.duplicatePercent, 0, 90),
    reorder: Boolean(input.reorder),
  };
}

export class SimulatedNetwork {
  #random;
  #schedule;
  #cancel;
  #onEvent;
  #timers = new Set();
  #conditions = { ...DEFAULT_CONDITIONS };

  constructor({
    random = Math.random,
    schedule = (fn, ms) => setTimeout(fn, ms),
    cancel = (id) => clearTimeout(id),
    onEvent = () => {},
  } = {}) {
    this.#random = random;
    this.#schedule = schedule;
    this.#cancel = cancel;
    this.#onEvent = onEvent;
  }

  get conditions() {
    return { ...this.#conditions };
  }

  setConditions(next) {
    this.#conditions = normalizeConditions({ ...this.#conditions, ...next });
  }

  /** Messages that have been sent and not yet delivered or lost. */
  get inFlight() {
    return this.#timers.size;
  }

  /**
   * Sends one message. `deliver()` is called once per copy that arrives (so zero, one or two times).
   * `describe` is what the debug log says about it.
   */
  send(describe, deliver) {
    const c = this.#conditions;
    if (this.#random() * 100 < c.dropPercent) {
      this.#onEvent({ kind: "dropped", ...describe });
      return;
    }
    const copies = this.#random() * 100 < c.duplicatePercent ? 2 : 1;
    if (copies === 2) this.#onEvent({ kind: "duplicated", ...describe });
    for (let copy = 0; copy < copies; copy++) {
      const base = c.latencyMs + this.#random() * c.jitterMs;
      // Reordering: an extra random delay, large enough that a later message can overtake this one.
      const extra = c.reorder ? this.#random() * Math.max(c.latencyMs, 200) * 1.5 : 0;
      const delayMs = Math.round(base + extra);
      const timer = this.#schedule(() => {
        this.#timers.delete(timer);
        deliver(copy);
      }, delayMs);
      this.#timers.add(timer);
      this.#onEvent({ kind: "sent", delayMs, copy, ...describe });
    }
  }

  /** Forgets every message still on its way (used when the playground is reset). */
  clear() {
    for (const timer of this.#timers) this.#cancel(timer);
    this.#timers.clear();
  }
}
