import { useLayoutEffect, useRef, useState } from "react";

/**
 * A row of tabs with a pill that slides under the selected one (measured, so it fits any label). Arrow keys move
 * between tabs. Give `idPrefix` to tie each tab to a panel with id `${idPrefix}-panel`.
 */
function Tabs({ tabs, value, onChange, label, idPrefix, className = "" }) {
  const refs = useRef({});
  const [pill, setPill] = useState({ left: 4, width: 0 });
  useLayoutEffect(() => {
    const el = refs.current[value];
    if (el) setPill({ left: el.offsetLeft, width: el.offsetWidth });
  }, [value, tabs.length]);

  const onKeyDown = (e) => {
    const index = tabs.findIndex((t) => t.id === value);
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onChange(tabs[next].id);
    refs.current[tabs[next].id]?.focus();
  };

  return (
    <div
      className={`cv-tabs ${className}`.trim()}
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      <span
        className="cv-tab-pill"
        style={{ left: pill.left, width: pill.width }}
        aria-hidden="true"
      />
      {tabs.map((tab) => (
        <button
          key={tab.id}
          ref={(el) => {
            refs.current[tab.id] = el;
          }}
          type="button"
          role="tab"
          id={idPrefix ? `${idPrefix}-${tab.id}` : undefined}
          aria-controls={idPrefix ? `${idPrefix}-panel` : undefined}
          aria-selected={value === tab.id}
          tabIndex={value === tab.id ? 0 : -1}
          className="cv-tab"
          onClick={() => onChange(tab.id)}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export default Tabs;
