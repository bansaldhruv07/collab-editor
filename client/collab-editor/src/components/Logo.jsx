/** Two lines that start apart and meet in one point: the whole product in a mark. The strokes draw themselves on load. */
function Logo({ size = 28 }) {
  return (
    <svg
      className="cv-logo"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M4 5 C 14 7, 14 14, 22 16"
        stroke="var(--accent-primary)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        d="M4 27 C 14 25, 14 18, 22 16"
        stroke="var(--teal)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="26" cy="16" r="3.4" fill="var(--text-primary)" />
    </svg>
  );
}

export default Logo;
