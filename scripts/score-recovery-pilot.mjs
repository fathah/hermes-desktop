#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- Offline Node scorer. */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const views = ["default", "officeOpen", "officeHidden"];
const metrics = [
  "launchMs",
  "cpuPercent",
  "gpuPercent",
  "memoryMiB",
  "scrollMs",
  "reconnectMs",
];
const problems = [
  "wrongTarget",
  "lostPending",
  "duplicateRuns",
  "unverifiedSuccess",
];
const clients = ["one", "official", "plugin"];
const failures = ["failed", "assisted", "timeout"];
const fields = (keys, make) =>
  Object.fromEntries(keys.map((key) => [key, make(key)]));

export function template() {
  return {
    discovery: Array.from({ length: 5 }, () => ({
      recurring: null,
      unaided: null,
      setupBlocked: null,
    })),
    pluginSupported: null,
    operators: Array.from({ length: 10 }, () => ({
      ...fields(clients, () => ({ setupSeconds: null, result: null })),
      weekTwoDays: null,
    })),
    correctness: { trials: null, ...fields(problems, () => null) },
    performance: fields(views, () => fields(metrics, () => [])),
  };
}

function requireValid(value) {
  if (!value) throw new Error("Invalid pilot data");
}
function shape(value, keys) {
  requireValid(
    value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === keys.length &&
      keys.every((k) => Object.hasOwn(value, k)),
  );
}
const nonnegative = (n) => Number.isFinite(n) && n >= 0;
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const bool = (b) => b === null || typeof b === "boolean";

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
}

function summarizeClient(operators, client) {
  const samples = operators.map((o) => o[client]);
  const successes = samples.filter((s) => typeof s.result === "number");
  return {
    unaided: successes.length,
    ...fields(
      failures,
      (type) => samples.filter((s) => s.result === type).length,
    ),
    missing: samples.filter((s) => s.result === null || s.setupSeconds === null)
      .length,
    medianSetupSeconds: median(
      samples.map((s) => s.setupSeconds).filter(nonnegative),
    ),
    medianRecoverySeconds: median(successes.map((s) => s.result)),
  };
}

function compare(operators, competitor) {
  const ratios = operators
    .filter(
      (o) => nonnegative(o.one.result) && nonnegative(o[competitor].result),
    )
    .map((o) => o.one.result / o[competitor].result);
  const relativeTime = median(ratios);
  return {
    pairs: ratios.length,
    medianReductionPercent:
      relativeTime === null
        ? null
        : Number(((1 - relativeTime) * 100).toFixed(2)),
    status:
      ratios.length < 9
        ? "untested"
        : relativeTime <= 0.7
          ? "passed"
          : "failed",
  };
}

// Performance samples are matched pairs [stable, candidate] in identical conditions.
// Compare without dividing so a zero idle baseline remains meaningful.
function scorePerformance(performance) {
  shape(performance, views);
  const regressions = [];
  const measurements = [];
  let incomplete = false;
  for (const view of views) {
    shape(performance[view], metrics);
    for (const metric of metrics) {
      const pairs = performance[view][metric];
      const idle = metric === "cpuPercent" || metric === "gpuPercent";
      requireValid(
        Array.isArray(pairs) &&
          pairs.every(
            (p) =>
              Array.isArray(p) &&
              p.length === 2 &&
              p.every((n) => nonnegative(n) && (idle || n > 0)),
          ),
      );
      if (pairs.length < 2) incomplete = true;
      const worse = pairs.filter(
        ([stable, candidate]) => candidate > stable * 1.1,
      );
      if (pairs.length)
        measurements.push({
          view,
          metric,
          pairs: pairs.length,
          medianStable: median(pairs.map(([baseline]) => baseline)),
          medianCandidate: median(pairs.map(([, candidate]) => candidate)),
          aboveThreshold: worse.length,
        });
      if (worse.length >= 2) regressions.push({ view, metric });
    }
  }
  return {
    regressions,
    measurements,
    status: regressions.length
      ? "investigate"
      : incomplete
        ? "untested"
        : "passed",
  };
}

