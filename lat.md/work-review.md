# Work review

Needs review brings recent schedule outcomes, selected board tasks and live chat requests into one keyboard-accessible list. Opening an item reads its evidence without running work or acknowledging an Inbox delivery.

[[src/renderer/src/screens/Layout/Layout.tsx#Layout]] opens [[src/renderer/src/screens/Review/ReviewWorkspace.tsx]] from Inbox when supported and from Schedules otherwise. The two delivery actions in [[scheduled-jobs#Inbox delivery]] keep their existing semantics. An Office agent with an open request links to that same request on the current connection. World receives no review data.

The active owner is always present. Development and `VITE_REVIEW_PILOT=true` builds allow up to six saved connection and profile pairs, each with one optional board. Ordinary builds use only the current profile. Multi-machine rollout depends on independent host and operator acceptance.

## Duplicate identifiers and authority changes

[[src/renderer/src/screens/Review/reviewModel.ts#refreshSource]] obtains a main-issued owner revision around passive reads. Duplicate job, session, board and task identifiers on different machines cannot share an evidence key.

[[src/renderer/src/screens/Review/useReviewSources.ts#useReviewSources]] runs only while the review screen is mounted, with one read cycle per owner and a one-minute timer. Unavailable sources back off to two, four and eight minutes. A machine can respond while a particular source remains unavailable. Results can be partial even when every machine responds. A bounded list cannot establish that the entire account is clear.

## Independent polling

One offline owner backs off independently while the other continues minute-by-minute. Recovery restores the usual interval. Removing a watch or closing review ends its polling without launching a dashboard.

## Exact report and separate delivery

A successful execution with a delivery failure stays complete. The original output must match the selected job, run and execution regardless of a newer attempt.

[[scheduled-jobs#Review targets]] supplies limited history. [[src/renderer/src/screens/Review/ReviewEvidence.tsx#ReviewEvidence]] labels current destinations separately from delivery evidence. Agent output stays plain text. A retry or fresh run is outside this view. Output files without a canonical execution stay in Schedules.

## Evidence cancellation

Closing the view, selecting a different item or changing ownership retires pending evidence reads. A delayed response from the previous source must never replace the current report.

## Offline board recovery

An unavailable source can retain prior summaries as stale while its private target revision matches. A changed or unknown owner drops cached summaries. Opening a stale card offers a scoped refresh or reconnect before requesting its current details.

[[kanban#Read-only review]] uses the explicit board and task. [[src/renderer/src/screens/Kanban/Kanban.tsx#TaskEvidence]] shows the original read-only task information. The five newest supplied attempts appear separately. IDs shared across systems never imply a relationship between a task and a scheduled job.

## Opt in and fallback

Standard builds ignore additional saved owners. Watching a board requires an explicit selection. Users without the Inbox RPC reach the same review via Schedules and keep their existing delivery options.

## Confirmed disconnect

Removing a watch stops polling. Disconnecting SSH requires separate confirmation of the original target and affects all its profiles. Cancellation preserves the connection. Reconnect checks the same target before startup.

See [[connections#Test specifications#Guarded review reconnect]] for independent dashboard ownership and teardown.

## Bound request identities

[[src/renderer/src/screens/Review/useReviewRequests.ts#useReviewRequests]] shares request identifiers with the shell. It checks the live transcript and connection authority again before exposing details or navigating to the owning chat.

## Chat evidence lifetime

An answer by another viewer, a retired card, a closed chat or a change of owner invalidates the review action. Review never submits a reply. The original card retains its approval choices, confirmation and clarification rules.

The coverage count describes open conversations, not every running Agent session. The review does not infer pending requests from a session listing. See [[server-requests#Matching request replies]] and [[server-requests#Shared clarification receipts]].

## Live chat handoff

An inspection compares the latest main-process connection identity to the mounted chat before exposing private text. Only a folder explicitly chosen for this owner can appear. A folder restored by session ID alone may belong to another host.

## Inbox to chat

A review opened from Inbox focuses the existing approval in its retained chat. Navigating there must leave unrelated deliveries unread, send no response and avoid a second session resume.

## Device preferences and receipts

Watch preferences persist only connection and profile IDs and the optional board slug. A shared gateway's acknowledged reply records the owner, runtime session and request IDs, kind and time for the Completed view.

[[src/renderer/src/screens/Review/reviewReceipts.ts#recordReceipt]] keeps at most 80 device-local receipt records and ignores entries older than 30 days. Text, working folders, commands, choices, answers and credentials stay out of that store. Socket-only sends, rejected replies and competing resolutions cannot establish a receipt.

## Completed decisions

A confirmed approval or answer appears in Completed as a historical decision with a receipt. It cannot appear as a waiting request or present controls to submit again.

## Rehearsal

[The review smoke test](../scripts/verify-review-ui.mjs) exercises [[tests/fixtures/recovery.tsx]] using synthetic data in a disposable browser. This verifies renderer routing, responsive layout, exact output selection and a scoped reconnect. It does not qualify a deployment.
