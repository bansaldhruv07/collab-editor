import { Link } from "react-router-dom";
import { useTheme } from "../context/ThemeContext";
import { IconMoon, IconSun } from "../components/Icons";
import "../styles/landing.css";

// Every number below is copied from docs/BENCHMARKS.md, where the raw output of each run is linked. Anything that was
// not measured says so; nothing here is an estimate.
const BENCHMARK_ROWS = [
  {
    what: "Old relay (raw edits forwarded, no ordering)",
    result: "299 of 300 forced-collision trials diverged",
    where: "Measured against the original server",
  },
  {
    what: "Naive model over random interleavings",
    result: "240 of 300 scenarios diverged (80%)",
    where: "naive-baseline test",
  },
  {
    what: "Sync engine, reliable network (2 to 5 editors)",
    result: "0 of 20,000 scenarios diverged",
    where: "fuzz test",
  },
  {
    what: "Sync engine, lossy network (drops, duplicates, reorders)",
    result: "0 of 20,000 scenarios diverged",
    where: "chaos fuzz test",
  },
  {
    what: "Deterministic sweep",
    result: "0 of 40,000 scenarios diverged",
    where: "sweep script",
  },
  {
    what: "Deliberate bugs injected into the engine",
    result: "11 of 11 caught by a test",
    where: "mutation check",
  },
  {
    what: "Typing latency, throughput, capacity",
    result: "NOT MEASURED yet",
    where: "planned load test",
  },
];

const FEATURES = [
  {
    title: "Edits merge, never overwrite",
    text: "Two people type at the same instant and both edits survive. The server orders every edit and adjusts it for the ones it had not seen.",
  },
  {
    title: "Survives bad networks",
    text: "Go offline and keep typing. Lost, repeated or late messages are handled, and everyone ends on the same text.",
  },
  {
    title: "Survives a server crash",
    text: "Every accepted edit is written to a log within a fraction of a second, and replayed on top of the last save.",
  },
  {
    title: "Owner, editor, viewer",
    text: "Enforced on every request and every live message. Share by invite link that expires and can be revoked.",
  },
  {
    title: "History you can name",
    text: "Named versions, a diff against the current text, restore, and undo that only takes back your own typing.",
  },
  {
    title: "Watch it work",
    text: "The playground runs two real editors through a network you can break on purpose.",
  },
];

function ArchitectureDiagram() {
  return (
    <figure className="landing-figure">
      <svg
        viewBox="0 0 640 250"
        role="img"
        aria-labelledby="arch-title arch-desc"
        className="landing-svg"
      >
        <title id="arch-title">How Converge keeps editors in sync</title>
        <desc id="arch-desc">
          Two browsers each send edits to the server. The server gives every edit a revision number,
          transforms it against edits the sender had not seen, and sends the result to everyone. The
          server saves a snapshot and an operation log to the database.
        </desc>
        <defs>
          <marker
            id="arrow"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto"
          >
            <path d="M0 0 L10 5 L0 10 z" fill="currentColor" />
          </marker>
        </defs>
        <g fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="10" y="20" width="170" height="70" rx="10" className="svg-box" />
          <rect x="10" y="160" width="170" height="70" rx="10" className="svg-box" />
          <rect x="235" y="75" width="170" height="100" rx="10" className="svg-box svg-accent" />
          <rect x="460" y="75" width="170" height="100" rx="10" className="svg-box" />
          <path d="M180 55 L233 105" markerEnd="url(#arrow)" />
          <path d="M233 145 L180 195" markerEnd="url(#arrow)" />
          <path d="M405 125 L458 125" markerEnd="url(#arrow)" />
        </g>
        <g fill="currentColor" fontSize="14" textAnchor="middle">
          <text x="95" y="50" fontWeight="600">
            Browser A
          </text>
          <text x="95" y="70" fontSize="12">
            editor + sync client
          </text>
          <text x="95" y="190" fontWeight="600">
            Browser B
          </text>
          <text x="95" y="210" fontSize="12">
            editor + sync client
          </text>
          <text x="320" y="115" fontWeight="600">
            Server
          </text>
          <text x="320" y="135" fontSize="12">
            orders every edit,
          </text>
          <text x="320" y="152" fontSize="12">
            transforms it, shares it
          </text>
          <text x="545" y="115" fontWeight="600">
            Database
          </text>
          <text x="545" y="135" fontSize="12">
            snapshot + operation log
          </text>
          <text x="545" y="152" fontSize="12">
            (replayed after a crash)
          </text>
        </g>
      </svg>
      <figcaption>
        Each edit travels up, gets a revision number, and comes back to everyone, including the
        sender (that is its acknowledgement).
      </figcaption>
    </figure>
  );
}

function LandingPage() {
  const { resolvedTheme, toggleTheme } = useTheme();
  return (
    <div className="landing">
      <a href="#landing-main" className="skip-link">
        Skip to main content
      </a>
      <header className="landing-bar">
        <span className="landing-brand">Converge</span>
        <nav aria-label="Main">
          <Link to="/playground">Playground</Link>
          <Link to="/login">Sign in</Link>
          <button
            type="button"
            className="landing-theme"
            onClick={toggleTheme}
            aria-label={`Switch to ${resolvedTheme === "dark" ? "light" : "dark"} mode`}
          >
            {resolvedTheme === "dark" ? <IconSun /> : <IconMoon />}
          </button>
        </nav>
      </header>

      <main id="landing-main">
        <section className="landing-hero">
          <h1>Write together. Never lose a word.</h1>
          <p>
            Converge is a real-time collaborative editor built on its own sync engine. When two
            people edit at once, over a slow, flaky or missing connection, everyone still ends up
            with the same document.
          </p>
          <div className="landing-cta">
            <Link to="/playground" className="landing-button landing-primary">
              Try the network playground
            </Link>
            <Link to="/register" className="landing-button">
              Create an account
            </Link>
          </div>
        </section>

        <section className="landing-demo" aria-label="Demo">
          <div className="landing-placeholder">
            <strong>Demo GIF placeholder</strong>
            <span>
              Record two browser windows typing in the same document and drop the file here
              (docs/RUNBOOK.md has the steps). The playground is the live version of this.
            </span>
          </div>
        </section>

        <section aria-labelledby="how">
          <h2 id="how">How it stays in sync</h2>
          <ArchitectureDiagram />
        </section>

        <section aria-labelledby="features">
          <h2 id="features">What it does</h2>
          <ul className="landing-grid">
            {FEATURES.map((feature) => (
              <li key={feature.title}>
                <h3>{feature.title}</h3>
                <p>{feature.text}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="numbers">
          <h2 id="numbers">Numbers (all from real runs)</h2>
          <div className="landing-table-wrap">
            <table className="landing-table">
              <caption className="sr-only">Measured results, with where each comes from</caption>
              <thead>
                <tr>
                  <th scope="col">What was run</th>
                  <th scope="col">Result</th>
                  <th scope="col">Source</th>
                </tr>
              </thead>
              <tbody>
                {BENCHMARK_ROWS.map((row) => (
                  <tr key={row.what}>
                    <th scope="row">{row.what}</th>
                    <td>{row.result}</td>
                    <td>{row.where}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="landing-note">
            "Diverged" means two editors ended with different text. A scenario passes only if all
            editors and the server hold identical documents at the end. These runs use simulated
            networks, not a production deployment.
          </p>
        </section>
      </main>

      <footer className="landing-footer">
        <Link to="/playground">Playground</Link> · <Link to="/login">Sign in</Link> ·{" "}
        <Link to="/register">Register</Link>
      </footer>
    </div>
  );
}

export default LandingPage;
