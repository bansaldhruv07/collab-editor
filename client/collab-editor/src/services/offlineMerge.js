import { changeBetween, toDelta } from "@converge/sync-engine";

/** Below this length, "most of it was deleted" says little: a few words can be most of a short note. */
const REWRITTEN_MIN_LENGTH = 200;

const deletedLength = (change) => change.ops.reduce((sum, op) => sum + (op.delete ?? 0), 0);

/**
 * Puts unsent work back into a document that may have moved on.
 *
 * A record holds the document as the server had it (`base`), the same with the edit then in flight (`sent`), and what
 * the person saw (`mine`). `applied` is the number of the last edit the server took from that tab, which says how much
 * of the record arrived, even if the record was written a moment before the tab closed. `current` is the document now.
 *
 * Returns one of:
 *   { kind: "nothing" }          it had all arrived
 *   { kind: "change", change }   apply `change` to `current`
 *   { kind: "cannot" }           merging would not be trustworthy; offer the work as a copy instead
 */
export function mergeDraft(draft, applied, current) {
  const { seq, waiting } = draft;
  // Something later than the edit in flight arrived, so the typing waiting behind it had been sent too.
  if (applied > seq && applied >= seq + waiting) return { kind: "nothing" };
  // Only some of the pieces of one very large paste arrived: no way to tell which.
  if (applied > seq) return { kind: "cannot" };

  const from = toDelta(applied === seq ? draft.sent : draft.base);
  const mine = changeBetween(from, toDelta(draft.mine));
  if (mine.ops.length === 0) return { kind: "nothing" };
  const theirs = changeBetween(from, toDelta(current));
  if (from.length() > REWRITTEN_MIN_LENGTH && deletedLength(theirs) > from.length() / 2) {
    return { kind: "cannot" };
  }
  return { kind: "change", change: theirs.transform(mine, true) };
}
