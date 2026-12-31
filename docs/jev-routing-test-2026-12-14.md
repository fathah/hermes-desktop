# Jev routing test, 14 December 2026

In a deliberately mixed batch of ten synthetic messages, Desktop handled five selections locally, passed three messages straight to Hermes Agent and asked the live Jev service about two. Those two calls used 1,185 input tokens in total. The answering model recorded requests and returned fixed answers, so answer quality and net billing savings remain open.

## Setup

A disposable account and local PostgreSQL instance backed two copies of the built Hermes One API. One process received the key from the backend environment and the other ran with the key unset. The test did not edit the environment file. Only Jev used a live external provider.

The test exercised the Desktop routing code, account store, local Dashboard, bundled Python plugin and installed Hermes Agent. A test harness replaced Electron IPC and the OS keychain. The model endpoint ran on loopback and returned fixed answers. The test used a fresh profile with 25 tools and 71 skills.

## Local decisions and shortlists

Every original message arrived intact at the recording model. The table reports preparation time and compact tool schema bytes per message. For both cloud requests the provider reviewed only the shortlist. The Agent retained all tools outside that list.

| Message group | Count | Route | Preparation | Names shared | Jev input tokens | Tools at model | Schema bytes |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| Greetings and thanks | 3 | Local | 1–3 ms | 0 | 0 | 0 | 0 |
| Single file reads | 2 | Local | 1–2 ms | 0 | 0 | 1 | 1,031 |
| Follow-ups and general question | 3 | Direct | 1 ms | 0 | 0 | 25 | 51,910 |
| Investigate deployment logs | 1 | Cloud | 448 ms | 7 | 525 | 23 | 48,403 |
| Investigate a long paste | 1 | Cloud | 386 ms | 5 | 660 | 23 | 47,648 |

The greeting “hey how's things goin?” needed no classifier call or tool schemas. The long paste reached the model with all 15,601 characters. The provider received the first and last 256 characters and five names. The private middle marker was absent. The local API reported two admitted requests for the account.

Outside the ten-message batch, a deployment task with the key unset returned HTTP 503 at the routing endpoint and a greeting with consent disabled skipped routing entirely. Both arrived with all 25 tools. A separate 23-turn run with a mock provider exhausted the ten daily attempts. The next deployment task kept all 25 tools. A greeting and file read still used local decisions. The database count stayed at ten.

The test deliberately included several greetings. The proportion of cloud requests depends on the workload. The two cloud requests removed only two tool schemas each. Further testing should measure the impact on the answering model, including cache reuse and missing tools.

## Earlier full-catalog run

Before the local rules and shortlist limit, each live classification asked one type question and 96 questions about names.

The first two rows used the same 34-character greeting. The catalog was ready before timing began. The measured delay runs from preparation to the routing decision. The local API and temporary database exclude production network latency to Hermes One.

| Case | Routing result | Added time | Jev input tokens | Tools sent to model | Tool schema bytes |
| --- | --- | ---: | ---: | --- | ---: |
| No server key | HTTP 503, normal send | 18 ms | 0 | All 25 | 51,910 |
| Greeting | Chat | 434 ms | 2,198 | None | 0 |
| Read a local README | Task | 318 ms | 2,211 | read_file | 1,031 |
| Long paste | Uncertain, normal send | 283 ms | 2,379 | All 25 | 51,910 |
| Ask for a named test skill | Chat with water skill | 398 ms | 2,201 | skill_view | 909 |
| Setting off, server key present | No routing request | 0 ms | 0 | All 25 | 51,910 |

The full prompt reached the model in each case. The 15,573-character paste produced a 512-character sample. A unique middle marker was absent from the Jev request. The answer confidence was 0.51, below the 0.60 threshold, so the backend returned 422 and the original catalog stayed available.

On the first run an ordinary file read also selected two unrelated skills. Asking whether the task needs specific expertise and requiring a skill score of 0.65 removed both. A separate positive test kept the requested skill. The tool score threshold remains 0.50.

## Earlier full-catalog cost

The four full-catalog classifications used 8,989 input tokens, including the individual tool and skill questions. At [TypeSafe’s listed input price](https://docs.typesafe.ai/models) of $0.042 per million tokens with free output, this sample costs about $0.00038, or $0.094 per thousand similar requests. The ten earlier live calls including calibration used 17,198 input tokens, about $0.00072 at list price.

The byte column measures compact UTF-8 JSON for the tools array alone. It excludes system instructions, memory, skills, history and user text. Zero tool bytes does not imply a zero-token model request. The first inventory arrived after 651 ms in this run. A cold start may exhaust the one-second catalog wait and send directly.

## Separate regression checks

The automated backend test verifies that a missing key uses no provider call or quota, and a weak skill match does not add a skill to an ordinary tool request. The desktop tests cover bounded sampling, opt-in, account changes, late responses, invalid selections and cancellation.

The [loopback Agent test](../tests/hermes_one_routing_smoke.py) uses synthetic selections and no provider credentials. Both the installed Agent and the sibling checkout passed. The sibling used the installed Python environment. A partial inventory left unclassified tools available. The next ordinary turn restored every tool. Use the [routing notes](../lat.md/chat-routing.md) for the commands.

## Earlier daily allowance regression

A separate run used mock Jev, a recording model, the installed Agent, a disposable PostgreSQL database and the default free allowance. The missing-key request consumed no allowance. The following ten requests each used one attempt and the tenth selection applied. Requests 11 and 12 skipped classification, including after turning the setting off and back on. Both reached the model with all 25 tools. The final database count was 10.

All 13 prompts reached the recording model intact. The classifier saw only 512 characters of a 15,551-character paste. The backend integration suite also exercised two API processes competing for the last use, a UTC day rollover and a provider timeout. These allowance checks incurred no live Jev charges.

## Further comparison

Before comparing the two desktops publicly, run the same tasks through each with a real answering model, identical profiles and both warm and cold caches. Record completed tasks, missing tools, cached and uncached input, retries, time to first token and combined provider cost. These measurements do not establish a performance advantage over the official desktop.
