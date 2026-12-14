# Recovery qualification and pilot

Use the [December 14 candidate guide](recovery-2026-12-14.md) and [roadmap](superpowers/plans/2026-12-14-hermes-one-competitive-roadmap.md) together. Keep run reports in a private evidence folder, separate from the [release checklist](../storyline.md). A source pass covers only the tested modes.

## Run the source matrix

Use a trusted Agent repository containing the exact release tags, Git, tar, Node 22 with the project dependencies, and disposable Python environments with the matching Agent dependencies. The runner uses the production transport client and a scripted local provider. It neither installs packages nor switches the supplied checkout. Allow space for a Git archive and one extracted source tree. The optional SSH case needs a POSIX machine with OpenSSH server and client binaries and permission to run a disposable local listener.

```sh
mkdir -p .sandbox
node scripts/verify-recovery-matrix.mjs \
  --agent-repo=../hermes-agent \
  --older-python=/path/to/legacy-venv/bin/python \
  --python=/path/to/current-venv/bin/python \
  --ssh > .sandbox/recovery-matrix.json
```

The matrix checks the exact Git objects for v0.23.1, the fresh-install pin and [v1.0.3](https://github.com/NousResearch/hermes-agent/releases/tag/v1.0.3). Both installer hashes must match the pin. Recheck [the latest stable release](https://github.com/NousResearch/hermes-agent/releases/latest) before qualifying a new candidate and review the stable control's tag and commit together. The controls never advance automatically.

- Without arguments the runner lists the matrix. With only `--agent-repo` it verifies release identity and installer bytes. Missing Python environments leave their rows untested. Omit `--ssh` for Local and token Remote only.
- Each supported release runs [request transport](../scripts/verify-agent-compatibility.mjs) and [standalone chat](../scripts/verify-agent-chat.mjs). The modern releases also run shared gateway reconnect, pending approval denial, clarification replay, queue persistence and concurrent viewer checks.
- Exit 0 means all requested source checks passed. Exit 1 means a source or runner failed. Exit 2 means a required runtime was untested. For diagnostics rerun the individual fixture with the same tag in an isolated checkout. The aggregate omits raw fixture logs and prompt bodies.
- A dirty working tree is identified in the report. Repeat on the clean release commit before using it as release evidence. Loopback modes share a disposable backend. Independent hosts, external accounts and installed builds need separate evidence.

## Verify the installed candidate

Use a successful unpublished Release build with a version newer than [v0.7.9](https://github.com/fathah/hermes-desktop/releases/tag/v0.7.9). In [Native Release Acceptance](../.github/workflows/native-release-acceptance.yml) select all checks, supply that build's run ID, full source SHA and exact candidate version, and confirm the upgrade baseline is `0.7.9`. Record the tooling SHA separately. Track Windows x64, Linux x64 and arm64, and both Intel and Apple silicon macOS on [native runners](https://docs.github.com/en/actions/reference/runners/github-hosted-runners). Check portable builds and other shipped formats separately on matching disposable systems.

Follow BOOT, INST, LINK, CHAT and the update and quit cases in [storyline.md](../storyline.md). Include fresh install, adoption, profile history, cancellation, a dropped connection with pending input, upgrade with settings preserved and full quit/reopen. Record each result as passed, failed, unsupported or untested per exact package.

| Regression | Check |
| --- | --- |
| [SSH reopen #1102](https://github.com/fathah/hermes-desktop/issues/1102) | On macOS, connect SSH, press Cmd+Q once and verify exit of the original process and its forwarding listener. Relaunch and confirm a dashboard chat with restored history. Repeat with a second active host. |
| [Dashboard port conflict #1103](https://github.com/fathah/hermes-desktop/issues/1103) | On an owned test host, let another service occupy the saved port. Reject authentication on the replacement. Confirm the previous setting survives and the unrelated service is untouched. Restore authentication, reconnect and check the verified port is reused. |
| [Repeated update #1121](https://github.com/fathah/hermes-desktop/issues/1121) | With auto-upgrade off, use a controlled feed reporting the installed version. Check twice in About. Expect no download. Offer a newer test build and verify the update action becomes available. |

On separate snapshots install both actual clients in both orders. Verify launch, update and uninstall independently, then alternate on a disposable shared profile. Compare gateway ownership, settings, chats and backup restoration. Mark any unresolved app identity collision before recommending coexistence.

## Measure a recovery task

Collect only opt-in counts and timings. Keep product versions, build IDs, platform and test limitations in the study record. Use synthetic work, separate homes and equivalent permissions. Keep account names, hostnames, commands, memory contents, prompts and answers out of the record.

```sh
mkdir -p .sandbox
node scripts/score-recovery-pilot.mjs --template > .sandbox/pilot.json
node scripts/score-recovery-pilot.mjs .sandbox/pilot.json
```

Generate the template only once per study to avoid replacing collected counts. Leave unknown fields as `null` and empty sample lists as `[]`. The scorer runs locally. Exit 0 means all supplied study gates passed, 1 indicates a failed gate or invalid input and 2 indicates incomplete evidence. Do not present a test fixture as an operator study.

1. **Discovery.** Observe five consenting operators who manage at least two machines. Ask how they recovered from their last interruption. Record the path, elapsed time, mistakes and evidence types using anonymous categories only. Then show the prototype. Set `recurring`, `unaided` and `setupBlocked` for each. Three must report recurring problems and succeed unaided. If setup interferes, fix onboarding and repeat.
2. **Task.** Give ten operators the same prompt. “Find yesterday's saved report that failed delivery, handle the pending cleanup decision in the correct session, and identify the unavailable machine.” Use two equal agent names, distinct outputs, a harmless approval with an agreed correct answer and one offline machine. A fresh execution or wrong machine fails the trial. Change names and output markers between runs. Alternate which client goes first. Test official Desktop as installed, then with [desktop-inbox](https://hermesagent.com/marketplace/desktop-inbox) where compatible. Set `pluginSupported` false only after verifying incompatibility and leave those samples blank.
3. **Timing.** Use one anonymous row per person. Record `setupSeconds` separately for each build. For `result`, enter seconds from opening the configured app until all three actions succeed unaided, or `failed`, `timeout` or `assisted`. Predeclare one timeout for all clients. The scorer reports failures, separate setup medians and paired reductions. Require nine unaided One completions and at least nine usable pairs per supported comparison. A 30% reduction means the median of each operator's One time divided by the corresponding alternative time is at most 0.70 for both comparisons.
4. **Correctness.** First run the deterministic review model tests. Separately automate at least 100 trials on independent hosts, mixing duplicate IDs, endpoint changes, dropped acknowledgements, another viewer answering and restarts. Compare each action with the owning gateway's actual history. Record total trials and counts for the four error categories under `correctness`. Any wrong target, lost pending request, duplicate execution or unverified success blocks rollout. Source unit tests alone cannot supply these counts.
5. **Performance.** In each view, record repeated pairs `[stable, candidate]` on matched hardware and OS. Time cold launch to usable chat, the same long transcript scroll and reconnect in milliseconds. After ten idle minutes record CPU and GPU percentages and resident memory in MiB. Two pairs above a 10% regression on any metric require investigation. Unsupported probes stay unmeasured.
6. **Repeat use.** From consented diaries enter distinct days of use in week two in `weekTwoDays` (0–7). At least six of ten operators must return on three or more days.

Publish the exact versions, setup conditions, task script, completion and failure counts and limitations alongside any speed comparison. Keep monitoring disabled outside the study.
