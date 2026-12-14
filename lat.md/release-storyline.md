# Desktop release storyline

The repository's [storyline.md](../storyline.md) guides an AI tester through a release candidate from first launch to upgrade and shutdown. Each run keeps its own results and evidence so the checklist stays reusable.

## Surface coverage

The route follows [[src/renderer/src/App.tsx#App]], [[src/renderer/src/screens/Layout/Layout.tsx#Layout]] and [[src/main/app/menu.ts#buildMenu]]. It includes shortcuts, nested dialogs, native prompts and actions that depend on connection mode, profile, account or build flags.

The tester compares the candidate's actual controls with the checklist, exercises newly discovered actions and records any untested paths. Use [[onboarding]], [[sidebar-navigation]], [[profile-editors]] and [[connections]] to distinguish intended differences between targets.

## Release evidence

Each case ID identifies a repeatable check. The results sheet separates observed successes, failures, missing prerequisites, intentionally unavailable variants and unfinished work. Destructive branches use disposable copies.

Keep packaged UI observations separate from [[compatibility-validation]] and [[native-release-acceptance]]. A source test, mock or installer result covers only the behavior it exercises. When a screen or action changes, update its steps and expected outcomes in the root checklist.

## Session tests on the release branch

The release hook can select a different Node installation from the interactive shell. The session suites use `node:sqlite` to exercise real databases even when Electron's native SQLite binding is incompatible with the test runner.

[[vitest.config.ts]] supplies `--experimental-sqlite` to test workers only when Node supports the flag and does not already expose the module. This lets Node 22.12 collect the same [[sidebar-navigation#Session cache provenance|session cache tests]] as newer runtimes without changing the app or shell environment.
