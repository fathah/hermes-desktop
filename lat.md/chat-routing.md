# Chat routing

Signed-in users can enable the Hermes One Decision Model to choose tools and skills locally or ask Jev to rank a shortlist. Desktop sends the complete message to the Agent once, even if classification fails.

## Device consent

The switch under Settings → Privacy starts off. [[src/main/account-store.ts#getChatRoutingSession]] checks the [[hermes-account-login#Account store]] for a matching device login, backend, user ID and unexpired bearer before a sample may leave Desktop.

The main process keeps the bearer private. Local checks only decide whether to send a sample. The backend verifies the token signature and checks the account exists. A fresh login resets the stored choice. A stale toggle cannot enable a different account. Disabling or signing out cancels pending requests and unclaimed selections. It cannot retract a sample already sent.

## Allowance lookup

[[src/main/chat-routing.ts#getChatRoutingQuota]] checks the signed-in account before requesting its routing allowance. A failed lookup or invalid response leaves the remaining allowance unknown.

In Local mode, open Providers → Hermes One account → Sign in to Hermes One, approve the device in the browser and turn on **Hermes One Decision Model** in Settings → Privacy. Debug sessions normally use the local API on port 3010. After changing the Electron main process or preload in development, quit Desktop and run `bun run dev` again.

While Privacy is open, the signed-in client checks `GET /api/chat/route/quota` on entry, focus and reset, even with the switch off. No prompt is included. This request has its own 1800 ms deadline. It never blocks a consent change. A missing provider key is reported separately from the remaining count.

## Daily pause

[[src/main/account-store.ts#rememberChatRoutingQuota]] saves an exhausted allowance until the server's reset time. The last allowed request can finish. Later turns skip Jev and remain eligible for [[chat-routing#Local decisions]].

Each signed-in account gets 10 free attempts per UTC day by default. The backend setting `JEV_FREE_DAILY_LIMIT` controls the limit. Zero disables Jev. Postgres owns the count across profiles, devices and API instances. A reservation counts even if the provider times out, errors or returns an uncertain answer. Authentication failures, malformed requests, missing credentials and quota refusals use no attempts.

The route response includes `X-Chat-Route-Limit`, `X-Chat-Route-Remaining` and `X-Chat-Route-Reset-At` (Unix milliseconds) for admitted or rate-limited attempts. Only a validated zero balance is saved. A new allowance can clear the pause. Stale responses with the same limit and reset time cannot refill it. The pause expires at midnight UTC and never changes consent.

## Final attempt

The final allowed routing result remains usable. The pause survives a restart or a consent change and expires at the next UTC reset.

## Last attempt fallback

A response reporting zero remaining attempts pauses routing for this account even if the request fails. Another signed-in account keeps its own allowance.

## Quota response validation

A short rate limit or a response with incomplete or expired quota headers must leave the next daily attempt available.

## Quota refresh

The allowance check sends no prompt. A higher limit can restore access, while an older reply for the same limit cannot undo an exhausted balance.

## Provider recovery

Verify the main process passes a missing provider warning to Settings without treating it as a daily limit or saving it. The next successful status read clears the warning.

## Exhausted cold start

A new session with a known exhausted allowance sends a prompt that would require Jev immediately, skipping the inventory wait.

## Local cold start

Verify that a follow-up such as “Continue” skips the consent lookup and inventory wait. With consent, “Read README.md” can still wait for the matching session's tools and route locally after the cloud allowance runs out.

## Daily allowance display

Privacy shows the latest available count and the reset time in the local time zone. Refreshing at reset leaves the user’s consent choice unchanged.

## Allowance recovery

The routing switch remains usable when the allowance is unavailable or the daily limit is zero. Returning to the app triggers another check.

## Allowance isolation

Signing out clears the previous count. A delayed response for the earlier account cannot replace the new account’s balance.

## Prompt admission

[[src/renderer/src/screens/Chat/hooks/useChatActions.ts#useChatActions]] marks only ordinary foreground messages without attachments as eligible. The transport must also have a live, app-owned local Dashboard and a current runtime session.

The Dashboard path checks eligibility after settling the selected runtime, model, reasoning and attachments. The ordinary prompt path retains control of submission and recovery. Slash commands, skill expansions, background questions, queued inputs, file prompts, Remote, SSH and basic API transports bypass classification.

## Lazy inventory

[[src/renderer/src/screens/Chat/dashboardRouting.ts#DashboardRouting]] waits up to one second for the matching session.info notification when an opted-in session needs names for a local or available cloud decision. This consumes part of the routing budget.

The live session ID scopes the catalog. The durable session ID identifies the plugin handoff and can change after compression. An early populated notification wins over a late placeholder. A cold Agent that misses the deadline receives the prompt unchanged.

## Candidate names

[[src/shared/chat-routing.ts#chatCatalog]] alternates between tools and skills so both can fit. The local catalog holds up to 128 validated names and 4096 name characters in total. Only the [[chat-routing#Jev shortlist]] can leave the device.

Names are at most 96 ASCII characters and use letters, digits, underscores, hyphens or dots. The payload excludes categories, descriptions, tool arguments, history, system prompts, environment, file contents and session IDs. Both names and excerpts can still contain private information.

## Local decisions

[[src/shared/chat-route-policy.ts#routeIntent]] recognizes complete, single-purpose greetings, small talk, file reads and simple web searches. A truncated sample cannot trigger these rules.

With consent, [[src/shared/chat-route-policy.ts#planChatRoute]] selects no tools for conversation, `read_file` for a file read or `web_search` for a search, adding `web_extract` when available. These decisions select no skills and use no cloud allowance.

The rules cover selected greetings in several languages and English task phrasing. A missing required tool, ambiguous follow-up or obvious credential marker in the excerpt means an ordinary send. Pattern matching cannot detect every secret.

## Jev shortlist

For a standalone action, [[src/shared/chat-route-policy.ts#shortlist]] ranks tool and skill names by matching words and related tool groups. Jev receives two to ten relevant names in total. Names outside this list remain available to the Agent.

Direct word matches outrank associations. Equal scores preserve inventory order. Both groups can use up to five places and any unused places go to the other group. Fewer than two relevant names mean an ordinary send.

## Message sampling

[[src/shared/chat-route-policy.ts#routingSample]] passes text of at most 512 Unicode code points intact. For longer text it joins the first and last 256 code points without adding a separator. Sampling happens before the network request.

The authenticated Hermes One endpoint `POST /api/chat/route` receives only `message`, `tools` and `skills`. The backend enforces both the [[chat-routing#Daily pause|daily limit]] and a 30-per-minute limit per account. It uses a server-only `TYPESAFE_API_KEY` for one [System One](https://docs.typesafe.ai/api/system-one) request. Its provider budget is 1200 ms including account checks.

The answer must have exactly a type of chat, code, research or task and two lists containing subsets of the candidates. Desktop requires at least one selected name from Jev. A rejected, empty, uncertain, invalid or late selection leaves the standard Agent request intact. Desktop allows 1800 ms including any inventory wait and does not retry classification.

## Dashboard plugin

[[src/main/chat-routing.ts#createRoutingBridge]] launches the bundled [[resources/hermes-one-routing/bootstrap.py]] only with an app-owned local Dashboard. The package unpacks resources for Python. Managed installs still use the Agent bootstrap.

The loader registers hooks with the running Agent. It never copies a plugin to a profile, edits the Agent checkout or changes other CLI clients. A missing hook, safe mode, turn isolation or competing request middleware disables routing. Desktop checks a readiness marker before sending samples. The model middleware registers on first use.

## One shot handoff

[[src/main/chat-routing.ts#prepareChatRoute]] places a private selection in a fresh temporary directory per process. A digest of the stored session ID, NUL and full UTF-8 message identifies the file. The ticket contains names and expiry only.

A ticket expires after 30 seconds. The plugin claims it by rename and binds the selection to the desktop session and turn. The pre-model hook changes copied schemas and the recognized generated skills index only. A remaining skill keeps skill_view. Unclassified capabilities and provider-native tools remain available. Forced choices and unknown formats keep the original request. Session end clears the selection.

The selection affects model context. It grants no permissions, executes no tools and leaves approval and profile controls in place. It does not remove memory, the base system prompt or chat history. Changing tools can also change prompt cache reuse.

## Privacy controls

Settings → Privacy shows short descriptions for the Hermes One Decision Model and anonymous analytics. The information button opens sharing details. Verify the signed-out control stays disabled and the switches operate independently.

“What goes to the cloud?” explains third-party processing, the ten-name limit, how long messages are sampled, the shared daily allowance and how the full Agent send survives a timeout. The title, balance and recovery states use product wording.

## Account changes

Verify that closing or refocusing settings around an account change cannot apply a stale save to the new user.

## Consent recovery

Verify that a failed read offers Retry and a failed save rechecks the persisted state without falsely reporting an opt-out.

## Consent boundaries

Main process tests cover fresh login, stale toggles, expiry, sign-out and the default-off state with isolated encrypted account fixtures.

## Launcher isolation

Each launched process must have a distinct private directory. Missing readiness, unknown launches, commands and invalid candidates must produce no backend traffic.

## Bounded inputs

Exercise Unicode boundaries, long pastes, catalog deduplication, shared count and character budgets, and rejection of descriptions or file paths.

## Standalone requests

Verify that a complete greeting, file read or web search can use a local rule. Follow-ups and truncated greetings keep the normal catalog. A standalone search with a second action can qualify for Jev.

## Shortlist boundaries

Verify that ranking uses only the sampled ends of a long prompt. Names that match only the omitted middle stay private, unrelated names never fill spare slots, and disabling Jev prevents a cloud route.

## Local tickets

Verify that only an opted-in user gets a local ticket. The ticket records the selected names, the full local candidate catalog and an expiry. No classification request leaves the device, and cancellation removes the ticket.

## Selective requests

Verify that Jev receives at most ten relevant names and that the ticket covers only those candidates. Returning an installed tool outside the shortlist must leave no ticket.

## Unclassified prompts

Check that contextual replies, samples with credential patterns, missing tools for a local rule and actions with fewer than two relevant candidates keep the ordinary catalog without a Jev request or ticket.

## Private ticket

Check that the authenticated request contains only sampled text and names and the one-use file holds no prompt, token, user or session ID.

## Failure recovery

Offline service, malformed replies, account switches and unoffered names must leave no pending selection.

## Bounded wait

Use a stalled provider to verify timeout, cancellation, ignored late replies and recovery on opt-out.

## Identical prompts

Retrying the same text must retire the previous cleanup timer and leave the new ticket valid only until its own expiry.

## First prompt

Verify a lightweight session.create response can be followed by a populated session.info before submission and that other sessions cannot supply names.

## Cold start recovery

A lazy inventory that misses its deadline leaves the first prompt intact. A later notification can inform the next prompt and must never cause the first one to be sent again.

## Normal dispatch

Check the order of preparation and submission, preservation of the complete original text, the stored key after compression and one ordinary send on IPC failure.

## Dispatch exceptions

Check that unsupported transports, slash commands, prepared skill content and attachments cannot invoke remote classification.

## Cancel before send

Stopping a turn during preparation must retire its pending ticket and prevent a delayed prompt submission.

## Generated messages

Check that the ordinary chat action distinguishes user text from a queued prompt that may contain a private expansion even when no slash remains.

## Turn isolation

[[tests/hermes_one_routing_test.py]] verifies one-use claims, concurrent turns, session cleanup and refusal of malformed or stale tickets. Run `python3 -I -B tests/hermes_one_routing_test.py` for the standalone tests.

## Provider payloads

Verify preservation of user data, provider options and unrelated instructions across Chat Completions, Responses and Anthropic request shapes. Unknown catalogs, missing names and forced tools use the original payload.

## Real Agent smoke

[[tests/hermes_one_routing_smoke.py]] runs a disposable local Agent and loopback model. It compares serialized tool schemas for baseline, empty and selected catalogs and checks restoration. It uses synthetic decisions and never needs a live Jev key.

The recording model accepts only exact test prompts in the final user message. This excludes concurrent title-generation requests which can contain the same greeting.

Run `AGENT/venv/bin/python -I -B tests/hermes_one_routing_smoke.py AGENT` with the checkout path in place of AGENT. Set `HERMES_AGENT_TEST_ROOT` to that checkout when running the unit tests with its Python to include live middleware compatibility.

The [December QA report](../docs/jev-routing-test-2026-12-14.md) records separate live classification, missing-key, opt-out and low-confidence checks with synthetic prompts.

A smaller schema is evidence of less input data. To measure net benefit against the official desktop, use identical profiles, models, tasks and cold and warm caches. Record model-reported input and cached tokens, classifier cost, time to first response, completed tasks and missing-tool failures separately.

## Provider availability

Verify Privacy explains that cloud routing is unavailable when the server reports a missing provider, keeps the actual allowance visible and leaves the consent switch usable.

## Desktop restart

Verify an older Electron preload without the consent method prompts the user to quit and reopen Hermes One. Retrying a missing method within the same session cannot restore it.
