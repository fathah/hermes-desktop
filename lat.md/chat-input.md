# Chat Input

The chat composer keeps message entry and its supporting controls inside one accessible, visually unified surface.

## Prompt direction

The textarea uses native automatic direction and plain-text bidi handling so mixed Arabic, Hebrew, Persian and English prompts display in their reading order while preserving the submitted text.

[[src/renderer/src/screens/Chat/ChatInput.test.tsx]] checks that the actual textarea declares automatic direction and submits a mixed-language, multiline prompt verbatim. The shared renderer's message-direction behavior is described in [[rtl-chat#Bidirectional message rendering]].

## Animated composer border

The composer uses a theme-aware decorative beam without changing its keyboard, attachment, voice, or submission behavior.

[[src/renderer/src/screens/Chat/ChatInput.tsx#ChatInput]] places `border-beam` beside `.chat-input-wrapper` in a shared shell, using the contained `pulse-inner` size, monochrome palette, and `0.7` strength. Theme colors follow the resolved Hermes theme appearance rather than the operating-system preference.

The beam is an absolutely positioned, non-interactive decoration whose generated CSS disables animation for `prefers-reduced-motion`. Its internal clipping cannot clip toolbar popovers because the interactive composer is a sibling; the shared shell carries focus styling and keeps overflow visible.

### Uses the requested beam preset

The ChatInput integration test verifies the requested preset, strength, and theme while ensuring the beam is decorative and not an overflow-clipping ancestor of the textarea or toolbar.

[[src/renderer/src/screens/Chat/ChatInput.test.tsx]] protects the component boundary and configuration without coupling tests to the dependency's generated animation CSS.

## Attachment capacity

The composer counts only attachments successfully prepared for a message toward its per-message limit.

[[src/renderer/src/screens/Chat/attachmentUtils.ts#processFiles]] validates each candidate before it occupies a slot, allowing later valid files to use capacity left by rejected files.

### Rejected files do not consume slots

A rejected file followed by a valid file can still fill the final available attachment slot.

[[src/renderer/src/screens/Chat/attachmentUtils.test.ts]] covers an oversized text file followed by a valid text file when one slot remains.

## Attachment order

Composer attachments can change order by dragging a grip to another chip or pressing an arrow key while a grip has focus.

[[src/renderer/src/screens/Chat/ChatInput.tsx#ChatInput]] moves attachments by ID so changes to the staged list during a drag preserve the intended source and target. A private drag format separates chip reordering from operating-system file drops.

### Drag feedback follows the active target

The composer clears the target outline when the pointer leaves a chip, avoids outlining the source, and clears drag feedback on drop or drag end.

### Keyboard reordering preserves accepted snapshots

Arrow keys change the staged order with focus on the moved grip. A pending send keeps its original order and clears only the attachment IDs it submitted when accepted. Reordering the same staged files cannot admit a duplicate send.

The grip uses the shared inset keyboard focus treatment, with increased contrast and forced-color modes covered by [[tests/focus-outline.test.ts]].

### External file drops retain their route

Dropping an operating-system file over an attachment chip reaches the outer file-drop handler without reordering staged files.

## Submission acknowledgement

The composer clears only an accepted submission snapshot. Refused Send, Quick Ask and slash selections keep their draft and staged files and show the rejection for retry.

[[src/renderer/src/screens/Chat/ChatInput.tsx#ChatInput]] awaits the parent admission callback, suppresses duplicate pending payloads, and preserves later edits or added files when an earlier submission succeeds. Composer resets and run/profile scope changes fence obsolete acknowledgements. Validated Legacy dispatch acknowledges admission without waiting for its streamed reply; native transport retains its existing handled-result contract.

### Refusal preserves text and attachments

Actual composer Send and Quick Ask keep the exact draft and prepared attachment after a rejected callback, display its error, and allow retry without dispatching the same pending payload twice.

### Accepted snapshots preserve newer drafts

An accepted earlier submission removes only its staged files and leaves a newer draft or file intact. An imperative composer reset also excludes delayed acknowledgements.

## Attachment compression dimensions

Each downsampling step applies its cumulative scale to the original image once. The 64-pixel minimum checks the next actual dimensions, allowing useful smaller attachments instead of rejecting them early.

[[src/renderer/src/screens/Chat/attachmentUtils.ts#compressImageToFit]] preserves the size target and alpha format policy. [[src/renderer/src/screens/Chat/imageCompression.test.ts]] verifies continued reduction to 104 pixels and refusal when a sub-64-pixel image would be required.
