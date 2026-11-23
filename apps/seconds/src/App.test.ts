import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";

describe("@suite/seconds shell", () => {
  it("renders Hello World placeholder with Offline-Capable PWA badge and link back to Kibitz homepage", () => {
    const html = renderToStaticMarkup(createElement(App));
    expect(html).toContain("Hello, World!");
    expect(html).toContain("Offline-Capable PWA");
    expect(html).toContain('href="http://localhost:5170"');
  });
});
