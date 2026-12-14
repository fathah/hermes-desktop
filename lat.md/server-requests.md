# Agent blocking requests

Current Agent blocking prompts use peer-to-peer JSON-RPC while older Agents keep their notification and response-method protocol.

## Matching request replies

Replies return the exact server-issued ID on the socket that received the question; response frames never become new model turns or command calls.

[[src/shared/gateway-server-requests.ts#parseGatewayServerRequest]] identifies current frames. [[src/renderer/src/screens/Chat/dashboardGatewayClient.ts#DashboardGatewayClient]] advertises support, retains bounded pending requests and adapts approval and clarification requests to the existing chat presentation. Legacy notifications remain usable when an older Agent rejects the capability method.

## Request cancellation

Cancellation or a closed connection invalidates pending answers before late UI actions can grant permission or answer another session's question.

The client maps `request.cancel` to a request-specific expiry event. A disconnected or superseded socket cannot deliver questions or accept answers through a replacement socket.

## Resume restoration

Unanswered requests returned by resume or activation are restored only after the view adopts the matching runtime session identity.

The Agent's `open_requests` snapshot is authoritative for unanswered questions. Replayed requests can restore a card disabled by disconnect; duplicate live delivery cannot append another card. Legacy terminal-card replays remain closed.

Within one socket, settled IDs stay retired even when an older replay response arrives later. An outstanding approval's identity and choices cannot change behind its visible card. Clarification replay may add typed locked answers without changing its question set. A real reconnect clears socket-local tombstones so an answer lost with the connection can be restored.

Before runtime adoption, requests may wait for a create/resume handoff. Once the caller adopts a session, requests belonging to another session are explicitly declined with the not-shown code rather than left waiting.

If the last pending handoff fails or times out, buffered requests are reconciled against the retained owner immediately; requests without an adopted owner are declined instead of waiting indefinitely.

## Gateway reconnect

When a replay-capable gateway socket closes, chat reconnects to the same stored session and restores its run state without submitting the prompt again.

[[src/renderer/src/screens/Chat/hooks/useDashboardChatTransport.ts#useDashboardChatTransport]] requests `session.events.since` with the last replay epoch and sequence. When the Agent requires a fresh snapshot, chat fetches the stored transcript and resets its replay cursor. Otherwise it applies replay events for the adopted session. The resumed session snapshot supplies open approvals and clarifications and determines whether the chat should still show a running turn.

Recovery tries immediately and retries after 0.5, 1.5 and 4 seconds. A temporary outage keeps chat on the same transport. Only the current connection and conversation may resume. Leaving the chat cancels retries. If recovery fails, chat releases the busy state and shows how to reopen the conversation.

Standalone deployments advertise a process replay epoch. When that epoch is unchanged, they accept the prior runtime ID and `last_seen`. If it changed, chat reconciles stored history and uses any retained in-flight text on resume. Shared owners use the stored session ID and a per-session replay epoch.

## Reconnect session identity

Automatic recovery can only reattach to the saved session. A missing standalone session must not create a seeded replacement or leave the original conversation waiting. A subsequent user-initiated send retains its usual recovery path.

## Reply recovery after a replay gap

When replay cannot supply the missing events, the resumed snapshot can finish the active reply even if saved history is empty or stale.

[[src/renderer/src/screens/Chat/hooks/useDashboardChatTransport.ts#restoreSnapshotReply]] reconciles the full in-flight text with the visible prefix. An idle snapshot supplies the last assistant reply for the matching prompt. The snapshot sequence prevents a replayed delta from repeating the prefix. Tests exercise ordinary replay, interrupted and completed streams, temporary and persistent outages, and teardown during backoff.

## Unconfirmed prompt delivery

A disconnect before the submit receipt leaves delivery uncertain. Desktop checks the pending input, saved transcript and replayed completion for the same submission ID before warning the user.

Equal text from a second viewer cannot confirm the prompt. Desktop never automatically sends it again. The warning stays local to the chat.

## Competing approval responses

Two viewers can answer the same approval. The responding viewer waits for its receipt even if the settlement event arrives first. A losing response disables only that card and leaves the next approval available.

## Shared clarification receipts

Chat accepts a shared gateway’s `resolved` receipt whether it arrives before or after settlement. If another viewer wins, both card and composer answers close the question without interrupting the run.

## Unconfirmed shared replies

A shared approval or clarification needs a receipt for its exact prompt ID. Missing, mismatched or timed-out receipts disable the affected card and ask the user to reopen the chat to verify whether the owner still needs an answer.

[[src/renderer/src/screens/Chat/dashboardGatewayClient.ts#DashboardGatewayClient]] accepts only `resolved` and `already_resolved` for that ID. Either retires it even if the settlement event is lost. A duplicate event cannot authorize another attempt. Only an owner snapshot on resume can restore an unconfirmed request. The chat keeps the turn and other requests active without interrupting, retrying or recording a decision. Standalone replies and direct JSON-RPC server requests retain their existing behavior.

## Shared gateway session lifecycle

Chat negotiates the shared gateway from its ready event and keeps the correct session subscription, revision, and execution identity on that socket.

[[src/renderer/src/screens/Chat/dashboardGatewayClient.ts#DashboardGatewayClient]] releases a shared viewer with `session.detach` using its subscription ID. A detach leaves the owner's work running. Standalone dashboards continue to close their private runtime with `session.close`. Shared viewer creation uses source `gui`; shared model and workspace edits use the owner's revision and execution generation. Standalone calls retain their existing wire shape.

A gateway prompt snapshot or live event binds the prompt ID to its execution generation. Canonical approval and clarification replies include both IDs; actual Agent JSON-RPC server requests still receive a response with the original request ID.

When Agent requires confirmation for a model change, chat presents the returned explanation and sends the owner token only after the user confirms. A second confirmation request stops submission and requires a fresh selection.

## Shared gateway input queue

Busy text input uses the connected Agent's durable submit queue and displays the Agent's pending admissions.

Accepted prompts have unique submission IDs. The pending snapshot drives queue display, cancellation and resumption. Stop can hold the Agent queue when the peer advertises that capability. Drafts with attachments and standalone transport keep their existing Desktop queue.

### Mixed queue order

A busy chat queues attachments locally. Later text stays behind that local work until the queue drains. The component test pastes a file, sends a follow-up and checks that each prompt reaches the shared gateway once in order.

## Unsupported requests

Unsupported request methods receive an explicit error instead of silently leaving the Agent waiting; unavailable window-owned bridges decline with the Agent's not-shown code.

Password and secret values remain in the main-process relay. The renderer never renders or answers secret requests. New product surfaces such as onboarding and browser-vault management are not inferred from transport support.

## Submission runtime ownership

Prompt submission forwards session adoption through its authority wrapper, so current blocking requests belong to the runtime created or resumed for that prompt.

Model-options or command preflight can adopt an earlier runtime on the same socket. The first prompt must adopt its replacement before receiving clarification or approval requests. Tests run the actual gateway client through the React transport hook and verify a batch card produces a matching-ID reply, rather than a legacy response RPC.

Connection-authority and usage regressions retain the client's activation method in their fixtures, so the full submission path still exercises their teardown and accounting assertions.

## Superseded submission ownership

A submission that loses its turn or connection authority cannot rebind blocking-request ownership after a delayed session reply.

The wrapper checks submission ownership before forwarding activation, just as it checks every RPC response. A newer runtime keeps its pending clarification and can answer it; requests for an obsolete runtime are explicitly declined without appending a card.

## Batch clarification

One clarification card presents the Agent's question set and submits one answer map keyed by the original question IDs.

[[src/renderer/src/screens/Chat/ClarifyCard.tsx#ClarifyCard]] retains locked answers on replay, supports multiple selections and free text, and can skip unanswered questions. [[src/shared/gateway-server-requests.ts#gatewayClarifyResult]] validates the complete result only for a known current request; legacy literal answers are never parsed as protocol objects.

Selected multi-choice answers use the Agent's JSON-array string representation, while the card displays readable choice labels. Selection does not submit prematurely: Send or Ctrl/Command+Enter sends the whole form, and Skip preserves locked answers while leaving the rest null.

[[src/shared/gateway-server-requests.ts#normalizeGatewayClarifyQuestions]] bounds distinct question IDs, question text and choices before controls are created. [[src/shared/gateway-server-requests.ts#normalizeGatewayClarifyAnswers]] admits only typed, bounded answers for those IDs. IDs remain data, including prototype-looking names; malformed locks and oversized labels are rejected before presentation.

## Backend launch scope

Managed local Agent installations run the headless server while legacy installations retain their existing dashboard command and explicit profile isolation.

[[src/main/dashboard-launch.ts#buildLocalDashboardCliArgs]] selects `serve` only for a resolved managed runtime. The desktop owns only the child it launches; this compatibility slice does not change system-service ownership or introduce connection pooling.
