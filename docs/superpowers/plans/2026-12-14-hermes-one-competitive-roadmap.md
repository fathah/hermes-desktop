# Hermes One competitive roadmap

December 14, 2026 · Product proposal · No release commitments

**Make Hermes One the fastest way to find and resolve unfinished work across machines you own.** Start with people running recurring jobs on a laptop and at least one VPS, SSH host or remote gateway. Give single-machine users the same review experience from day one.

The first question after opening Hermes One should be easy to answer. **What needs me, what already happened, and what can I safely do next?** The test is whether people finish that job faster and with fewer mistakes than in official Desktop, including with its plugins.

## The demonstration to build

An operator opens Hermes One in the morning. Two agents named `research` ran overnight. One finished a report but failed to deliver it. Another is waiting for permission. A third machine went offline.

| Needs review | What Hermes One should show | Next action |
| --- | --- | --- |
| VPS · research · Daily report | **Report complete · delivery failed**. Show the original output, destination, and last confirmed delivery state. | Open the saved report. Do not run the job again. |
| Laptop · research · Data cleanup | **Waiting for approval**. Show the requested change, working folder and requesting session. | Review in the original chat. A decision made elsewhere retires the request here. |
| Build host · release · Packaging | **Offline · last checked 08:42**. Show the last known blocked task as stale. | Reconnect this host alone. Inspect the current task and its latest run before acting. |

One keyboard-accessible list opens the evidence beside it. After reconnect or restart, the operator can see which decisions reached the owning Agent. Office can show the same states on the corresponding agents. No 3D view or Hermes One account is required to review local work.

## What the comparison gets wrong

