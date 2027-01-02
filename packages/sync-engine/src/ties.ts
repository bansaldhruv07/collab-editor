import Delta, { AttributeMap, Op, OpIterator } from "quill-delta";

/**
 * Two edits that insert at the same spot at the same moment need a rule for which text goes first. "Whichever the
 * server saw first" mixes up two people typing there: one person's second letter can lose the tie to the other's
 * first. Ordering by who typed it keeps each person's letters together, because they win or lose every time.
 *
 * Only ids that start with this mark are ordered that way. Any other pair keeps the server's order, so a browser tab
 * still running an earlier release, which knows only that rule, ends up with the same text as everyone else.
 */
export const ORDERED_ID_MARK = "~";

/** True if `clientId`'s text goes before `otherId`'s at a tie, although the server ordered `otherId`'s edit first. */
export const goesFirst = (clientId: string, otherId: string): boolean =>
  clientId.startsWith(ORDERED_ID_MARK) && otherId.startsWith(ORDERED_ID_MARK) && clientId < otherId;

/**
 * `edit` rewritten to apply after `over`, which was made against the same document. It is quill-delta's `transform`
 * with its one "priority" split in two: where both insert at the same spot `insertsFirst` says whose text goes first,
 * and where both format the same characters `overWinsFormats` says whose formatting stays.
 */
export function transformPast(
  edit: Delta,
  over: Delta,
  insertsFirst: boolean,
  overWinsFormats: boolean,
): Delta {
  if (insertsFirst !== overWinsFormats) return over.transform(edit, overWinsFormats);
  const theirs = new OpIterator(over.ops);
  const ours = new OpIterator(edit.ops);
  const result = new Delta();
  while (theirs.hasNext() || ours.hasNext()) {
    if (ours.peekType() === "insert" && (insertsFirst || theirs.peekType() !== "insert")) {
      result.push(ours.next());
    } else if (theirs.peekType() === "insert") {
      result.retain(Op.length(theirs.next()));
    } else {
      const length = Math.min(theirs.peekLength(), ours.peekLength());
      const theirOp = theirs.next(length);
      const ourOp = ours.next(length);
      if (theirOp.delete) continue; // already gone
      if (ourOp.delete) result.push(ourOp);
      else {
        result.retain(
          ourOp.retain ?? length,
          AttributeMap.transform(theirOp.attributes, ourOp.attributes, overWinsFormats),
        );
      }
    }
  }
  return result.chop();
}
