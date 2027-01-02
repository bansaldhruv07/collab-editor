import { Link } from "react-router-dom";
import { timeAgo } from "../../utils/relativeTime";
import Button from "../ui/Button";
import { IconClock, IconStar, IconUsers, IconActivity, IconDocs } from "../Icons";

const LISTS = [
  { key: "recent", title: "Recently opened", Icon: IconClock, when: (d) => d.openedAt },
  { key: "starred", title: "Starred", Icon: IconStar, when: (d) => d.updatedAt },
  { key: "shared", title: "Shared with you", Icon: IconUsers, when: (d) => d.updatedAt },
];
const VERBS = {
  created: "created",
  edited: "edited",
  restored: "restored a version of",
  renamed: "renamed",
  shared: "shared",
};

function Panel({ title, Icon, to, children }) {
  const id = `cv-panel-${title.replace(/\s+/g, "-").toLowerCase()}`;
  return (
    <section className="cv-homepanel" aria-labelledby={id}>
      <header>
        <h2 id={id} className="cv-label">
          <Icon width={14} height={14} /> {title}
        </h2>
        {to && (
          <Link to={to} className="cv-link" aria-label={`See all: ${title.toLowerCase()}`}>
            See all
          </Link>
        )}
      </header>
      <ul>{children}</ul>
    </section>
  );
}

/** Short lists above the full one: where you were, what you starred, what others shared, and what happened. */
function HomePanels({ data, failed, userId, onRetry }) {
  if (!data) {
    if (failed) {
      return (
        <p className="cv-note cv-homefail">
          Your recent work did not load.{" "}
          <Button variant="ghost" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </p>
      );
    }
    return (
      <div className="cv-home" aria-busy="true" aria-label="Loading recent work">
        <div className="cv-skel cv-homeskel" />
        <div className="cv-skel cv-homeskel" />
      </div>
    );
  }
  const lists = LISTS.filter(({ key }) => data[key].length > 0);
  if (lists.length === 0 && data.activity.length === 0) return null;

  return (
    <div className="cv-home">
      {lists.map(({ key, title, Icon, when }) => (
        <Panel key={key} title={title} Icon={Icon} to={`/dashboard?view=${key}`}>
          {data[key].map((doc) => (
            <li key={doc._id}>
              <Link to={`/document/${doc._id}`}>
                <IconDocs width={15} height={15} />
                <span>{doc.title}</span>
                <small>{timeAgo(when(doc))}</small>
              </Link>
            </li>
          ))}
        </Panel>
      ))}
      {data.activity.length > 0 && (
        <Panel title="Recent activity" Icon={IconActivity}>
          {data.activity.slice(0, 5).map((event) => (
            <li key={`${event.documentId}-${event.type}-${event.userId}-${event.at}`}>
              <Link to={`/document/${event.documentId}`}>
                <span>
                  <b>{event.userId === userId ? "You" : event.userName}</b> {VERBS[event.type]}{" "}
                  {event.title}
                </span>
                <small>{timeAgo(event.at)}</small>
              </Link>
            </li>
          ))}
        </Panel>
      )}
    </div>
  );
}

export default HomePanels;
