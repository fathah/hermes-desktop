# Agent compatibility validation

Compatibility validation combines focused app tests, isolated live transport smoke and a scripted actual-Agent chat loop, keeping each tier distinct from packaged or external-host acceptance.

## Isolated live transport

The live smoke uses the actual desktop WebSocket client and main-process relay against the selected Agent source, with disposable state and no model inference.

`scripts/verify-agent-compatibility.mjs` bundles [[src/renderer/src/screens/Chat/dashboardGatewayClient.ts#DashboardGatewayClient]], [[src/main/dashboard-websocket-relay.ts#createLoopbackWebSocketRelay]] and [[src/main/ssh-command.ts#buildSshRemoteCommand]] from the working tree. `scripts/agent-compatibility-backend.py` runs the real Agent web server and request registry with test-only request triggers; eager agent construction is disabled so no provider is contacted.

Approval correlation, batched clarification, cancellation, main-only secrets and unanswered-request replay run over loopback Local and token Remote endpoints. Optional SSH validation creates its own temporary keys and localhost daemon, checks literal command bytes through the production wrapper, and forwards the same actual backend through OpenSSH. Every process and temporary home belongs to the runner.

The smoke also verifies explicit refusal of unsupported window interactions, native-only secret restoration after reconnect and rejection of an invalid Remote token. It keeps sensitive replay entries out of the renderer's `open_requests`; matching-ID replies still settle the original Agent request.

The request fixture uses Agent's standalone Desktop dashboard mode. Its test-only methods are registered in that process, so a shared gateway relay would bypass them. The actual-Agent chat fixture separately exercises the shared owner's real methods.

## Acceptance failure handling

Acceptance runners report startup and observed renderer failures as failed evidence and preserve their normal fixture teardown.

Spawn errors are captured immediately and surfaced through the runner's bounded waits, so the normal failure report and child cleanup still run. Packaged UI completion requires empty page-error and console-error collections alongside its main-process fatal-error check.

### Missing child executable

The actual transport-runner CLI returns a failed JSON report for a missing Python executable, with an ENOENT explanation and no uncaught process error. Its logs stay inside the fixture's OS temporary directory on Windows and POSIX systems.

### Existing children after startup failure

Real disposable children exercise the runner's process helpers and teardown: a later missing executable is surfaced by startup waiting and an already running child is terminated.

### Caught renderer console errors

The actual packaged completion gate rejects a caught console error even when there is no page exception or main-process fatal error; clean diagnostics still pass.

### Fresh protected backend probes

Before UI connection, actual source backends must have no session database and return complete JSON with sessions 503, same-token profiles 200 and invalid-token profiles 401. Unexpected status, HTML and truncated responses fail acceptance.

### Bounded owned process cleanup

Packaged teardown bounds Electron close, signals only recorded child processes and waits after forced termination. A hung-close and real signal-resistant child regression verify that cleanup finishes and confirms exit.

### Cleanup failure evidence

Surviving owned processes fail an otherwise successful report. Cleanup failures are recorded separately when the UI already failed, preserving the original stage and diagnostic evidence.

### Owned launcher descendants

SSH teardown independently finds processes by exact fixture HOME, Hermes home and cwd, so reparented launchers cannot evade direct-child cleanup. Recorded CLI arguments also reject any unexpected messaging-gateway startup.

## Startup diagnostics

Native installer and updater acceptance reject page exceptions, caught renderer console errors and main-process fatal errors, including messages emitted before their first window listener attaches.

The shared `scripts/acceptance-diagnostics.mjs` records live windows and process streams, then reads Playwright's retained startup messages before each acceptance gate. A successful UI or SQLite query alone cannot hide an observed startup failure.

Native startup waits for rendered Hermes content under a bounded timeout; an empty React root becoming visible is not sufficient readiness proof.

### Retained renderer failures

Live console errors, messages retained before listener attachment, page exceptions and failures in later windows all fail native acceptance even when the app can render and query SQLite.

### Main-process fatal failures

Fatal process output, including uncaught exceptions and missing or unloadable native modules, fails both native acceptance runners.

### Native runner completion gates

The actual installer completion gate and updater UI inspection routine reject an injected caught console error before a successful acceptance result can be recorded.

## Evidence boundaries

An isolated live transport result proves wire behavior through those concrete paths; it does not prove OAuth sign-in, external provisioning, model inference or a packaged platform's installation.

Each runner's report lists successful modes and explicit limitations. Source and fixture tests cover legacy fallback and connection/profile ownership, while installer/runtime fixtures cover launcher selection. Release preparation must retain pending platform or deployment checks instead of relabelling them as live successes.

## Actual Agent chat loop

A second acceptance tier builds the real Agent and exercises its model/tool loop through deterministic localhost responses, without claiming actual ML inference.

The [chat runner](../scripts/verify-agent-chat.mjs) uses the production desktop client and main-process relay for `session.create` and `prompt.submit`. A scripted OpenAI-compatible provider streams a clarification tool call, verifies the real tool's two answers, and returns a final completion. The runner requires four persisted transcript rows and runs separate Local and token Remote sessions, optionally through a disposable OpenSSH tunnel.

The source checkout and Python interpreter are explicit inputs. The temporary home has no inherited provider credentials. Agent construction and tool execution remain unmodified; the provider supplies deterministic data. Process, token, key and state ownership stays with the runner. The [acceptance record](../docs/compatibility-acceptance-2026-11-11.md) keeps this evidence distinct from the request-only smoke and packaged-platform acceptance.

A supplemental managed-runtime probe used Agent's actual launcher publisher and Desktop's resolver, CLI prefix and raw helper. PM facts and the committed generation were explicitly staged around existing isolated dependencies; this demonstrates launcher/bootstrap integration rather than fresh-installer or PM provisioning acceptance.

### Shared gateway reconnect

The `--shared-gateway` chat fixture runs a real Agent gateway owner and tests reconnect recovery over the token endpoint and an optional named-profile SSH tunnel.

The runner waits for an authenticated profiles read and verifies that `gateway.ready` advertises session authority. It changes models through the session mutation and checks which model receives the real clarification result. It disconnects a client while Agent is waiting for a batched clarification and holds a queued follow-up. A new subscriber recovers the original request, returns both answers, and verifies that each reply appears once in stored history. A separate turn disconnects with an approval pending, denies the recovered request, and checks that Agent received the denial and the fixture file permissions stayed the same. The renderer's existing close call must detach the current subscription on this gateway.

Local and Remote are independent loopback sessions. The SSH case forwards through a real standalone `hermes serve` process with a profile query selector. The standalone relay reaches the shared owner for the selected profile home. These runs exercise the real Agent loop and Desktop wire code outside packaged Electron and exclude native control-socket ticket minting and external provisioning.

The December 11 acceptance run passed eight live transport cases with exact Agent tags. Agent v0.23.1 passed standalone Local, token Remote, and loopback SSH. Agent v1.0.2 passed standalone Local and token Remote plus shared Local, token Remote, and named-profile SSH through the standalone relay. The shared cases also verified a model change against the scripted provider.

### Concurrent shared viewers

Two independent Desktop clients subscribe to the same shared session. Detaching the sender during a streamed reply must leave the other viewer subscribed to the same execution.

The scripted provider withholds the final text until both clients have received the first segment, the gateway has acknowledged the sender's exact subscription detachment and Desktop has closed that socket. The other viewer must receive every delta, the matching completion and exactly one persisted reply. The test uses Chat's [[server-requests#Shared gateway session lifecycle|negotiated close adapter]].

On December 13 the v1.0.3 release at `0d1146454c1f98757ec420f14ab480c29dc8367e` passed concurrent viewing, reconnect, queue and approval checks over loopback Local, token Remote and named-profile SSH on one disposable gateway. Standalone Local and token Remote passed separately. The same three shared cases passed against v1.0.2. These source runs use a scripted provider and do not qualify a new default installer pin.

## Fresh POSIX provisioning

A separate macOS arm64 acceptance run executes the production verified installer in a confined temporary home, then checks Desktop's resolver against the genuinely provisioned managed runtime.

[[src/main/installer-download.ts#verifiedInstallerCommand]] supplied the downloaded/hash-verified script and pinned Agent commit. The run used its noninteractive setup skip plus upstream's browser/computer-use opt-outs. PM genuinely installed tools and locked application dependencies, published launchers and built products; no runtime facts or generations were fixture-created. Desktop's resolver, CLI version and [[src/main/installer.ts#hermesPythonArgs|raw helper]] then succeeded against that installation.

An OS sandbox allowed writes only inside the disposable tree and blocked system package/service commands. Package caches, home and Hermes state were isolated, including the installer's temporary shell rc edits. The [acceptance record](../docs/compatibility-acceptance-2026-11-11.md) retains the exact flags and evidence boundaries. Native Windows/Linux provisioning, optional browser/computer-use tools, services and signed app installation remain separate checks.

## Installed updater acceptance

The installed-updater runner applies an unpublished candidate to an owned copy of the published baseline through the actual packaged updater.

`scripts/verify-installed-update.mjs` requires an explicit installation root with a matching `.desktop-update-fixture.json` ownership marker. A loopback generic feed supplies the candidate bytes and SHA512 to the existing updater singleton; production source and feed configuration stay unchanged.

Acceptance requires baseline launch and native SQLite, update discovery, real download, `quitAndInstall`, replacement of the installed payload, and a new launch at the candidate version. The same isolated user data, marker and automatic-upgrade preference must survive. The test uses full downloads and a controlled local feed; it does not certify public GitHub feed delivery or differential downloads.

The fixture bounds both the close event and replacement polling to five minutes on Windows and three minutes elsewhere. A native Windows run took 178 seconds from quit-and-install to replacement launch; the larger test budget retains all version, SQLite and preserved-data assertions.

Reports distinguish the baseline's actual main-process PID from Playwright's launch-wrapper PID. A close failure records their liveness and wrapper exit state plus the installed package version before cleanup, and still fails acceptance.

## Packaged application acceptance

The packaged-app runner verifies archive bytes and drives the actual Electron UI against a disposable Agent backend with a scripted localhost provider.

`scripts/verify-packaged-app.mjs` first checks packed and unpacked ASAR file hashes, candidate metadata, the runtime payload allowlist and absence of environment files. It launches an explicit packaged executable with isolated home, Hermes state and Electron user data. The UI path covers Welcome, Remote token setup, composer submission, real multi-question clarification, completion, saved-history restoration and About version. A native in-memory SQLite query runs inside packaged Electron, and renderer errors and main-process fatal errors fail acceptance.

Developer ID signing changes unpacked Mach-O binaries after ASAR header creation. `--expected-team-id` allows only the known better-sqlite3 Darwin prebuilds to differ after strict parent and file signature checks match that team; actual and header hashes remain recorded. All other files require exact header hashes.

The runner retains screenshots, hash counts and a JSON report, with diagnostic logs on failure. After renderer reload it expands Chats and matches the saved session's current sidebar title by its stored ID before clicking. `--preflight-only` runs only archive validation. This tier does not certify a signed installer, auto-update, external OAuth or external-host deployment; Local and SSH wire behavior remains covered by their separate live runners.

Diagnostic WebSocket traces retain method, correlation, session and result-key metadata without frame bodies or credentials. Acceptance requires contract 8, one batched clarification answered with its matching request ID and one new conversation with restored final content; existing fixture conversations remain intact.

Streamed final text is not persistence proof: a bounded read requires all four history items and the final content before renderer reload. This also checks that Remote normalization preserves tool calls returned as arrays by the current Agent API.

The backend starts with a fresh home and no seeded database schema or conversations. The runner records protected HTTP probe statuses before connecting, detects connection errors immediately, and dismisses the optional follow prompt through the UI even when it appears after the composer.

Fresh UI startup waits for the follow prompt, whose mount requires committed connection settings and successful chat readiness. A single retry is allowed only for the exact pre-send connection-authority error, with zero provider requests, user bubbles and saved sessions; admitted prompts are never replayed.

Optional `--mode=local --hermes-home=/absolute/temporary/home` uses an actual managed installation and lets the application own backend startup. The home must be under a system temporary directory and contain `.desktop-compat-fixture.json` with matching `ownedHome` and purpose `hermes-desktop-packaged-ui`. Local mode preserves the installation, restores the configuration and environment files it changes, and isolates Electron user data. Both UI modes use only the scripted localhost provider.

Local fixture configuration includes dummy custom-provider keys and a generated `API_SERVER_KEY`, matching normal Desktop setup without any user credentials. The required batched WebSocket request and matching response prevent a legacy fallback from satisfying acceptance.

The 2026-11-11 macOS arm64 candidate passed both native UI modes against Agent v0.23.1, including native SQLite 3.53.4 and complete restored tool activity. The [acceptance record](../docs/compatibility-acceptance-2026-11-11.md) retains archive identity, per-mode reports and screenshot evidence.

The 2026-12-11 macOS arm64 compatibility candidate passed the Local and direct token Remote packaged UI gates against Agent v1.0.2. Local used a freshly provisioned managed runtime at the exact pinned commit. The installer retried the products stage with pnpm's operation lock and cache confined to the fixture. Both modes verified persisted history through the sidebar after renderer reload, native SQLite, and clean diagnostics. This run used an unsigned local app bundle. Developer ID and notarization, Windows and Linux installation, and external OAuth-provider sign-in remain separate acceptance checks.

The corrected 2026-11-12 signed CI candidate at `02f1a1b1` passed Local, direct token Remote and SSH UI acceptance serially, with nine checks per mode, inspected screenshots and independent cleanup audits. The [final record](../docs/compatibility-acceptance-2026-11-12.md) identifies the exact artifact and separate native installer/updater matrix.

## Signed CI application acceptance

A CI-built macOS arm64 app is verified against its public Developer ID and tested from an owned copy extracted from a read-only disk image.

Release dry run `43075715283` at `439c8b07` produced artifact `13881213648`. Its downloaded ZIP matched GitHub's SHA-256 digest before extraction. The DMG checksum passed, then the image was mounted read-only without browsing, its app copied into the verification folder, and the image detached.

The copied app passed deep strict code-signature verification, Gatekeeper assessment as `Notarized Developer ID`, and stapled-ticket validation for team `WM6645CA5X`. Both Local and Remote UI runs passed the same nine checks, including real batched clarification, matching request IDs, complete restored tool activity, desktop version 0.7.8 and native SQLite 3.53.4.

The verifier requires `--expected-team-id=WM6645CA5X` for this signed candidate. A wrong team and a modified resource in the owned copy were each rejected before launch; exact resource bytes were restored and the parent signature reverified. Unsigned default preflight still requires every header hash without signed exceptions.

This evidence covers the notarized CI app and read-only DMG extraction. Installation into an existing system, account migration and in-place updater application remain operator acceptance. CI publishing was explicitly skipped.

## SSH packaged application acceptance

SSH mode drives the packaged Welcome connection form through a disposable localhost OpenSSH daemon to an explicit actual Agent source backend.

`--mode=ssh` requires the source checkout and Python inputs used by Remote mode. The daemon owns temporary host and client keys, restricts forwarding to the fixture backend, and fixes HOME, HERMES_HOME and shell initialization paths to its temporary tree. A real SSH command verifies those environment values before Electron starts. Host service commands are disabled in the fixture PATH.

An owned client wrapper invokes the real OpenSSH binary with explicit temporary known-hosts and control-socket paths and no user SSH configuration. This isolates client state even when OpenSSH resolves its default paths from the account database instead of HOME.

The short SSH trial path leaves room for OpenSSH's socket suffix on macOS. Standalone tunnel options remain intact. Before Welcome, fresh-store and protected endpoint probes are asserted; teardown confirms owned multiplex sockets and processes have stopped.

The recorded gateway PID and held advisory lock truthfully identify the owned source webserver. They keep Agent's stale-record cleanup from removing fixture liveness metadata and avoid ancillary messaging-gateway startup. No database or conversation is seeded.

Production SSH discovery, authentication, tunnelling, protocol handling and history reads remain active, followed by the same batch clarification, restored-history, About and native SQLite checks. This liveness fixture does not certify messaging-gateway provisioning. An independent process sweep verifies exact fixture environment and cwd before stopping any orphaned descendants.

The report identifies localhost and the fixture boundary explicitly. This tier does not certify an external host, SSH provisioning or an installed-system upgrade. Daemon, backend, app and fixture state belong only to the runner and are cleaned up after success.

On 2026-11-12 the updated unsigned macOS arm64 candidate passed all nine SSH UI checks against Agent v0.23.1, with three scripted provider requests, four restored transcript rows and SQLite 3.53.4. The final held-lock fixture started no messaging gateway; the independent sweep stopped three late CLI descendants and found none remaining. Fresh-store/auth probes, native process exit and socket cleanup passed. The earlier signed candidate reproduced the fresh SSH readiness bug; this result covers its rebuilt fix, not a newly signed artifact.

## Recovery qualification

The [recovery protocol](../docs/recovery-validation.md) separates reproducible source checks from native installation, independent host recovery and opt-in operator trials. These tiers use distinct evidence.

### Installer provenance

The [matrix runner](../scripts/verify-recovery-matrix.mjs) loads the [[installer-runtime#Reviewed installation baseline|current pin]] and checks both installer digests against Git blobs. Dry runs leave transports untested. Native acceptance requires an explicit candidate version and defaults to upgrading v0.7.9.

### Transport coverage

Each requested transport needs a successful result for the same release. A standalone transcript cannot certify shared-session reconnect. The runner uses temporary archives of reviewed Git objects, preserving the operator's current checkout.

[Standalone chat](../scripts/verify-agent-chat.mjs) and [request transport](../scripts/verify-agent-compatibility.mjs) cover all three versions. Only the two modern targets include shared gateway checks. Omitting SSH leaves that mode explicitly untested.

### Paired outcomes

The [pilot scorer](../scripts/score-recovery-pilot.mjs) compares recovery times within each operator, counts unsuccessful attempts and reports setup separately. A supported plugin comparison must meet the same threshold as the unmodified client.

### Missing and unsafe evidence

Incomplete observations remain untested. Any reported wrong target, lost pending input, duplicate run or unverified success blocks the correctness gate. Two matched regressions over ten percent trigger investigation, including from zero idle use.

### Private pilot records

The offline scorer accepts fixed numeric, boolean and outcome fields. Unknown fields, free text and impossible diary counts fail validation without echoing records. It stores no operator identifiers and sends no telemetry.

### Offline scoring

The CLI distinguishes incomplete, invalid and measured evidence. It reports paired performance medians and requires all study checks to pass before it exits successfully. A single duplicate execution still blocks a complete study.
