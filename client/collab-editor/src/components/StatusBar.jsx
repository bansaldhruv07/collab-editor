/** A quiet floating bar under the page: how long the document is, and how long it takes to read. */
function StatusBar({ stats, peers }) {
  return (
    <div className="cv-statusbar" role="status" aria-label="Document statistics">
      <span>
        <b>{stats.words}</b> {stats.words === 1 ? "word" : "words"}
      </span>
      <span className="cv-sep cv-wide-only" aria-hidden="true" />
      <span className="cv-wide-only">
        <b>{stats.characters}</b> characters
      </span>
      <span className="cv-sep" aria-hidden="true" />
      <span>
        {stats.minutes === 0 ? "nothing to read yet" : `${String(stats.minutes)} min read`}
      </span>
      {peers > 0 && (
        <>
          <span className="cv-sep" aria-hidden="true" />
          <span>
            <b>{peers}</b> {peers === 1 ? "other person" : "other people"} here
          </span>
        </>
      )}
    </div>
  );
}

export default StatusBar;
