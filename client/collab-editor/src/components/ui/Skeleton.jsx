/** Grey placeholders that follow the theme, shown while content is on its way. */
export default function SkeletonBlock({ width = "100%", height = 14, radius = 6, style }) {
  return (
    <span
      className="cv-bone"
      aria-hidden="true"
      style={{ width, height, borderRadius: radius, ...style }}
    />
  );
}

export function EditorSkeleton() {
  return (
    <div className="editor-workspace" aria-busy="true" aria-label="Loading the document">
      <div className="document-sheet cv-skel-sheet">
        <SkeletonBlock width="55%" height={30} />
        {["92%", "97%", "88%", "64%", "95%", "90%", "42%"].map((width) => (
          <SkeletonBlock key={width} width={width} />
        ))}
      </div>
    </div>
  );
}

export function ListSkeleton({ rows = 4, label = "Loading" }) {
  return (
    <div className="cv-skel-list" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <SkeletonBlock key={i} height={44} radius={10} />
      ))}
    </div>
  );
}
