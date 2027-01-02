// The server sends folders as a flat list, each naming its parent. These turn it into what the screens need.

export const MAX_FOLDER_DEPTH = 5;

/**
 * Every folder in tree order with its depth (0 at the top). A folder whose parent is missing is shown at the top rather
 * than lost, and so is one caught in a ring of parents.
 */
export function flattenFolders(folders) {
  const ids = new Set(folders.map((f) => f._id));
  const childrenOf = new Map();
  for (const folder of folders) {
    const parent = ids.has(folder.parent) ? folder.parent : null;
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), folder]);
  }
  const rows = [];
  const seen = new Set();
  const walk = (folder, depth) => {
    if (seen.has(folder._id)) return;
    seen.add(folder._id);
    rows.push({ folder, depth });
    for (const child of childrenOf.get(folder._id) ?? []) walk(child, depth + 1);
  };
  for (const folder of childrenOf.get(null) ?? []) walk(folder, 0);
  for (const folder of folders) walk(folder, 0);
  return rows;
}

/** The folders leading to `id`, outermost first, ending with the folder itself. Empty when there is no such folder. */
export function folderPath(folders, id) {
  const byId = new Map(folders.map((f) => [f._id, f]));
  const path = [];
  for (let next = byId.get(id); next && !path.includes(next); next = byId.get(next.parent)) {
    path.unshift(next);
  }
  return path;
}

/** The folder and everything under it. */
export function withDescendants(folders, id) {
  const inside = new Set([id]);
  for (const { folder } of flattenFolders(folders)) {
    if (inside.has(folder.parent)) inside.add(folder._id);
  }
  return inside;
}

/** How many levels the folder and everything under it occupy. */
export function folderHeight(folders, id) {
  const base = folderPath(folders, id).length;
  const depths = [...withDescendants(folders, id)].map((f) => folderPath(folders, f).length);
  return Math.max(1, ...depths.map((d) => d - base + 1));
}
