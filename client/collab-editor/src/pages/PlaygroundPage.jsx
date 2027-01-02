import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { IconAlert, IconArrowLeft, IconCheck, IconClock, IconWifiOff } from "../components/Icons";
import PlaygroundEditor from "../playground/PlaygroundEditor";
import { Simulation } from "../playground/simulation";
import { DEFAULT_CONDITIONS, PRESETS } from "../playground/simulatedNetwork";
import "../styles/playground.css";

const USER_COLORS = ["#4f46e5", "#0e7490"];
const VERDICT = {
  converged: { Icon: IconCheck, text: "Everyone has exactly the same document.", tone: "ok" },
  settling: { Icon: IconClock, text: "Messages are still on their way.", tone: "wait" },
  offline: {
    Icon: IconWifiOff,
    text: "Someone is offline. Their edits wait for them to come back.",
    tone: "wait",
  },
  diverged: { Icon: IconAlert, text: "The copies DIFFER. This should never happen.", tone: "bad" },
};
const KIND_LABEL = {
  send: "send",
  drop: "lost",
  duplicate: "twice",
  lost: "lost",
  server: "server",
  info: "info",
};

const SLIDERS = [
  { key: "latencyMs", label: "Delay", unit: "ms", max: 3000, step: 50 },
  { key: "jitterMs", label: "Random extra delay", unit: "ms", max: 3000, step: 50 },
  { key: "dropPercent", label: "Messages lost", unit: "%", max: 90, step: 5 },
  { key: "duplicatePercent", label: "Messages delivered twice", unit: "%", max: 90, step: 5 },
];

