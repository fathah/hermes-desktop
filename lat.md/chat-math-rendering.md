# Chat math rendering

Agent messages typeset `$$…$$` TeX through KaTeX, and a lone `$` is never maths, so price prose and shell variables stay literal.

[[src/renderer/src/components/AgentMarkdown.tsx]] hands `remark-gfm`, `remark-math` (with `singleDollarTextMath: false`) and `rehype-katex` to react-markdown, and imports `katex/dist/katex.min.css` for glyph metrics and bundled fonts. Every surface that renders through that component — agent bubbles, user messages, and the Discover detail pane — gets the same treatment.

## Double-dollar math renders through KaTeX

`$$` is both a block and an inline delimiter: a fence on its own lines renders centred display maths, a single-line `$$…$$` renders inline at text size.

`remark-math` tokenises inside micromark, so it sees the raw source before CommonMark escape processing and backslashes inside a recognised formula reach KaTeX intact. A fence becomes a block `math` node that rehype-katex renders as `.katex-display`; a single-line `$$…$$` becomes `inlineMath`, which micromark does not treat as display, so it renders a `.katex` span inside the paragraph.

## Single dollar signs stay literal

`singleDollarTextMath: false` removes the single-`$` opener from the tokenizer, so `$…$` never becomes a formula.

Prices (`$50`, `R$ 86,05`), shell variables (`$HOME`) and single-dollar formulas (`$x^2$`) therefore stay text with no escape pass and no currency heuristic — the ambiguity is removed at the tokenizer instead. The cost is that `$…$` inline maths and `\(…\)`/`\[…\]` delimiters are not rendered at all.

## Display math scrolls inside the bubble

KaTeX sizes display math to its content, so a wide matrix would stretch the transcript; the bubble scrolls it instead.

`.chat-markdown .katex-display` sets `overflow-x: auto` with `overflow-y: hidden`. Wrapping is not an option: KaTeX cannot reflow `pmatrix`-style rows.
