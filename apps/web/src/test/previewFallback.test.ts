import { describe, expect, it } from "vitest";
import {
  renderDocumentPreviewHtml,
  renderLatexPreview,
  renderMarkdownPreview,
} from "@cvgood/shared";

describe("offline Markdown preview renderer", () => {
  it("renders headings, emphasis, lists, code, links and tables instead of raw Markdown", () => {
    const html = renderMarkdownPreview(
      [
        "# Alex Morgan",
        "",
        "**Senior** engineer with *impact* and `TypeScript`.",
        "",
        "- Built a [platform](https://example.com) for teams",
        "- Shipped **40%** faster releases",
        "",
        "```ts",
        "const x = 1 < 2;",
        "```",
        "",
        "| Role | Years |",
        "| --- | --- |",
        "| Lead | 3 |",
      ].join("\n"),
    );

    expect(html).toContain("<h1>Alex Morgan</h1>");
    expect(html).toContain("<strong>Senior</strong>");
    expect(html).toContain("<em>impact</em>");
    expect(html).toContain("<code>TypeScript</code>");
    expect(html).toContain('<a href="https://example.com">platform</a>');
    expect(html).toContain("<ul><li>");
    expect(html).toContain("<strong>40%</strong>");
    expect(html).toContain('const x = 1 &lt; 2;');
    expect(html).toContain("<table><thead><tr><th>Role</th><th>Years</th></tr></thead>");
    expect(html).toContain("<td>Lead</td>");
  });

  it("escapes raw HTML and blocks javascript links", () => {
    const html = renderMarkdownPreview('<script>alert("x")</script>\n\n[x](javascript:alert(1))');
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("javascript:alert");
  });
});

describe("offline LaTeX preview renderer", () => {
  it("renders sections, lists, tables and inline formatting without TeX noise", () => {
    const tex = String.raw`\documentclass{article}
\usepackage[margin=1in]{geometry}
\begin{document}
\section{Experience}
\textbf{Senior Engineer} at \emph{Acme} -- \href{https://acme.test}{acme.test}

\begin{itemize}
\item Led the \textbf{platform} team
\item Reduced latency by 40\%
\end{itemize}

\begin{tabular}{ll}
Role & Years \\
Lead & 3 \\
\end{tabular}
\end{document}`;
    const html = renderLatexPreview(tex);

    expect(html).toContain("<h2>Experience</h2>");
    expect(html).toContain("<strong>Senior Engineer</strong>");
    expect(html).toContain("<em>Acme</em>");
    expect(html).toContain('<a href="https://acme.test">acme.test</a>');
    expect(html).toContain("<ul><li>");
    expect(html).toContain("40%");
    expect(html).toContain("<table>");
    expect(html).not.toContain("\\documentclass");
    expect(html).not.toContain("\\usepackage");
    expect(html).not.toContain("\\textbf");
    expect(html).not.toContain("\\begin");
  });
});

describe("renderDocumentPreviewHtml", () => {
  it("wraps rendered content in a styled A4 preview document", () => {
    const html = renderDocumentPreviewHtml("My CV", "markdown", "# Hello\n\nWorld");
    expect(html).toContain("<!doctype html>");
    expect(html).toContain("@page { size: A4; margin: 15mm; }");
    expect(html).toContain("<title>My CV</title>");
    expect(html).toContain("<h1>Hello</h1>");
    expect(html).toContain("<p>World</p>");
  });

  it("shows a helpful placeholder for empty documents", () => {
    const html = renderDocumentPreviewHtml("Empty", "markdown", "");
    expect(html).toContain("Nothing to preview yet");
  });
});

describe("offline LaTeX preview renderer — document structure", () => {
  it("drops preamble noise and renders nested lists, line breaks and dashes", () => {
    const tex = String.raw`\documentclass[11pt]{article}
\usepackage[a4paper,margin=1in]{geometry}
\title{My CV}
\begin{document}
\section*{Jane Doe}
\noindent\textbf{Senior Engineer}\\
Email: jane@example.com
\section{Experience}
\begin{itemize}
  \item \textbf{Acme} --- Senior Engineer (2020--2024)
  \begin{itemize}
    \item Built \emph{things} with \texttt{TypeScript}.
  \end{itemize}
  \item \href{https://example.com}{Website}
\end{itemize}
\end{document}`;
    const html = renderLatexPreview(tex);
    expect(html).not.toContain("{article}");
    expect(html).not.toContain("{document}");
    expect(html).not.toContain("{geometry}");
    expect(html).toContain("<h2>Jane Doe</h2>");
    expect(html).toContain("<h2>Experience</h2>");
    expect(html).toContain("<strong>Senior Engineer</strong><br>");
    expect(html).toContain("— Senior Engineer (2020–2024)");
    // Nested itemize renders as a nested list inside the parent item.
    expect(html).toMatch(/<li><strong>Acme<\/strong>.*<ul><li>Built <em>things<\/em> with <code>TypeScript<\/code>\.<\/li><\/ul><\/li>/);
  });

  it("renders a single-line document and strips braces from document-wide commands", () => {
    const html = renderLatexPreview(String.raw`\documentclass{article}\begin{document}\section{A}\textbf{B}\end{document}`);
    expect(html).toContain("<h2>A</h2>");
    expect(html).not.toContain("{article}");
    expect(html).not.toContain("{document}");
  });
});
