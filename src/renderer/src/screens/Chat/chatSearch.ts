import { isBubbleMessage } from "./chatMessages";
import type { ChatMessage } from "./types";

export interface ChatMatch {
  id: string;
  text: string;
  offset: number;
  ordinal: number;
  sourceCount: number;
}

// The transcript can have hundreds of unmounted rows. Search the source once
// per query and keep just the selected match, even for a one-character query.
export function findChatMatch(
  messages: ChatMessage[],
  query: string,
  index: number,
): {
  count: number;
  match?: ChatMatch;
} {
  if (!query.trim()) return { count: 0 };
  const pattern = literalPattern(query);
  let count = 0;
  let match: ChatMatch | undefined;
  for (const message of messages) {
    if (!isBubbleMessage(message) || message.isSlashLoader || !message.content)
      continue;
    let ordinal = 0;
    for (const hit of message.content.matchAll(pattern)) {
      if (count <= index) {
        match = {
          id: message.id,
          text: message.content,
          offset: hit.index,
          ordinal,
          sourceCount: 0,
        };
      }
      ordinal++;
      count++;
    }
    if (match?.id === message.id) match.sourceCount = ordinal;
  }
  return { count, match };
}

function literalPattern(query: string): RegExp {
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
}

// Paint without changing the Markdown tree or the user's selection. A match
// in Markdown syntax (e.g. a link destination) still has a source excerpt.
export function highlightChatMatch(
  bubble: HTMLElement,
  query: string,
  ordinal: number,
  sourceCount: number,
): () => void {
  if (typeof Highlight === "undefined" || !CSS.highlights) return () => {};
  const pattern = literalPattern(query);
  const repaint = (): Range | undefined =>
    paintChatMatch(bubble, pattern, ordinal, sourceCount);
  const current = repaint();
  if (current) {
    const viewport = bubble.closest(".chat-messages");
    const rect = current.getBoundingClientRect();
    if (viewport && rect.height) {
      const view = viewport.getBoundingClientRect();
      viewport.scrollTop +=
        rect.top + rect.height / 2 - view.top - view.height / 2;
    }
  }
  // Lazy Markdown and syntax highlighting can replace the text nodes after
  // navigation. Rebuild ranges in this bubble without moving the reader.
  const observer = new MutationObserver(repaint);
  observer.observe(bubble, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  return () => {
    observer.disconnect();
    CSS.highlights.delete("chat-find");
    CSS.highlights.delete("chat-find-current");
  };
}

function paintChatMatch(
  bubble: HTMLElement,
  pattern: RegExp,
  ordinal: number,
  sourceCount: number,
): Range | undefined {
  const walker = document.createTreeWalker(bubble, NodeFilter.SHOW_TEXT);
  const highlights = new Highlight();
  let current: Range | undefined;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (
      node.parentElement?.closest(
        "button, .chat-bubble-actions, .chat-message-attachments, [aria-hidden=true]",
      )
    )
      continue;
    for (const hit of (node.textContent ?? "").matchAll(pattern)) {
      const range = new Range();
      range.setStart(node, hit.index);
      range.setEnd(node, hit.index + hit[0].length);
      if (ordinal-- === 0) current = range;
      else highlights.add(range);
    }
  }
  // A hidden URL or collapsed code block can shift the visible ordinal.
  // In that case only the source excerpt can identify the exact hit.
  if (highlights.size + (current ? 1 : 0) !== sourceCount) {
    if (current) highlights.add(current);
    current = undefined;
  }
  CSS.highlights.set("chat-find", highlights);
  if (current) {
    CSS.highlights.set("chat-find-current", new Highlight(current));
  } else {
    CSS.highlights.delete("chat-find-current");
  }
  return current;
}
