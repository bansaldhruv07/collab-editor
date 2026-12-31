// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Reads the real token file, so a palette change that makes text hard to read fails here.
const css = readFileSync(new URL("../index.css", import.meta.url), "utf8");

function tokens(selector) {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries(
    [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]),
  );
}

const light = tokens(":root");
const themes = { light, dark: { ...light, ...tokens('[data-theme="dark"]') } };

function parse(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)).concat(1);
  const rgba = /^rgba?\(([^)]+)\)$/.exec(value);
  if (rgba) {
    const [r, g, b, a = 1] = rgba[1].split(",").map(Number);
    return [r, g, b, a];
  }
  throw new Error(`Not a colour: ${value}`);
}

/** A translucent colour as it looks on top of an opaque one. */
const over = ([r, g, b, a], [br, bg, bb]) =>
  [r * a + br * (1 - a), g * a + bg * (1 - a), b * a + bb * (1 - a)].concat(1);

const luminance = (rgb) =>
  rgb.slice(0, 3).reduce((sum, channel, i) => {
    const c = channel / 255;
    const linear = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][i];
  }, 0);

const ratio = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const SURFACES = ["--bg-primary", "--bg-secondary", "--bg-surface", "--bg-elevated"];

// [text, background it sits on]. Backgrounds with transparency are laid over the surface colour first.
const PAIRS = [
  ...["--text-primary", "--text-secondary", "--text-muted"].flatMap((text) =>
    [...SURFACES, "--bg-hover"].map((bg) => [text, bg]),
  ),
  ["--text-faint", "--bg-surface"],
  ["--on-accent", "--accent-primary"],
  ["--on-accent", "--accent-hover"],
  ["--on-accent", "--danger-solid"],
  ["--accent-text", "--accent-subtle"],
  ["--accent-text", "--bg-surface"],
  ["--success-text", "--success-bg"],
  ["--warning-text", "--warning-bg"],
  ["--danger-text", "--danger-bg"],
  ["--danger-text", "--bg-surface"],
  ["--teal", "--teal-subtle"],
];

describe.each(Object.entries(themes))("%s theme contrast", (_, theme) => {
  it.each(PAIRS)("%s is readable on %s (WCAG AA, 4.5:1)", (text, background) => {
    const surface = parse(theme["--bg-surface"]);
    const bg = over(parse(theme[background]), surface);
    expect(ratio(over(parse(theme[text]), bg), bg)).toBeGreaterThanOrEqual(4.5);
  });
});
