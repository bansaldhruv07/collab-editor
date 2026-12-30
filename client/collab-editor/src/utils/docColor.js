// Each document gets its own warm colour, chosen from its id, so a grid of documents is easy to tell apart at a glance
// and the same document always has the same colour. `ink` on `paper` is at least 4.5:1 for every pair.
const PALETTE = [
  { name: "vermilion", paper: "#fbe8df", ink: "#a52c12", line: "#f0c3b2" },
  { name: "teal", paper: "#dff1ee", ink: "#0b5a53", line: "#a9d8d1" },
  { name: "ochre", paper: "#fbefd3", ink: "#7a4f06", line: "#ecd38f" },
  { name: "plum", paper: "#f3e6f1", ink: "#7a2468", line: "#dbb6d3" },
  { name: "moss", paper: "#e8f0dc", ink: "#3d5a14", line: "#c3d7a1" },
  { name: "slate", paper: "#e5ebf2", ink: "#2b4766", line: "#b8c8da" },
];

export function colorForId(id) {
  const text = String(id ?? "");
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return PALETTE[hash % PALETTE.length];
}

export const DOC_COLORS = PALETTE;
