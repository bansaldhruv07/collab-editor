function SectionLockWarning({ locks }) {
  if (!locks || locks.length === 0) return null;
  return (
    <div className="cv-locks">
      {locks.map((lock) => (
        <div key={lock.userId} className="cv-lock" style={{ borderLeftColor: lock.color }}>
          <span className="cv-dot" style={{ background: lock.color }} />
          <span>
            <strong>{lock.name}</strong> is also editing near{" "}
            <em>&quot;{lock.lineText || "this section"}&quot;</em>
          </span>
        </div>
      ))}
    </div>
  );
}
export default SectionLockWarning;
