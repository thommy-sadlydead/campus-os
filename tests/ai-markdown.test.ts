import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AiMarkdown } from "@/components/AiMarkdown";

const draw = (text: string) => renderToStaticMarkup(createElement(AiMarkdown, null, text));

describe("AiMarkdown", () => {
  it("never loads a picture, however it's written", () => {
    for (const text of [
      "![chart](https://example.com/p.png?d=secret)",
      "![](https://example.com/p.png)",
      "![chart][1]\n\n[1]: https://example.com/p.png",
      "[![chart](https://example.com/p.png)](https://example.org)",
      "| a |\n| - |\n| ![chart](https://example.com/p.png) |",
      '<img src="https://example.com/p.png">',
    ]) {
      const html = draw(text);
      expect(html).not.toContain("<img");
    }
    expect(draw("![chart](https://example.com/p.png)")).toBe("<p><span>[Image: chart]</span></p>");
    expect(draw("![](https://example.com/p.png)")).toBe("<p><span>[Image]</span></p>");
  });

  it("draws everything else as before", () => {
    const html = draw("## Enzymes\n\n**Bold** and [a link](https://example.org)\n\n| a | b |\n| - | - |\n| 1 | 2 |");
    expect(html).toContain("<h2>Enzymes</h2>");
    expect(html).toContain("<strong>Bold</strong>");
    expect(html).toContain('<a href="https://example.org">a link</a>');
    expect(html).toContain("<td>1</td>");
  });
});
