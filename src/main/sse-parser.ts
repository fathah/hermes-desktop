/**
 * Extracted SSE parsing logic — testable without Electron or HTTP.
 */

import {
  chatToolEventFromPayload,
  chatToolProgressLabel,
  type ChatToolEvent,
} from "../shared/chat-stream";

export interface ParsedUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  cost?: number;
  rateLimitRemaining?: number;
  rateLimitReset?: number;
}

export interface SseCallbacks {
  onChunk: (text: string) => void;
  onToolProgress?: (tool: string) => void;
  onToolEvent?: (event: ChatToolEvent) => void;
  onUsage?: (usage: ParsedUsage) => void;
  onError?: (message: string) => void;
  onDone?: () => void;
}

/** Tool progress pattern: `emoji tool_name` or `emoji description` */
const toolProgressRe = /^`([^\s`]+)\s+([^`]+)`$/;

/**
 * Process a custom SSE event (e.g. hermes.tool.progress).
 * Returns true if the event was handled.
 */
export function processCustomEvent(
  eventType: string,
  data: string,
  cb: Pick<SseCallbacks, "onToolProgress" | "onToolEvent">,
): boolean {
  if (eventType === "hermes.tool.progress") {
    try {
      const payload = JSON.parse(data) as Record<string, unknown>;
      const toolEvent = chatToolEventFromPayload(payload);
      if (cb.onToolEvent) {
        cb.onToolEvent(toolEvent);
      }
      if (!cb.onToolEvent && cb.onToolProgress) {
        cb.onToolProgress(chatToolProgressLabel(toolEvent));
      }
      return !!cb.onToolProgress || !!cb.onToolEvent;
    } catch {
      /* malformed — skip */
    }
  }
  return false;
}

export interface SseDataResult {
  done: boolean;
  hasContent: boolean;
  error?: string;
}

/**
 * Process a single SSE data payload (after `data: ` prefix is stripped).
 * Returns parsing result.
 */
export function processSseData(
  data: string,
  cb: SseCallbacks,
  state: { hasContent: boolean; lastError: string },
): SseDataResult {
  if (data === "[DONE]") {
    if (state.hasContent) {
      cb.onDone?.();
    }
    return { done: true, hasContent: state.hasContent, error: state.lastError };
  }

  try {
    const parsed = JSON.parse(data);

    // Capture error responses forwarded through SSE
    if (parsed.error) {
      state.lastError = parsed.error.message || JSON.stringify(parsed.error);
      return { done: false, hasContent: state.hasContent };
    }

    const delta = parsed.choices?.[0]?.delta;

    // Extract usage from final chunk
    if (parsed.usage && cb.onUsage) {
      cb.onUsage({
        promptTokens: parsed.usage.prompt_tokens || 0,
        completionTokens: parsed.usage.completion_tokens || 0,
        totalTokens: parsed.usage.total_tokens || 0,
        cost: parsed.usage.cost,
        rateLimitRemaining: parsed.usage.rate_limit_remaining,
        rateLimitReset: parsed.usage.rate_limit_reset,
      });
    }

    if (delta?.content) {
      const content = delta.content.trim();
      // Legacy: Detect tool progress lines injected into content
      const match = toolProgressRe.exec(content);
      if (match && cb.onToolProgress) {
        cb.onToolProgress(`${match[1]} ${match[2]}`);
      } else {
        state.hasContent = true;
        cb.onChunk(delta.content);
      }
    }
  } catch {
    /* malformed chunk — skip */
  }

  return { done: false, hasContent: state.hasContent };
}

/**
 * Hold incomplete events across HTTP chunks and normalize line endings.
 */
export class SseEventBuffer {
  private pending = "";
  private previousChunkEndedWithCR = false;

  push(text: string, flush = false): string[] {
    if (text) {
      // A CR ends the line immediately. If its matching LF arrives later,
      // consume it before processing the next chunk's line endings.
      const start =
        this.previousChunkEndedWithCR && text.startsWith("\n") ? 1 : 0;
      this.previousChunkEndedWithCR = text.endsWith("\r");
      this.pending += text.slice(start).replace(/\r\n?/g, "\n");
    }
    const events = this.pending.split("\n\n");
    if (flush) {
      this.pending = "";
      this.previousChunkEndedWithCR = false;
    } else {
      this.pending = events.pop() ?? "";
    }
    return events;
  }
}

/** Parse the event and data fields from one complete SSE block. */
export function parseSseBlock(
  block: string,
): { eventType: string; data: string } | null {
  let eventType = "";
  const dataLines: string[] = [];
  for (const line of block.split(/\r\n|\r|\n/)) {
    const separator = line.indexOf(":");
    const field = separator < 0 ? line : line.slice(0, separator);
    const value =
      separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
    if (field === "event") eventType = value.trim();
    if (field === "data") dataLines.push(value);
  }
  return dataLines.length ? { eventType, data: dataLines.join("\n") } : null;
}