The public baselines are [Hermes One v0.7.9](https://github.com/fathah/hermes-desktop/releases/tag/v0.7.9) and [Nous v1.0.3](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.3). The sibling checkout was at [8ffd76a134](https://github.com/NousResearch/hermes-agent/tree/8ffd76a1347fe1d636cddb2491f67c2b1c562fca/apps/desktop) from December 3, so this review also checks newer tagged code and official documentation. These are source and release observations. Performance and usability remain unmeasured.

| Area | Evidence and planning consequence |
| --- | --- |
| Engine and CLI | Both use Hermes Agent and Electron. Matching homes and profiles can share state. Neither a shared repository nor a protocol number proves coverage of every CLI workflow. Check actual capabilities and test coexistence before recommending people switch freely. See [Nous Desktop](https://github.com/NousResearch/hermes-agent/blob/v1.0.3/apps/desktop/README.md) and [One compatibility policy](../../../lat.md/agent-capabilities.md). |
| Backups and diagnostics | One already offers [backup and import](https://github.com/fathah/hermes-desktop/blob/v0.7.9/src/renderer/src/components/settings/DataPane.tsx), [debug output](https://github.com/fathah/hermes-desktop/blob/v0.7.9/src/renderer/src/components/settings/AboutPane.tsx) and logs. Nous distinguishes [portable profile sharing](https://github.com/NousResearch/hermes-agent/blob/v1.0.3/apps/desktop/src/store/profile-share.ts) from [full backups and cloud transfer](https://hermesagent.com/docs/user-guide/backup-and-transfer). Full archives may include credentials. |
| Cloud | [One v0.7.9](https://github.com/fathah/hermes-desktop/blob/v0.7.9/src/main/agent-sync.ts) already syncs color, persona, MEMORY.md and provider/model for signed-in Local profiles. It resolves simultaneous edits by timestamp. Sessions, skills and schedules fall outside that scope. Nous hosts running agents and supports transfer with undo. Hosting, transfer and continuous sync are separate promises. |
| Multiple machines | One has [named connections and scoped chat identity](../../../lat.md/connections.md), including SSH and Docker. [One SSH tunnel at a time](../../../src/main/dashboard.ts) limits concurrent work. [Nous keeps gateways connected](https://hermesagent.com/docs/user-guide/multi-connection-desktop), including SSH, with background streams. A machine selector alone would leave this gap open. |
| Agents and browser access | One's [Bot Groups](../../../lat.md/bot-groups.md) are opt-in and Local-only. Its [subagent controls](../../../lat.md/subagents.md) are useful today. Nous has [cross-machine groups and routing](https://hermesagent.com/docs/user-guide/bot-mode), [Agent Screen on supported Linux hosts](https://hermesagent.com/docs/user-guide/features/bot-screen) and [Web Access](https://hermesagent.com/docs/user-guide/desktop). One's page preview and messaging bridges serve different jobs. |
| Memory and workspace | One already has [memory and persona editing, providers, Kanban and Discover](https://hermesone.org/preview), plus annotated previews and Office. Direct Remote memory editing is limited. Nous has a [memory timeline and Star Map](https://hermesagent.com/docs/user-guide/features/memory) and a broad workspace. Prioritize showing what changed before a failed run over building another graph. |
| Performance | [One pauses hidden Office rendering](../../../lat.md/office-rendering.md). A [Linux idle GPU report](https://github.com/fathah/hermes-desktop/issues/852) deserves reproduction. Neither fact establishes which app is faster or why. Benchmark both packaged clients. |

**The strongest competing workflow is easy to miss.** Nous already ranks agents by [pending input and failures](https://github.com/NousResearch/hermes-agent/blob/v1.0.3/apps/desktop/src/app/chat/sidebar/use-agent-sidebar-attention.ts). Its built-in [scheduled Inbox](https://github.com/NousResearch/hermes-agent/blob/v1.0.3/apps/desktop/src/store/inbox.ts) follows the active profile and [Kanban](https://github.com/NousResearch/hermes-agent/blob/v1.0.3/apps/desktop/src/plugins/kanban/api.ts) follows a gateway. The optional [desktop-inbox plugin](https://hermesagent.com/marketplace/desktop-inbox) already collects questions, blocked cards and failed jobs. Our hypothesis rests on cross-machine recovery, trustworthy outcomes and ease of setup. Test it against that plugin.

## Start from the right build

At review time, [One main at 9b83c8c4](https://github.com/fathah/hermes-desktop/commit/9b83c8c4c4520928c9b915fa7b25063a95906a91) was 173 commits beyond v0.7.9. It includes a [profile-scoped Inbox and separate execution and delivery outcomes](../../../lat.md/scheduled-jobs.md), plus [shared-session recovery and queue handling](../../../lat.md/server-requests.md). Reuse these. Do not advertise them as v0.7.9 features.

The [main installer at that revision](https://github.com/fathah/hermes-desktop/blob/9b83c8c4c4520928c9b915fa7b25063a95906a91/src/main/installer-download.ts) targets Agent v0.23.1 for fresh installs. The working branch at `10aa2b68` targets v1.0.2. [Recorded v1.0.3 checks](../../../lat.md/compatibility-validation.md) exercised multiple clients against one disposable gateway. They do not prove simultaneous independent hosts, native installers or every authentication method. Recheck the candidate commit and pin at release time.

**Test switching between apps before promising it.** [One's packaging](../../../electron-builder.yml) and the [default Nous build configuration](https://github.com/NousResearch/hermes-agent/blob/v1.0.3/apps/desktop/product-identity.cjs) can both use `com.nousresearch.hermes`. Bundled, Light and canary variants have distinct identities. Whether any distributed packages collide remains unverified. On disposable systems, install the actual packages in both orders. Verify independent launch, update and uninstall, then alternate clients on a shared test profile and check gateway ownership, settings, history and backups.

## Delivery order

These are proposed windows for two engineers with part-time design and QA. With less capacity, preserve the order and move the dates. Ship independently useful increments. Each phase has a decision point.

### Weeks 1–2 · Release reliability and prove the problem

1. **Release engineering.** Qualify the current branch against the reviewed fresh-install pin, latest stable Agent and an older supported runtime. Reuse [native acceptance](../../../.github/workflows/native-release-acceptance.yml) and [live chat verification](../../../scripts/verify-agent-chat.mjs). Cover fresh install, adoption, upgrade from v0.7.9, reconnect, approvals, cancellation, history and quit/reopen on supported platforms. Recheck reports of [SSH reopen failures](https://github.com/fathah/hermes-desktop/issues/1102), [port conflicts](https://github.com/fathah/hermes-desktop/issues/1103) and [repeated update prompts](https://github.com/fathah/hermes-desktop/issues/1121) on the candidate before assigning fixes.
2. **Desktop and design.** Prototype the three rows above using disposable fixtures. Observe five operators with at least two hosts reviewing their last failed or interrupted run. Record the path, time, mistakes and what evidence they sought. Show the prototype after observing their current workflow.
3. **Distribution.** With the first verified build, publish a versioned feature matrix for Local, Remote and SSH, a quickstart for adopting an existing Agent and a short recovery recording. Label experimental features. Refresh the README and preview page together.

**Decision.** Release the compatibility improvements independently. Continue with cross-machine review if at least three of five operators describe a recurring recovery problem and can use the prototype unaided. If setup prevents them reaching that point, prioritize connection diagnostics and retest first.

### Weeks 3–5 · Deliver a useful review on one machine and isolate connections

Run the UI and transport work in parallel. Start with **Sidebar → Inbox → Needs review** on capable gateways. Keep scheduled deliveries and their read acknowledgements intact. Add a route from Schedules for supported history when Inbox is unavailable.

| Order | Work and starting point | Acceptance |
| --- | --- | --- |
| 1 | Build the failure fixture in [CronRunHistory tests](../../../src/renderer/src/screens/Schedules/CronRunHistory.test.tsx). Combine [execution outcomes](../../../src/shared/cronjobs.ts) with the [existing Inbox](../../../src/renderer/src/screens/Schedules/useScheduleInbox.ts) in a separate read-only view. | A completed run whose delivery later fails remains complete. The review row opens its exact output, even after a newer run. Opening review never triggers a job or marks an unrelated delivery read. |
| 2 | Add explicit connection and profile targets to [schedule reads](../../../src/main/cronjobs.ts) and [Kanban reads](../../../src/main/kanban.ts). Reuse [session locations](../../../src/shared/session-location.ts). | Two hosts with identical profile, job and session IDs cannot exchange results. A delayed response after an endpoint edit is discarded. Unavailable sources show partial coverage. |
| 3 | Replace process-wide ownership in [SSH tunnel management](../../../src/main/ssh-tunnel.ts) and [dashboard routing](../../../src/main/dashboard.ts) with independent lifecycles for opted-in connections. Share one tunnel per validated target, isolate credentials, reconnects and cleanup. | Keep Local, token Remote and two independent SSH machines active. Disconnect one during streaming, rotate its credentials, reconnect and restart Desktop. Other hosts retain streams and pending requests. No unrequested host starts or surviving app-owned tunnels after quit. |

**Decision.** Ship the single-machine review as soon as it passes. Offer multi-machine review only on routes that pass isolation and restart tests. Keep unsupported routes on the existing selected-connection workflow.

### Weeks 6–9 · Resolve work across machines

Let the operator choose which connections and profiles appear together. Show the machine, profile, source, last update and exact reason for attention on every row. Put decisions first, failures second and completed results in a separate tab. Keep summaries on the device. Fetch sensitive content only when the operator opens the source.

1. **Find the right work.** Read live requests from subscribed chats, job outcomes from schedule history and blocked or review cards from explicitly selected boards. Use bounded refresh with backoff on unhealthy hosts. [Agent session lists](https://github.com/NousResearch/hermes-agent/blob/v1.0.3/tui_gateway/contracts/canonical_sessions.py) can report running sessions without outstanding prompts. Show coverage such as “2 of 3 machines connected · 4 chats watched”. An offline or unobserved source cannot yield an all-clear.
2. **Show the evidence.** Open the original request, report or [task drawer](../../../lat.md/kanban.md) alongside the list. Link a task to a run only by authoritative IDs or an explicit user link. Keep execution, delivery and human review separate. Show cost only if supplied. Append the latest attempt and confirmed outcome to the same history.
3. **Act at the source.** Reuse the existing [approval and clarification controls](../../../lat.md/server-requests.md). Revalidate machine, profile, request and execution identity before replying. Keep secrets in the native flow. If another viewer already answered or the connection changed, refresh and explain. On an ambiguous reply, query the owner before permitting a retry.
4. **Recover without repeating side effects.** For a delivery failure, make the original output available immediately. Offer delivery-only retry solely when the owner supports a deduplicated operation on that exact execution. Otherwise show the delivery error and destination settings. A fresh run is a separate, confirmed action. Never replay a write automatically after reconnect.
5. **Make Office useful.** Selecting a waiting agent opens the same review details as the list. Keep locations and work data off the public World map. Make every action possible by keyboard with Office closed.

**Decision.** Pilot after the test below passes with no cross-host actions, duplicate executions or false success reports. Keep write actions restricted to existing controls if the Agent cannot confirm ownership or delivery.

### Weeks 10–12 · Measure the lead and choose the next investment

Test the candidate against the then-current official package, first as installed and then with [desktop-inbox](https://hermesagent.com/marketplace/desktop-inbox) where compatible. Record setup time separately. Use matched disposable homes, equivalent permissions, the same workloads and a scripted provider. Alternate product order with ten operators and vary names and outputs. The thresholds below are proposed pilot targets.

| Measure | Proposed decision rule |
| --- | --- |
| Recovery speed | From opening the app until the operator locates the correct saved output, handles the right approval and identifies the offline host. At least 9 of 10 finish unaided. Target 30% lower median paired completion time than the stronger competing setup. Report failures and timeouts alongside times. |
| Correctness | Across 100 automated trials with duplicate IDs, dropped acknowledgements, credential changes, an answering second viewer and restarts, allow zero wrong-target actions, lost pending requests on supported owners, duplicate runs or unverified successes. Block rollout on any such failure. |
| Everyday performance | On matched OS and hardware, measure cold launch to usable chat, idle CPU/GPU and memory after 10 minutes, long transcript scrolling and reconnect time. Compare the default app, Office open and Office hidden. Investigate any repeatable regression over 10% versus One stable before rollout. |
| Repeat use | In a two-week opt-in pilot, at least 6 of 10 operators with recurring review tasks use the workflow on three distinct days in week two. Use diaries or consented counts only. Collect no chat text, hostnames, memory or commands. |

If the advantage disappears with the plugin, narrow the product to the tasks where recovery actually improved. If people find the issue but cannot finish on desktop, prioritize the missing action. Publish the task script, versions, limitations and measured results before making a comparative claim.

## What follows a successful pilot

Choose one of these projects based on observed blockers. Keep Agent responsible for execution, permissions, group routing and scheduling.

| Priority signal | Next investment | First proof |
| --- | --- | --- |
| People ask what changed or fear losing an agent | **Profile history and selective restore.** Extend [One sync](../../../lat.md/agent-sync.md) with workspace-bound identity, explicit conflict review and revision checks. Compare persona, memory and model settings before adding skills. Use the Agent's [profile distribution](https://hermesagent.com/docs/user-guide/profile-distributions) format for portability. | Edit the same memory on two devices. Preserve both versions, show the diff and restore one field without overwriting newer edits. Test cancellation and rollback. Exclude credential files, preview sensitive text and keep imported routines paused. |
| Work waits because the operator is away | **Phone access.** Test the [existing upstream Webapp](https://hermesagent.com/docs/user-guide/desktop) on a supported local gateway. The [isolated launcher](../../../src/main/dashboard-launch.ts) lacks the [Web Access surface](https://github.com/NousResearch/hermes-agent/blob/v1.0.3/hermes_cli/web_server_surface.py). Verify native authorization and lifecycle support before exposing controls. | Sign in from a phone, open the correct session, answer once and observe the desktop update. Test revoke, expiry and a busy gateway. Label the upstream UI clearly. A Hermes One mobile review client is a separate project. |
| Work stalls between agents | **Production groups and handoff.** Validate current group capabilities and owner scope. Move from Local rooms to supported remote hosts, then add routing, attachments, scheduled delivery and Agent Screen where available. | A two-host group produces a result, a reviewer requests a change and the owner returns a revision. Disconnect the desktop and verify which work continues. Never redirect an unavailable remote room to Local. |

Defer managed compute until operators demonstrate demand for hosting beyond their existing servers. Defer a replacement memory graph, more World scenery, a renderer rewrite and a general plugin SDK during this pilot. Revisit terminal, artifacts, local models and Connectors when a measured workflow needs them.

## How this fits the existing backlog

Use the [August engineering tracker](2026-08-23-hermes-agent-enhanced-desktop-roadmap.md) for implementation detail. Prioritize M1 connection isolation, the recovery pieces of M7 and M9 and performance checks from M11. Pull in only the M3 preview work needed to inspect results. Keep M4 gated. This proposal closes no milestones.

For each Agent stable release, rerun the shared-session and transport checks and publish the tested versions, unsupported operations and installer pin separately. Recheck the official client and marketplace before each milestone. Update `lat.md/` and `storyline.md` with each implemented behavior, including failure, cancellation and recovery paths. Keep run reports separate.
