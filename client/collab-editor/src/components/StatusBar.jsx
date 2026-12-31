function typingMessage([first, second, ...rest]) {
  if (!second) return `${first.name} is typing`;
  if (rest.length === 0) return `${first.name} and ${second.name} are typing`;
  return `${first.name} and ${rest.length + 1} others are typing`;
}

/** A quiet floating bar under the page: how long the document is, and who is typing. */
function StatusBar({ stats, peers, typing = [] }) {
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
      {peers > 0 && typing.length === 0 && (
        <>
          <span className="cv-sep" aria-hidden="true" />
          <span>
            <b>{peers}</b> {peers === 1 ? "other person" : "other people"} here
          </span>
        </>
      )}
      {typing.length > 0 && (
        <>
          <span className="cv-sep" aria-hidden="true" />
          <span className="cv-typing">
            <span className="cv-typing-dots" style={{ color: typing[0].color }} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {typingMessage(typing)}
          </span>
        </>
      )}
    </div>
  );
}

export default StatusBar;
