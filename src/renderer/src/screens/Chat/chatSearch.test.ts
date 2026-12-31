import { afterEach, expect, it, vi } from "vitest";
import { highlightChatMatch } from "./chatSearch";

afterEach(() => {
  vi.unstubAllGlobals();
});

// @lat: [[chat-performance#In-session search#Dynamic message highlighting]]
it("rebuilds highlights after Markdown changes without scrolling again and stops after cleanup", async () => {
  const highlights = new Map<string, Set<Range>>();
  vi.stubGlobal("CSS", { highlights });
  vi.stubGlobal(
    "Highlight",
    class extends Set<Range> {
      constructor(...ranges: Range[]) {
        super(ranges);
      }
    },
  );
  vi.stubGlobal(
    "Range",
    class extends Range {
      getBoundingClientRect(): DOMRect {
        return new DOMRect(0, 120, 50, 20);
      }
    },
  );
  const viewport = document.createElement("div");
  viewport.className = "chat-messages";
  const bubble = document.createElement("div");
  viewport.append(bubble);
  bubble.textContent = "match and match";
  const dispose = highlightChatMatch(bubble, "match", 1, 2);
  const current = (): Range | undefined =>
    highlights.get("chat-find-current")?.values().next().value;
  expect(current()?.startOffset).toBe(10);
  viewport.scrollTop = 42;

  const token = document.createElement("span");
  token.textContent = "match";
  bubble.replaceChildren("match and ", token);
  await Promise.resolve();
  expect(current()?.startContainer).toBe(token.firstChild);
  expect(viewport.scrollTop).toBe(42);

  const text = token.firstChild as Text;
  text.data = "unrelated";
  await Promise.resolve();
  expect(current()).toBeUndefined();
  expect(highlights.get("chat-find")?.size).toBe(1);
  text.data = "match";
  await Promise.resolve();
  expect(current()?.startContainer).toBe(text);
  expect(viewport.scrollTop).toBe(42);

  dispose();
  bubble.textContent = "match and match";
  await Promise.resolve();
  expect(highlights.size).toBe(0);
});
