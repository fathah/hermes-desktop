# Scheduled jobs

The Schedules screen presents Hermes cron jobs consistently across local files, the remote API, and named SSH profiles.

Jobs explicitly marked `completed` keep that terminal state even though Hermes also disables them. Other disabled jobs are normalized as paused by [[src/main/cronjobs.ts#listCronJobs]]. Named-profile SSH lists use [[src/main/cronjobs.ts#parseCronListOutput]] and mark completed jobs disabled too, so active-only lists exclude terminal jobs across transports.

## Remote dashboard requests

Direct remote schedules use the shared OAuth or token boundary and the selected profile. Legacy gateway fallback keeps the original connection and credentials, with named profiles routed through the gateway profile prefix.

[[src/main/cronjobs.ts#listCronJobs]] and mutations prefer dashboard cron routes. Explicit default-profile queries avoid the dashboard's all-profile list default. Only unsupported routes or an unconfigured keyless token transport permit a legacy fetch.

[[src/main/dashboard-api-url.ts#dashboardApiUrl]] is the shared, runtime-independent URL builder. Schedule adapters use it without initializing session storage or locale configuration; the session bridge keeps its existing export for callers.

Token dashboard connection tests use public status only for discovery, then verify a protected session-list route with the candidate session-token header. Raw gateway health is public too, so gateway tests verify protected model access with the candidate Bearer token. Existing OAuth discovery remains separate from native sign-in.

A fresh Agent 0.23.1 can return a non-HTML session-list 503 before its first session initializes the database. Only that response permits a read-only protected profiles probe with the same candidate headers. Profiles must succeed; authentication denials, other statuses, HTML and network failures never trigger this fallback.

## Fresh dashboard transport readiness

Remote token, OAuth and SSH chat readiness verifies protected access before probing the chat WebSocket, including when a fresh Agent has not created its session database.

[[src/main/dashboard.ts#verifyDashboardProtectedAccess]] retries only a typed, non-HTML session-list 503 against `/api/profiles` on the identical authenticated transport. Token and SSH retain their session headers; OAuth retains the main-process cookie partition and login-required errors. The fallback never switches credentials, creates a session or uses anonymous HTTP.

HTTP errors carry structured status and HTML classification; response text cannot authorize a fallback. A successful profiles probe still requires [[src/main/dashboard.ts#probeDashboardWebSocket]], with a freshly minted ticket for OAuth. HTML, interrupted responses and authentication failures remain errors.

[[src/main/ssh-remote.ts#sshDashboardAuthenticated]] applies the same protected fallback before the SSH tunnel is admitted, so the later status check is reachable on a fresh store. Its Python probe reads complete JSON without redirects and keeps the token on the same loopback target. Welcome's token proof also reads complete session and profiles JSON; headers alone cannot admit malformed, mislabeled HTML or truncated replies.

## Run history

An expanded job shows its newest runs and bounded plain-text output, owned by the selected connection and profile.

[[src/main/cronjobs.ts#listCronRuns]] and [[src/main/cronjobs.ts#getCronRunOutput]] resolve the existing main-issued editor target before reading and after deferred replies. Private settings and OAuth account changes revoke it. Dashboard reads include an explicit default or named profile, support resolved anonymous token dashboards and Basic proxies, and never fall back from OAuth failure to bare fetch.

Dashboard output requires membership in the job's newest 100-run window before reading session messages. A 500-message page is marked partial and hidden display messages are omitted. Remote and SSH script output rows expose only a preview, always marked partial.

[[src/renderer/src/screens/Schedules/CronRunHistory.tsx#CronRunHistory]] cancels obsolete reads on configuration, profile, connection and open-run changes. Refresh reloads both the expanded list and open output. The Layout Schedules key follows connection, profile and semantic settings identity; display-label notifications preserve its pane.

### Execution and delivery

Agent reports a run's execution and delivery separately. A completed run can have a failed delivery. A failed execution keeps its own error even if the failure notice could not be sent.

[[src/main/cronjobs.ts#normalizeRun]] projects only recognized terminal states and delivery outcomes from the dashboard's `execution_outcome`. [[src/shared/cronjobs.ts#CronRun]] carries them through preload. The server's `scheduler_owned` flag identifies a still-running session more precisely than recent activity.

[[src/renderer/src/screens/Schedules/CronRunHistory.tsx#runLabel]] uses the job's latest terminal execution only when its ID matches the run's `cron_execution_id`. A settled delivery can supersede a pending one for that exact attempt. Neither a timestamp nor row order can transfer a result between attempts. Legacy rows without evidence remain unlabelled.

Schedule cards use `last_status` for the last run's pending or failed delivery. Only a failed delivery shows `last_delivery_error`. The named SSH command path also recognizes the Agent's corresponding human-readable summaries. The translated destination label identifies the configured target without promising that it received a message.

An isolated v1.0.3 check seeded completed sessions and delivery outcomes in Agent's SQLite stores. The Agent route and the renderer both reflected a queued delivery settling to failed, preserving the successful execution and the independent outcomes of newer and older runs. No external delivery service was contacted.

### Connected dashboards

Local and SSH history can read the selected profile's existing authenticated dashboard without starting a process or changing the tunnel. Direct Remote retains its own authenticated request path.

[[src/main/dashboard.ts#existingDashboardReader]] captures the current managed process or verified SSH endpoint for the entire read. A successful SSH status refresh preserves pending reads while the active connection, tunnel generation, settings, URL and session token remain unchanged. An unavailable SSH dashboard leaves history unsupported.

Local saved output files have no execution IDs. They retain the bounded file reader with regular-file checks, symlink refusal and a 200,000-character output cap. They appear separately when the local Agent returns sessions and remain accessible without a running dashboard.

## Inbox delivery

The Inbox shows scheduled deliveries and their unread count for the selected connection and profile. A valid Agent Inbox response enables both the sidebar entry and the Inbox delivery choice in Schedules.

[[src/renderer/src/screens/Schedules/useScheduleInbox.ts#useScheduleInbox]] uses the authenticated dashboard WebSocket to call `inbox.list` with the selected profile and a limit of 200. It refreshes on window focus, on a polling interval, and after `sessions.changed` events. A missing RPC hides the feature. Changes to the connection, profile, or target token close the old socket and discard its pending results.

[[src/renderer/src/screens/Schedules/ScheduleInbox.tsx#ScheduleInbox]] keeps running deliveries disabled. Opening an unread delivery resumes its conversation first. The unread count changes after `inbox.read` confirms the same session, and a concurrent list response cannot undo the confirmed read.

### Passive dashboard discovery

Inbox discovery does not start a Local dashboard or retarget SSH. It only reuses an admitted SSH dashboard while the connection settings and tunnel generation still match.

### Profile-owned results

The named SSH profile travels with the list request. Results from the previous profile cannot appear after switching profiles, even when its list was already in flight.

### Shared read watermark

Reading a delivery writes the Agent session watermark for the named profile. An older list response cannot restore the unread count once the Agent confirms the write.

### Unsupported gateway

A standalone Agent that refuses the Inbox method leaves the Inbox entry and delivery target hidden.

## Review targets

Review uses a named connection and one explicit profile for every read. Selecting another machine in the sidebar cannot redirect that read.

[[src/main/review-target.ts#getReviewTarget]] issues an opaque, process-local revision covering the connection ID, profile, private settings, SSH identity and authentication revision. [[src/main/review-target.ts#assertReviewTarget]] rechecks it before requests and after asynchronous work. A fresh app launch needs a new revision. Empty profiles and the dashboard’s aggregate `all` selector are rejected.

[[src/main/cronjobs.ts#dashboardHistoryReader]] reuses existing Local or SSH dashboards and the authenticated Remote transport. It never launches a dashboard, guesses an SSH port or falls back to another machine. The selected Schedules screen retains its local file reader and named-profile CLI. SSH dashboard calls use only a managed tunnel, even if the preferred port answers a health check.

### Bounded run summaries

[[src/main/review.ts#listReviewRuns]] reads up to 20 jobs and their ten latest runs, with at most three concurrent history requests per review. Lists expose only identity, job name, times and verified outcomes.

Unidentified attempts, still-running sessions, capped pages and missing histories report partial coverage. If no requested job history is available, the read fails so the UI can mark previously observed rows stale. A queued delivery can settle from a job summary only when the exact execution ID and status agree.

### Execution evidence

[[src/main/review.ts#getReviewOutput]] requires membership in the profile’s job list and one matching run ID and execution ID in its latest 100 runs. Another execution cannot supply this report or its errors.

The bounded output reader omits hidden messages and marks limited output. Detail identifies the current destination settings separately from the delivery outcome and reports a newer terminal attempt separately. These reads never trigger a job or acknowledge an Inbox delivery.

## Test specifications

These tests protect state normalization at the boundary between Hermes cron data and the desktop schedule model.

### Completed jobs remain completed

A disabled API job whose source state is `completed` is normalized as completed rather than paused, preserving the terminal-state badge and actions in the renderer.

### Completed SSH jobs stay disabled

Named-profile SSH output retains completed states with `enabled: false`, and active-only requests exclude those terminal jobs.

### Local terminal-state normalization

Reading a real local jobs file preserves completed states, keeps paused and legacy-disabled jobs disabled, and filters active-only results without modifying the stored job data.

An explicit local connection fixture isolates these tests from the desktop connection registry and user configuration.

### Selected remote profile

Dashboard cron reads and every mutation use the selected profile, including an explicit default profile, so one agent cannot operate on another agent's scheduled jobs.

### Fallback retains its target

A delayed unsupported-route reply followed by a connection change still sends the gateway mutation to its original server, credentials, and named profile.

### OAuth failures remain authenticated

Auto-mode OAuth login or probe failures never retry through bare fetch, preventing unauthenticated requests or misleading success after authentication fails.

### Anonymous dashboard profile routing

Anonymous dashboard requests select profiles through a query parameter; the gateway profile prefix is reserved for fallback routes to prevent named-profile requests from hitting a dashboard SPA page.

### Anonymous HTML actions fail

An HTML success response from an anonymous dashboard fails the operation, so the desktop cannot report that a destructive cron mutation completed when only a sign-in or SPA page was returned.

### SSH default profile isolation

SSH dashboard cron requests explicitly select the default profile over the assigned tunnel, even when its port differs from the configured preference.

### Unowned SSH ports

When the managed tunnel is absent, neither listing nor triggering jobs contacts a preferred local port that could belong to a different host.

### Duplicate review identities

One hundred pairs of concurrent reads use identical job, run and execution IDs on distinct machines. Only the named profile’s own report opens, and summaries contain no prompt, preview, destination or credentials.

### Newer review attempts

After a newer failed attempt appears, opening a completed run with failed delivery retrieves its original saved session and keeps the newer errors separate.

### Rejected review evidence

Missing or duplicate runs, mismatched jobs or profiles, recycled execution IDs and other session sources cannot initiate an output request.

### Redirected report evidence

An Agent response naming a different session cannot become the selected run’s saved report, even after the history membership check succeeded.

### Dashboard replacement during review

A successful history response and a failed sibling cannot become a partial page if the captured Local process or SSH tunnel was replaced before the batch finished.

### Review target revocation

Invalid connections, changed credentials, authentication replacement, late endpoint replies and cross-profile reuse revoke reads even if the caller holds a previously valid revision.

### Review coverage

Partial histories retain readable jobs while disclosing incomplete coverage. Failed sources report unavailable and long job lists respect the per-refresh request limit.

### Passive review endpoints

Local and SSH readers use only the explicitly named, connected dashboard. A replacement SSH identity invalidates the old revision.

### Dashboard token validation

A public dashboard status response cannot validate a candidate token; connection tests reject unauthorized session-list requests and accept the candidate only when protected access succeeds.

### Fresh dashboard token validation

A real HTTP fixture simulates a fresh Agent with unavailable sessions and verifies profiles accepts only the valid candidate token. Both protected probes receive the same candidate headers without borrowing another saved server's credentials.

### Session probe refusals

Session authentication denials, other server errors, HTML and network failures cannot trigger a profiles retry, even when that route would succeed.

### Fresh profile probe refusals

A fresh dashboard remains rejected when the fallback profiles probe denies authentication, returns HTML or a server error, or loses its connection. A session-list 503 alone never establishes readiness.

### SSH early fresh-store admission

The actual early SSH admission function executes its generated Python command against a loopback HTTP fixture and accepts fresh sessions only after profiles validates the same token. Existing stores retain direct session-list admission.

### SSH early session refusals

The pre-tunnel Python check rejects auth errors, other statuses, redirects, HTML, malformed JSON and interrupted responses before profiles can be queried.

### SSH early profile refusals

The pre-tunnel check rejects denied, malformed, HTML, interrupted and unreachable profiles responses after a valid fresh-store 503. The fixture runs production Python bytes locally and never uses a real SSH key or external host.

### OAuth discovery remains separate

An existing OAuth connection still discovers the public dashboard status without token probes; native sign-in remains responsible for its authentication.

### Dashboard fresh-store transport

Real HTTP fixtures verify Remote and SSH readiness accepts unavailable fresh sessions only after protected profiles access, keeps candidate credentials on both requests and still probes WebSocket. Existing session stores keep their original path.

### Dashboard session readiness refusals

Remote and SSH session authentication denials, other server errors, HTML, malformed JSON and network failures cannot trigger profiles or WebSocket probes. Error text mentioning 503 has no authority.

### Dashboard profile readiness refusals

Remote and SSH readiness stays false when fallback profiles access fails authentication, returns HTML or malformed JSON, has a server error or loses its connection. No WebSocket attempt follows failed protected access.

### Dashboard WebSocket readiness

Fresh-store protected profiles access cannot report a running dashboard when the actual chat WebSocket refuses its upgrade.

### OAuth fresh-store readiness

Fresh-store OAuth retries profiles through the cookie request client and then probes a freshly minted ticket WebSocket; no token or anonymous HTTP request replaces either cookie-backed read.

### OAuth fresh-store refusal boundary

OAuth authentication denials, other statuses, HTML, interrupted responses and unstructured errors never retry profiles, mint a ticket or switch to token transport.

### OAuth fresh-store login expiry

An expired OAuth session discovered by fallback profiles remains a login-required failure and cannot proceed to WebSocket ticket creation.

### OAuth HTTP response classification

OAuth HTTP errors preserve status and HTML classification from headers or body so fresh-store decisions use trusted response metadata while 401 retains its existing login-required signal.

### Gateway token validation

A gateway public health response cannot validate a token; connection tests require protected model access with the candidate Bearer token before declaring the gateway connection successful.

### Per-run verdicts

Mixed dashboard history keeps each execution and delivery result on its own row. Malformed fields, unrelated data and job-level status cannot invent a result.

### Last delivery status

The job list retains a delivery reason independently of run errors and recognizes the named SSH command's queued and failed delivery messages.

### Connected session history

Local and SSH history share the selected profile across membership and output reads. Switching connections while a read is pending revokes the result.

### Independent saved files

Local session outcomes never transfer to similarly named output files. Files remain readable when the dashboard becomes unavailable.

### History during SSH status refresh

An HTTP history reply held across a successful SSH status refresh remains valid for the same dashboard. A new token, settings revision or tunnel generation invalidates it even at the same URL.

### History tunnel replacement

A real HTTP fixture verifies session-token authentication on the existing tunnel and rejects both in-flight and subsequent reads when the tunnel generation changes.

### Delivery labels

Completed, delivered, queued, suppressed, undelivered, failed, missed and cancelled runs remain distinguishable in one list. Undelivered results still open normally.

### Matching delivery updates

A refreshed job can settle a pending delivery for its own exact execution while other queued runs, live sessions and saved files retain their independent state.

### Job delivery warnings

The schedule card shows a current delivery error separately from earlier history. A queued delivery has no failure icon or stale error details.

### History profile and authentication

Default and named history reads use dashboard profile queries and the selected authenticated transport. Resolved anonymous token dashboards normalize URLs and Basic credentials, while OAuth failures and malformed successful responses remain failures.

### History target authority

Stale queued targets, changed credentials, deferred authentication probes, old-server replies and OAuth account changes cannot read or display history under a newer target.

### History output ownership and limits

Output requires membership in the requested job's history, rejects invalid response shapes, respects projected display messages and marks a full bounded message page as partial.

### Local history bounds

Only the newest bounded page of regular local output files is previewed. Full output reads are capped, traversal and file symlinks are refused, and invalid limits cannot request the entire archive.

### Open output refresh

Refreshing jobs reloads an already-open run's output, so a completed run cannot keep showing text from its earlier active state.

### History view lifetime

Late list and output replies cannot overwrite a changed connection, profile, configuration or opened run. A refreshed missing run closes its output and real errors remain visible.

### Schedules parent target changes

The actual Layout preserves the Schedules pane on display-label notifications and replaces it on a connection or private settings change, so old job labels and drafts cannot be reused for a new target.

### Dashboard URL normalization

The shared builder removes legacy API suffixes and saved query or fragment data, retains proxy credentials and ports, and rejects missing or invalid URLs without loading desktop configuration.

### Dashboard URL profile routing

Named profiles are query-scoped without replacing explicit profile choices or other request parameters; default-profile callers retain their existing explicit or omitted query behavior.

### History automatic proxy authentication

Actual discovery and cron requests pass a Basic proxy together for anonymous and token dashboards, preserve default and named profile queries, and keep dashboard tokens out of public discovery.

### History proxy authentication refusal

Proxy 401 or 403 replies stop before history access; auto-selected OAuth failures stay on cookie transport without retrying an anonymous cron request.

### History deferred proxy target

Private settings changed while a real proxy discovery reply is pending revoke the captured history target before any cron request can be admitted.

## Cron positional input boundary

Local and named-profile SSH job creation pass schedule and prompt after an option delimiter. A prompt such as `--help` remains task text instead of producing a false successful help exit.

[[src/main/cronjobs.ts#createCronJob]] places name and delivery options before the delimiter. [[tests/cronjobs.test.ts]] always asserts captured argument arrays for option-looking prompts. When Python is available, additional argparse execution verifies the same contract; only those execution checks skip when Python is absent.

## Unicode history limits

Run-output and preview limits preserve complete Unicode characters. Local reads retain enough overflow to report truncation accurately even when an omitted character occupies two UTF-16 units.

[[src/main/cronjobs.ts#runTextPrefix]] is shared by local previews and local/remote output clipping. [[src/main/cronjobs.history.test.ts]] verifies split-boundary removal, intact characters at the exact limit and correct overflow flags.

The local output read reserves two extra UTF-16 units so trimming a split surrogate pair cannot hide the fact that the file exceeds the display limit.