export function score(data) {
  shape(data, Object.keys(template()));
  const { discovery, pluginSupported, operators, correctness } = data;
  requireValid(
    bool(pluginSupported) &&
      Array.isArray(discovery) &&
      discovery.length === 5 &&
      Array.isArray(operators) &&
      operators.length === 10,
  );
  for (const row of discovery) {
    shape(row, ["recurring", "unaided", "setupBlocked"]);
    requireValid(
      Object.values(row).every(bool) && !(row.unaided && row.setupBlocked),
    );
  }
  const qualified = discovery.filter((r) => r.recurring && r.unaided).length;
  const setupBlocked = discovery.filter((r) => r.setupBlocked).length;
  for (const row of operators) {
    shape(row, [...clients, "weekTwoDays"]);
    requireValid(
      row.weekTwoDays === null ||
        (count(row.weekTwoDays) && row.weekTwoDays <= 7),
    );
    for (const client of clients) {
      const sample = row[client];
      shape(sample, ["setupSeconds", "result"]);
      requireValid(
        sample.setupSeconds === null || nonnegative(sample.setupSeconds),
      );
      requireValid(
        sample.result === null ||
          failures.includes(sample.result) ||
          (nonnegative(sample.result) && sample.result > 0),
      );
      if (client === "plugin" && pluginSupported === false)
        requireValid(sample.setupSeconds === null && sample.result === null);
    }
  }
  const included = pluginSupported === false ? ["one", "official"] : clients;
  const samples = fields(included, (c) => summarizeClient(operators, c));
  const comparisons = fields(included.slice(1), (c) => compare(operators, c));
  const incomplete =
    pluginSupported === null || Object.values(samples).some((c) => c.missing);
  const repeat = operators.filter((o) => o.weekTwoDays >= 3).length;
  shape(correctness, ["trials", ...problems]);
  requireValid(Object.values(correctness).every((n) => n === null || count(n)));
  const violations = problems.filter((k) => correctness[k] > 0);
  return {
    discovery: {
      qualified,
      setupBlocked,
      status: discovery.some((r) => Object.values(r).includes(null))
        ? "untested"
        : qualified >= 3
          ? "passed"
          : setupBlocked
            ? "diagnose-setup"
            : "failed",
    },
    recovery: {
      samples,
      comparisons,
      pluginSupported,
      status: incomplete
        ? "untested"
        : samples.one.unaided < 9 ||
            Object.values(comparisons).some((c) => c.status === "failed")
          ? "failed"
          : Object.values(comparisons).every((c) => c.status === "passed")
            ? "passed"
            : "untested",
    },
    correctness: {
      trials: correctness.trials,
      violations,
      status: violations.length
        ? "blocked"
        : correctness.trials >= 100 &&
            !Object.values(correctness).includes(null)
          ? "passed"
          : "untested",
    },
    performance: scorePerformance(data.performance),
    repeatUse: {
      repeat,
      status: operators.some((o) => o.weekTwoDays === null)
        ? "untested"
        : repeat >= 6
          ? "passed"
          : "failed",
    },
  };
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  try {
    const input = process.argv[2];
    if (input === "--template")
      console.log(JSON.stringify(template(), null, 2));
    else {
      const result = score(JSON.parse(fs.readFileSync(input, "utf8")));
      console.log(JSON.stringify(result, null, 2));
      const statuses = Object.values(result).map((r) => r.status);
      process.exitCode = statuses.some(
        (s) => !["untested", "passed"].includes(s),
      )
        ? 1
        : statuses.includes("untested")
          ? 2
          : 0;
    }
  } catch {
    // Never echo arbitrary JSON, user paths or parser diagnostics.
    console.error(
      "Invalid pilot input. Use --template and enter only the documented counts, results and timings.",
    );
    process.exitCode = 1;
  }
}
