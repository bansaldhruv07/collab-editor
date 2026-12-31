import { useState, useEffect, useCallback } from "react";
/** Counts and dates for the open document. */
function DocumentStats({ quill, createdAt, updatedAt }) {
  const [stats, setStats] = useState({
    words: 0,
    characters: 0,
    charactersNoSpaces: 0,
    paragraphs: 0,
    sentences: 0,
    readingTime: 0,
  });
  const computeStats = useCallback(() => {
    if (!quill) return;
    const text = quill.getText();
    const words = text.trim() ? text.trim().split(/\s+/).filter(Boolean).length : 0;
    const characters = text.length - 1;
    const charactersNoSpaces = text.replace(/\s/g, "").length;
    const paragraphs = text.split("\n").filter((line) => line.trim().length > 0).length;
    const sentences =
      (text.match(/[.!?]+\s/g) || []).length + (text.trim().match(/[.!?]$/) ? 1 : 0);
    const readingTime = Math.max(1, Math.ceil(words / 238));
    setStats({
      words,
      characters,
      charactersNoSpaces,
      paragraphs,
      sentences,
      readingTime,
    });
  }, [quill]);
  useEffect(() => {
    if (!quill) return;
    computeStats();
    quill.on("text-change", computeStats);
    return () => quill.off("text-change", computeStats);
  }, [quill, computeStats]);
  const formatDate = (dateString) => {
    if (!dateString) return "Unknown";
    return new Date(dateString).toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  };
  return (
    <div className="cv-panel-section">
      <dl className="cv-statgrid">
        <StatCard label="Words" value={stats.words.toLocaleString()} />
        <StatCard label="Characters" value={stats.characters.toLocaleString()} />
        <StatCard label="No spaces" value={stats.charactersNoSpaces.toLocaleString()} />
        <StatCard label="Paragraphs" value={stats.paragraphs.toLocaleString()} />
        <StatCard label="Sentences" value={stats.sentences.toLocaleString()} />
        <StatCard label="Read time" value={`~${stats.readingTime} min`} />
      </dl>
      <h3 className="cv-label">Document info</h3>
      <dl className="cv-meta-list">
        <dt>Created</dt>
        <dd>{formatDate(createdAt)}</dd>
        <dt>Last saved</dt>
        <dd>{formatDate(updatedAt)}</dd>
      </dl>
    </div>
  );
}
function StatCard({ label, value }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
export default DocumentStats;
