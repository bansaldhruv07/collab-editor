import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const service = vi.hoisted(() => ({ getHome: vi.fn() }));
vi.mock("../services/documentService", () => ({ default: service }));

import useHome from "./useHome";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

describe("useHome", () => {
  let root;
  afterEach(() => act(() => root.unmount()));

  it("keeps the newest answer when an older one arrives last", async () => {
    const answers = [];
    service.getHome.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    let home;
    function Probe() {
      home = useHome(true);
      return null;
    }
    root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Probe />));
    await act(async () => {
      home.reload();
    });

    await act(async () => answers[1]("newer"));
    await act(async () => answers[0]("older"));

    expect(home.data).toBe("newer");
  });
});
