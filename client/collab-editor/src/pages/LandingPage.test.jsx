import { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../context/ThemeContext", () => ({
  useTheme: () => ({ resolvedTheme: "light", toggleTheme: vi.fn() }),
}));

import LandingPage from "./LandingPage";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("LandingPage", () => {
  let container;
  let root;
  beforeEach(async () => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MemoryRouter>
          <LandingPage />
        </MemoryRouter>,
      );
    });
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("has one main landmark, one h1 and headings in order", () => {
    expect(container.querySelectorAll("main")).toHaveLength(1);
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    const levels = [...container.querySelectorAll("h1,h2,h3")].map((h) => Number(h.tagName[1]));
    for (let i = 1; i < levels.length; i++)
      expect(levels[i] - levels[i - 1]).toBeLessThanOrEqual(1);
  });

  it("describes the architecture diagram for people who cannot see it", () => {
    const svg = container.querySelector("svg[role='img']");
    expect(svg.querySelector("title").textContent).toContain("sync");
    expect(svg.querySelector("desc").textContent).toContain("revision number");
  });

  it("shows only measured results, and says what was not measured", () => {
    const text = container.textContent;
    expect(text).toContain("0 of 20,000 scenarios diverged");
    expect(text).toContain("0 of 40,000 scenarios diverged");
    expect(text).toContain("11 of 11 caught by a test");
    expect(text).toContain("NOT MEASURED yet");
  });

  it("links to the playground and to sign up", () => {
    const hrefs = [...container.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toContain("/playground");
    expect(hrefs).toContain("/register");
    expect(hrefs).toContain("/login");
  });

  it("gives every table cell a header", () => {
    const table = container.querySelector("table");
    expect(table.querySelectorAll("thead th[scope='col']")).toHaveLength(3);
    expect(table.querySelectorAll("tbody th[scope='row']").length).toBeGreaterThan(0);
  });
});
