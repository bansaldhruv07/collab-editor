// A stored picture appears in a document as the image "asset:<id>".
export const assetRef = (id) => `asset:${id}`;

export const assetIdOf = (value) => /^asset:([a-f0-9]{24})$/.exec(value ?? "")?.[1] ?? null;

/** Every stored picture a Delta's inserts refer to. */
export function assetIds(ops) {
  return [...new Set(ops.map((op) => assetIdOf(op.insert?.image)).filter(Boolean))];
}

/** The same ops with each stored picture replaced by what `sources` gives for its id. */
export function withImageSources(ops, sources) {
  return ops.map((op) => {
    const id = assetIdOf(op.insert?.image);
    return id ? { ...op, insert: { image: sources.get(id) ?? "" } } : op;
  });
}