function PlaygroundPage() {
  const editorRefs = [useRef(null), useRef(null)];
  const simulationRef = useRef(null);
  const sessionsRef = useRef([]);
  const [runId, setRunId] = useState(0);
  const [conditions, setConditions] = useState({ ...DEFAULT_CONDITIONS });
  const [snapshot, setSnapshot] = useState(null);
  const [showExplainer, setShowExplainer] = useState(true);

  const refresh = useCallback(() => {
    const simulation = simulationRef.current;
    if (!simulation) return;
    setSnapshot({ ...simulation.getState(), log: simulation.log.slice(-60).reverse() });
  }, []);

  // One simulation per run. "Start over" bumps runId, which tears this down and builds a fresh one.
  useEffect(() => {
    const simulation = new Simulation({ initialText: "The quick brown fox.\n" });
    simulationRef.current = simulation;
    sessionsRef.current = simulation.users.map((_user, index) => {
      const editor = () => editorRefs[index].current;
      const session = simulation.connectUser(index, {
        onReset: (content) => editor()?.setContent(content),
        onRemote: (delta) => {
          editor()?.applyDelta(delta);
          // The same safety net the real editor page has: what is on screen must equal what the engine holds.
          const quill = editor()?.getQuill();
          if (quill && !session.matches(quill.getContents().ops)) {
            session.requestReload("The editor got out of step, so it was reloaded.");
          }
        },
        onStatus: (status) => editor()?.enable(status !== "connecting" && status !== "recovering"),
      });
      return session;
    });
    simulation.setConditions(DEFAULT_CONDITIONS);
    refresh();
    const timer = setInterval(refresh, 250);
    return () => {
      clearInterval(timer);
      simulation.stop();
      simulationRef.current = null;
      sessionsRef.current = [];
    };
    // editorRefs are stable ref objects; runId is the only real dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, refresh]);

  const applyConditions = (next) => {
    const merged = { ...conditions, ...next };
    setConditions(merged);
    simulationRef.current?.setConditions(merged);
  };

  const collide = () => {
    // Both people type at the very start of the document at the same moment.
    editorRefs[0].current?.typeAt(0, "ALICE ");
    editorRefs[1].current?.typeAt(0, "BOB ");
  };

  const offline = (index) => snapshot && !snapshot.users[index].online;
  const verdict = snapshot ? VERDICT[snapshot.verdict] : VERDICT.settling;

  return (
    <div className="playground">
      <header className="playground-header">
        <Link to="/" className="playground-back">
          <IconArrowLeft width={14} height={14} /> Converge
        </Link>
        <h1>Network playground</h1>
        <p>
          Two people edit one document at the same time. Make the network as bad as you like and
          watch the editors still end up identical. Nothing here talks to a server: the sync engine
          and the editor code are the real ones, only the network is simulated.
        </p>
      </header>

      <section className="playground-controls" aria-label="Network conditions">
        <div className="playground-presets" role="group" aria-label="Presets">
          {PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="pg-button"
              onClick={() => applyConditions(preset.conditions)}
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="playground-sliders">
          {SLIDERS.map((slider) => (
            <label key={slider.key} className="pg-slider">
              <span>
                {slider.label}: <output>{conditions[slider.key]}</output> {slider.unit}
              </span>
              <input
                type="range"
                min={0}
                max={slider.max}
                step={slider.step}
                value={conditions[slider.key]}
                onChange={(e) => applyConditions({ [slider.key]: Number(e.target.value) })}
              />
            </label>
          ))}
          <label className="pg-check">
            <input
              type="checkbox"
              checked={conditions.reorder}
              onChange={(e) => applyConditions({ reorder: e.target.checked })}
            />
            Messages can overtake each other
          </label>
        </div>
        <div className="playground-actions">
          <button type="button" className="pg-button pg-primary" onClick={collide}>
            Type at the same instant
          </button>
          <button
            type="button"
            className="pg-button"
            onClick={() => {
              setConditions({ ...DEFAULT_CONDITIONS });
              setRunId((n) => n + 1);
            }}
          >
            Start over
          </button>
        </div>
      </section>

      <div
        className={`playground-verdict playground-verdict-${verdict.tone}`}
        role="status"
        aria-live="polite"
      >
        <verdict.Icon width={16} height={16} /> {verdict.text}
        {snapshot && snapshot.inFlight > 0 && (
          <span className="playground-flight"> {snapshot.inFlight} on the wire</span>
        )}
      </div>

      <div className="playground-editors">
        {["Alice", "Bob"].map((name, index) => {
          const user = snapshot?.users[index];
          return (
            <section key={name} className="playground-panel" aria-label={`${name}'s editor`}>
              <div className="playground-panel-head">
                <h2>
                  <span
                    className="playground-dot"
                    style={{ background: USER_COLORS[index] }}
                    aria-hidden="true"
                  />
                  {name}
                </h2>
                <label className="pg-check">
                  <input
                    type="checkbox"
                    checked={Boolean(offline(index))}
                    onChange={(e) => {
                      simulationRef.current?.setOffline(index, e.target.checked);
                      refresh();
                    }}
                  />
                  Offline
                </label>
              </div>
              <PlaygroundEditor
                ref={editorRefs[index]}
                label={`${name}'s document`}
                onUserChange={(delta) => sessionsRef.current[index]?.edit({ ops: delta.ops })}
              />
              <dl className="playground-facts">
                <div>
                  <dt>Connection</dt>
                  <dd>{user ? (user.online ? "online" : "offline") : "…"}</dd>
                </div>
                <div>
                  <dt>Revision I have seen</dt>
                  <dd>{user?.revision ?? "…"}</dd>
                </div>
                <div>
                  <dt>Engine state</dt>
                  <dd>{user?.state ?? "…"}</dd>
                </div>
              </dl>
            </section>
          );
        })}
      </div>

      <div className="playground-lower">
        <section className="playground-panel" aria-label="Server">
          <h2>Server</h2>
          <dl className="playground-facts">
            <div>
              <dt>Revision</dt>
              <dd>{snapshot?.server.revision ?? "…"}</dd>
            </div>
            <div>
              <dt>Document</dt>
              <dd className="playground-text">{JSON.stringify(snapshot?.server.text ?? "")}</dd>
            </div>
          </dl>
        </section>

        <section className="playground-panel" aria-label="What happened">
          <h2>What happened</h2>
          <ol className="playground-log" aria-live="off">
            {(snapshot?.log ?? []).map((entry) => (
              <li key={entry.id} className={`playground-log-${entry.kind}`}>
                <span className="playground-log-time">{(entry.at / 1000).toFixed(1)}s</span>
                <span className="playground-log-kind">{KIND_LABEL[entry.kind] ?? entry.kind}</span>
                <span>{entry.text}</span>
              </li>
            ))}
            {snapshot && snapshot.log.length === 0 && <li>Type in either editor.</li>}
          </ol>
        </section>
      </div>

      <section className="playground-explainer">
        <button
          type="button"
          className="pg-button"
          aria-expanded={showExplainer}
          onClick={() => setShowExplainer((v) => !v)}
        >
          {showExplainer ? "Hide the explanation" : "What am I looking at?"}
        </button>
        {showExplainer && (
          <div>
            <p>
              <strong>Revision</strong> is the server's count of accepted edits. Every edit says
              which revision it was made on top of. If the server is further along, it has already
              accepted edits the sender had not seen, so it <em>transforms</em> the new edit to fit
              them (the log says "transforming it past 1 edit"). Nothing is overwritten.
            </p>
            <p>
              <strong>Engine state</strong>: <code>synced</code> means everything I typed was
              accepted; <code>awaiting-ack</code> means one edit is on its way and I am waiting to
              hear back; with a buffer, I typed more in the meantime.
            </p>
            <p>
              <strong>Try this:</strong> press "Flaky wifi", then "Type at the same instant" a few
              times. Lost messages are resent after a short wait; duplicates are ignored by the
              server. Take Bob offline, type in both editors, then bring Bob back.
            </p>
            <p>
              Real browser connections keep messages in order and do not silently lose them. This
              simulator is harsher on purpose, to show the engine does not depend on a good network.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

export default PlaygroundPage;
