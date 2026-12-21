# Chat message-list rendering performance

Typing must stay fast no matter how long the conversation is. Layout cost is bounded by CSS containment plus one batched textarea measurement; React-tree cost by transcript windowing and coalesced streaming commits (issue #748).

The symptom this guards against: in conversations with many messages, each keystroke took up to ~2.6s with an empty JS profile — the cost was entirely in Chromium's layout engine, recalculating the whole transcript on every keystroke. CPU and memory were normal; new sessions were instant. CSS containment fixed the layout half; the React half (reconciling every row on every streaming delta) is fixed by the windowing and delta coalescing described below.

## Transcript windowing

Long transcripts start with the newest [[src/renderer/src/screens/Chat/MessageList.tsx#TRANSCRIPT_WINDOW]] rows (100). Earlier rows collapse behind a "Show N earlier messages" button, bounding mounted rows while following output.

The window cut is computed per render in [[src/renderer/src/screens/Chat/MessageList.tsx]] with the following constraints:

- **Never slice out the newest bubble.** The newest visible bubble owns the last-row marker (active avatar, approval bar), so the cut clamps to its index even when a longer-than-window run of reasoning/tool rows trails it.
- **Don't split a tool run — within a bound.** The cut nudges back to the start of a contiguous tool_call/tool_result run so a ToolActivityGroup isn't cut in half, but the walk is bounded to one window: a pathological run of hundreds of tool rows splits at the bound instead of re-mounting the whole transcript (which would silently defeat the cap for exactly the agentic sessions #748 targets).
- **Don't fake a turn at the cut.** Avatar grouping consults the hidden row just above the cut (`beforeWindow`), so a mid-turn cut doesn't render a spurious avatar.

Expansion adds a budget of extra rows while following the latest output. Scrolling up pins the first mounted message by ID, preserving the text being read as new rows arrive; returning to the bottom resumes the sliding window. Each button click derives its budget from the effective cut so a tool-run adjustment cannot prevent progress.

### Reading history during streaming

New streamed rows cannot unmount the older message being read. The history boundary stays pinned until the reader returns to the bottom, where the normal window budget applies again.

A pinned boundary is not repeatedly nudged backward through a long tool run.

### Pending interaction visibility

Unresolved approval and clarification cards remain mounted even when later output exceeds the normal window. Resolving a card releases that exception so old controls can collapse with history.

### Scroll-driven auto-expansion

Scrolling near the top marker auto-reveals the next window (IntersectionObserver, 300px top rootMargin); the button stays as a fallback. A pre-paint `scrollTop` adjustment keeps the content being read in place when rows are prepended.

Two timing rules keep this correct:

- The observer is recreated after every expansion (`extraRows` is an effect dependency). IntersectionObserver only reports *transitions*, so after revealing content shorter than the rootMargin (e.g. a tool run folding into one collapsed group) a persistent observer would go silent; re-observing delivers a fresh initial entry.
- History loads scroll to the bottom **instantly**, not smoothly ([[src/renderer/src/screens/Chat/hooks/useChatScroll.ts#useChatScroll]]). A smooth multi-frame scroll from the top races the observer's first callback (the marker is still in view), and the expansion's scroll restore would abort the smooth scroll and strand the view mid-transcript.

Windowing behavior is specified by [[src/renderer/src/screens/Chat/MessageList.test.tsx]].

## Bottom follow ownership

Following output is reader intent, not a fresh distance check after every layout change. The chat stays at the latest output until the reader scrolls upward, and offers an explicit return control.

[[src/renderer/src/screens/Chat/hooks/useChatScroll.ts#useChatScroll]] observes both the viewport and the block-flow transcript wrapper. Streaming commits and asynchronous media, folding, viewport, and content-visibility layout changes schedule at most one animation-frame write using the latest container dimensions. History loads still jump instantly before transcript expansion observers run. Programmatic streaming writes are instant rather than smooth, so intermediate animation positions cannot falsely disable follow.

A growing row can increase the bottom distance without changing row count or scroll position; that alone does not revoke following. Upward scrolling or upward wheel/keyboard input pauses it, including small movements inside the bottom tolerance. Only downward re-entry within that threshold, submitting a new user turn, or pressing Jump to latest resumes it. Editing navigation keys inside input, textarea, select or contenteditable controls retain their editor behavior. The wrapper retains existing block flow and history-window ancestors, with the return control outside the observed content so showing it cannot change transcript height. It uses the English resource with the existing locale fallback policy.

Only an empty transcript gives its wrapper a definite viewport height, preserving the existing empty Chat centering. Message-bearing content keeps natural block height so resize observation detects growth; the new wrapper does not reintroduce a flex transcript layout.

### Smooth intermediate positions retain following

Actual hook tests simulate native intermediate smooth-scroll events and successive same-row token updates. The latest coalesced bottom target remains visible rather than leaving the stream at its obsolete animation target.

### Existing rows and viewport resizing

An unchanged message array can gain height asynchronously. Observing content and viewport bounds follows that growth while coalescing repeated notifications into one frame.

### Reading earlier output and explicit return

Intentional upward scrolling preserves the earlier viewport through content growth. Jump to latest resumes following and subsequent resize updates stay pinned.

### Native bottom re-entry

A reader who scrolls back to the bottom resumes following without needing the return control, preserving native scrollbar behavior.

### Scope and unmount cleanup

Conversation, connection, profile, and accepted settings changes establish a fresh scroll scope. Old observers, listeners, and scheduled frames are disconnected or cancelled before new history pinning or unmount.

### Upward input cancels queued follow

Upward wheel input can precede its native scroll event. It cancels the pending following frame immediately so a queued layout update cannot defeat the reader's gesture.

### New user turn resumes following

Adding a newly submitted user row resumes following after reading older content, preserving the existing send behavior.

### Actual Chat control and transcript observation

The actual Chat component supplies the viewport and transcript observer refs and scope. Its return control preserves a paused viewport, jumps to the current bottom, disappears when following resumes, and releases its observer on unmount.

### Small upward gesture remains paused

Small upward wheel or scrollbar movements override the bottom tolerance and remain paused during subsequent output growth. An actual downward return resumes following.

### Editing keys remain with their editor

Bubbled navigation keys from input, textarea, select and nested contenteditable controls do not revoke following while the reader is editing an answer.

### Nonediting navigation still pauses

Upward navigation outside an editing control continues to pause following, retaining native keyboard reading behavior.

### Native bottom clamp retains following

Content-visibility layout can shrink absolute scrollTop while clamping the view at its actual bottom. A subpixel bottom correction retains follow; a small upward reading gap remains paused.

## Streaming delta coalescing

Streaming events arrive many times per second and each `setMessages` costs a window reconciliation, so the dashboard transport applies deltas to the transcript ref synchronously and commits to React once per animation frame at most.

See [[chat-commands#Streaming source-of-truth ref]] for the ownership rules that make this safe.

## Off-screen rows are skipped with content-visibility

Every transcript row (`.chat-message`) sets `content-visibility: auto` with `contain-intrinsic-size: auto 120px`, so the browser skips layout and paint for off-screen rows. That turns a forced reflow from O(all messages) into O(visible rows).

The rule lives on `.chat-message` in the renderer stylesheet (`src/renderer/src/assets/main.css`). That class is shared by user/agent bubbles, the reasoning and tool-activity rows, and the typing indicator (see [[src/renderer/src/screens/Chat/MessageList.tsx]] and [[src/renderer/src/screens/Chat/MessageRow.tsx]]), so one rule covers every heavy row.

The `auto` keyword in `contain-intrinsic-size` makes the browser remember each row's real measured height after it renders once, so the scrollbar and scroll position stay accurate; the `120px` is only the first-paint estimate for never-yet-rendered rows.

### Paint containment and the hover timestamp

`content-visibility` implies paint containment, which clips anything drawn outside the row's box — including the hover timestamp that sits below the bubble.

The timestamp (`.chat-bubble-time`) used to overflow ~15px below the bubble and would be clipped. It now sits at `bottom: 1px` inside the row's `padding-bottom: 16px`, so it stays visible while still appearing just under the bubble.

### Fullscreen overlays inside rows must portal to body

Paint containment also makes each row a containing block for `position: fixed` descendants — a fullscreen overlay rendered inline inside a row gets trapped and clipped to the row's box instead of covering the viewport.

The image zoom lightboxes in [[src/renderer/src/components/MediaImage.tsx]] and [[src/renderer/src/components/AttachmentChip.tsx]] hit exactly this: `.chat-image-preview-backdrop` is `position: fixed; inset: 0`, and rendered inline it appeared as a clipped strip inside the message row. Both now render through `createPortal(…, document.body)`. Any future overlay spawned from within a transcript row must do the same.

Both lightboxes share [[src/renderer/src/hooks/useLightboxClose.ts#useLightboxClose]] for Escape handling. It listens in the capture phase and stops propagation because the lightbox is the topmost modal: other overlays (e.g. the FileViewer panel) bind document-level bubble-phase Escape listeners, and without the capture+stop one keypress would close both the lightbox and the panel behind it.

## Block flow, not a flex column

The scroll container `.chat-messages` is block flow, not a flex column. A flex column measures each child to lay itself out, which defeats `content-visibility` and reports a wrong `scrollHeight`.

A correct `scrollHeight` matters because [[src/renderer/src/screens/Chat/hooks/useChatScroll.ts#useChatScroll]] uses `scrollHeight - scrollTop - clientHeight` to decide whether the view is pinned to the bottom; a wrong value would break auto-scroll.

The flex `gap` that previously spaced rows is replaced by per-row spacing: `.chat-message` carries `padding-bottom: 16px` (which also provides the timestamp's room), and non-message children that lack it (`.chat-clarify`) carry an equivalent `margin-bottom`. Block flow also moves alignment from `align-self` to `margin-left: auto` for user rows, and the empty state fills height with `min-height: 100%` instead of `flex: 1`.

## Textarea auto-resize avoids per-keystroke reflow

The composer textarea auto-grows to its content. Reading `scrollHeight` to size it forces a layout flush, so it runs once per committed value in a `useLayoutEffect` keyed on the input string, not on every keystroke.

In [[src/renderer/src/screens/Chat/ChatInput.tsx]] every path that changes the value (typing, history recall, voice transcription, and the imperative `setText`/`appendText`) goes through `setInput`, so the layout effect is the single owner of resizing — the other paths only set the caret and focus. Combined with the row-level `content-visibility`, the one measurement per keystroke stays O(visible rows).

The textarea opts out of the app-wide inset focus shadow and brightness filter because `.chat-input-wrapper:focus-within` already provides the composer's visible focus treatment. This avoids a redundant rectangular outline while preserving keyboard focus visibility.

### Composer growth cap

The textarea grows to 200 pixels before scrolling. The layout effect and CSS share this limit. The composer test verifies growth above the previous cap, the maximum height, and shrinking when the draft gets shorter.

## Slash command palette uses fixed-row virtualization

Large Agent command catalogs must not make opening, filtering, scrolling, or keyboard navigation proportional to the number of mounted command elements.

[[src/renderer/src/screens/Chat/slash/virtualSlashCommands.ts#createSlashCommandVirtualLayout]] converts the filtered catalog into fixed-height category and command rows. The scroll viewport mounts only intersecting rows plus four command-row heights of overscan, found from the ordered layout with a binary search.

The fixed heights are an invariant shared with the `.slash-menu-item` and `.slash-menu-group-label` styles. Changing either visual height requires updating the corresponding layout constant so calculated scroll positions and the virtual canvas remain accurate.

Arrow-key selection does not query or measure command DOM nodes. [[src/renderer/src/screens/Chat/ChatInput.tsx]] computes the selected row's offset and adjusts the list scroll position only when that row leaves the viewport, including wraparound from the first command to the last.

Search text is normalized when the command catalog or locale changes. The virtual canvas uses layout and paint containment, and the modal overlay avoids backdrop blur so opening the palette does not trigger a full-window blur pass.

### Localized command search

Slash search matches the displayed description, English description and command name. Changing the locale updates matches for the active query while preserving native command names and their ranking.

### Selection survives catalog shrinkage

If an updated command catalog removes highlighted rows, the active index is clamped to a visible option. Keyboard navigation and confirmation use the same displayed option.

## Table-heavy transcript heap profile

Renderer memory changes require real Chromium heap evidence before a retention fix is attempted; long transcripts legitimately retain their mounted DOM.

Issue #883 was profiled with production `MessageRow`/`AgentMarkdown` rendering and heap snapshots at baseline, 5 table-heavy turns, 50 turns, and after unmount. Used heap rose from 2.50 MB to 6.68 MB while 17,169 transcript nodes were live, then fell to 4.05 MB and 19 nodes after unmount. Detached-node count stayed flat at five after content was mounted and after unmount, so the run did not reproduce a detached DOM leak; the growth was live transcript DOM.

The profile did expose a redundant network request rather than retained objects. [[src/renderer/src/screens/Chat/hooks/useDashboardChatTransport.ts#useDashboardChatTransport]] now reuses the first `model.options` response when no slash command changed model state, while retaining the second read after `slash.exec` because commands can mutate the active model. [[src/renderer/src/screens/Chat/hooks/useDashboardChatTransport.test.tsx]] protects the one-read path.

## In-session search

Ctrl+F or Cmd+F searches user and assistant message source in the active conversation. Enter and Shift+Enter cycle through literal, case-insensitive matches, including earlier rows outside the transcript window.

[[src/renderer/src/screens/Chat/chatSearch.ts#findChatMatch]] excludes tool results, transient command loaders and non-bubble rows. [[src/renderer/src/screens/Chat/MessageList.tsx#MessageList]] previews an older match above the history control while keeping the normal transcript window and pending interactions mounted. Only explicit history expansion grows the window during a preview. Search pauses following before scrolling and leaves **Jump to latest** available.

[[src/renderer/src/screens/Chat/chatSearch.ts#highlightChatMatch]] paints text ranges in the current bubble without changing the Markdown tree or clipboard selection. A marked source excerpt also reveals matched Markdown syntax that has no visible text. Escape closes search and returns to the composer with its existing draft.

### Focus during streaming

When a reply finishes, search keeps focus so Enter navigates without sending a draft. Visible modals take precedence over Find. During IME composition, Enter and Escape stay with the input method.

### Dynamic message highlighting

When syntax coloring replaces the selected message’s text nodes, search refreshes its highlights without scrolling again. Closing search or navigating away disconnects the observer and removes the ranges.
