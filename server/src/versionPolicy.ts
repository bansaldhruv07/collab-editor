/**
 * Which saved copies of a document are kept.
 *
 * Every save used to add a version, so 50 of them covered only a few minutes of typing, and a named version or
 * a "before restore" copy was pushed out just as easily as a throwaway one. Now:
 *  - typing creates at most one automatic version per AUTO_VERSION_INTERVAL_MS;
 *  - an explicit save (REST) always creates one;
 *  - versions with a label (named by a person, or made before a restore) are kept in preference to automatic ones.
 */
export const AUTO_VERSION_INTERVAL_MS = 5 * 60_000;
export const MAX_AUTO_VERSIONS = 50;
export const MAX_NAMED_VERSIONS = 200;

export interface VersionLike {
  label?: string | undefined;
  savedAt: Date;
}

const isNamed = (version: VersionLike): boolean => (version.label ?? "") !== "";

/** True when typing should add an automatic version now: there is none yet, or the last one is old enough. */
export function shouldAddAutoVersion(versions: readonly VersionLike[], now: Date): boolean {
  const lastAuto = versions.filter((v) => !isNamed(v)).at(-1);
  if (!lastAuto) return true;
  return now.getTime() - lastAuto.savedAt.getTime() >= AUTO_VERSION_INTERVAL_MS;
}

/** Drops the oldest automatic versions beyond the limit, then the oldest named ones beyond theirs. Order is kept. */
export function trimVersions<T extends VersionLike>(versions: readonly T[]): T[] {
  const dropOldest = (list: readonly T[], keep: number): Set<T> =>
    new Set(list.slice(0, Math.max(0, list.length - keep)));
  const dropped = new Set<T>([
    ...dropOldest(
      versions.filter((v) => !isNamed(v)),
      MAX_AUTO_VERSIONS,
    ),
    ...dropOldest(versions.filter(isNamed), MAX_NAMED_VERSIONS),
  ]);
  return versions.filter((v) => !dropped.has(v));
}
