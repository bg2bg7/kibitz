import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("@suite/arbiter shell", () => {
  it("renders the offline shell with its initial loading state", () => {
    const html = renderToStaticMarkup(createElement(App));
    expect(html).toContain("Arbiter");
    expect(html).toContain("Offline-Capable PWA");
    expect(html).toContain('href="http://localhost:5170"');
    expect(html).toContain("Loading local club data");
  });
});
