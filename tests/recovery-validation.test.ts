// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { load } from "js-yaml";
import { expect, it } from "vitest";
import { completeRun } from "../scripts/verify-recovery-matrix.mjs";
import { score, template } from "../scripts/score-recovery-pilot.mjs";
import {
  PINNED_INSTALL_COMMIT,
  PINNED_INSTALL_VERSION,
} from "../src/main/installer-download";

const root = join(import.meta.dirname, "..");

// @lat: [[compatibility-validation#Recovery qualification#Installer provenance]]
it("reads the actual installer pin and leaves unrequested checks untested", () => {
  const result = spawnSync(
    process.execPath,
    [join(root, "scripts/verify-recovery-matrix.mjs")],
    { encoding: "utf8" },
  );
  expect(result.status).toBe(2);
  const report = JSON.parse(result.stdout);
  expect(report.sourceStatus).toBe("untested");
  expect(report.runs).toHaveLength(3);
  expect(report.runs[1]).toMatchObject({
    role: "installer",
    version: PINNED_INSTALL_VERSION,
    commit: PINNED_INSTALL_COMMIT,
    transport: "untested",
    standalone: "untested",
    shared: "untested",
  });
  expect(report.untested).toContain("loopbackSSH");
  const workflow = load(
    readFileSync(
      join(root, ".github/workflows/native-release-acceptance.yml"),
      "utf8",
    ),
  ) as {
    on: {
      workflow_dispatch: {
        inputs: Record<string, { required: boolean; default?: string }>;
      };
    };
  };
  const inputs = workflow.on.workflow_dispatch.inputs;
  expect(inputs.expected_version.required).toBe(true);
  expect(inputs.expected_version.default).toBeUndefined();
  expect(inputs.baseline_version.default).toBe("0.7.9");
});

// @lat: [[compatibility-validation#Recovery qualification#Transport coverage]]
it("requires explicit success for each requested mode and the exact version", () => {
  const agentRef = "v1.0.3";
  const checks = ["Local", "Remote token"].map((mode) => ({
    mode,
    persistedRows: 4,
  }));
  const report = { agentRef, passed: true, checks };
  expect(completeRun(report, "standalone", agentRef, false)).toBe(true);
  expect(completeRun(report, "standalone", agentRef, true)).toBe(false);
  expect(completeRun(report, "standalone", "v1.0.2", false)).toBe(false);
  expect(completeRun(report, "shared", agentRef, false)).toBe(false);
  expect(completeRun(report, "transport", agentRef, false)).toBe(false);
  checks[0].persistedRows = 3;
  expect(completeRun(report, "standalone", agentRef, false)).toBe(false);
});

function syntheticPilot(): ReturnType<typeof template> {
  const pilot = template();
  pilot.pluginSupported = true;
  for (const row of pilot.discovery)
    Object.assign(row, { recurring: true, unaided: true, setupBlocked: false });
  for (const [i, o] of pilot.operators.entries()) {
    o.one = { setupSeconds: 100, result: 70 };
    o.official = { setupSeconds: 2, result: 120 };
    o.plugin = { setupSeconds: 10, result: 100 };
    o.weekTwoDays = i < 6 ? 3 : 2;
  }
  return pilot;
}

// @lat: [[compatibility-validation#Recovery qualification#Paired outcomes]]
it("compares paired completion time with both competitors while retaining timeouts and setup", () => {
  const pilot = syntheticPilot();
  pilot.operators[0].one.result = "timeout";
  expect(score(pilot)).toMatchObject({
    discovery: { status: "passed" },
    recovery: {
      status: "passed",
      samples: { one: { timeout: 1, unaided: 9, medianSetupSeconds: 100 } },
      comparisons: { plugin: { pairs: 9, medianReductionPercent: 30 } },
    },
    repeatUse: { status: "passed", repeat: 6 },
  });
  for (const row of pilot.operators) row.plugin.result = 90;
  expect(score(pilot).recovery.status).toBe("failed");
  for (const row of pilot.operators) row.plugin.result = 100;
  pilot.operators[1].one.result = "assisted";
  expect(score(pilot).recovery.status).toBe("failed");
});

// @lat: [[compatibility-validation#Recovery qualification#Missing and unsafe evidence]]
it("keeps absent measurements untested and blocks wrong outcomes or repeat regressions", () => {
  const pilot = template();
  expect(
    Object.values(score(pilot)).every((v) => v.status === "untested"),
  ).toBe(true);
  pilot.correctness = {
    trials: 99,
    wrongTarget: 0,
    lostPending: 0,
    duplicateRuns: 0,
    unverifiedSuccess: 0,
  };
  expect(score(pilot).correctness.status).toBe("untested");
  pilot.correctness.trials = 100;
  expect(score(pilot).correctness.status).toBe("passed");
  pilot.correctness.unverifiedSuccess = 1;
  expect(score(pilot).correctness.status).toBe("blocked");
  pilot.performance.officeHidden.cpuPercent = [
    [0, 1],
    [100, 110],
  ];
  expect(score(pilot).performance.status).toBe("untested");
  pilot.performance.officeHidden.cpuPercent.push([100, 111]);
  expect(score(pilot).performance).toEqual({
    status: "investigate",
    regressions: [{ view: "officeHidden", metric: "cpuPercent" }],
    measurements: [
      {
        view: "officeHidden",
        metric: "cpuPercent",
        pairs: 3,
        medianStable: 100,
        medianCandidate: 110,
        aboveThreshold: 2,
      },
    ],
  });
  pilot.performance.default.launchMs = [[0, 0]];
  expect(() => score(pilot)).toThrow("Invalid pilot data");
});

// @lat: [[compatibility-validation#Recovery qualification#Private pilot records]]
it("rejects invalid counts, free text and extra fields without printing source data", () => {
  const pilot = template();
  pilot.operators[0].weekTwoDays = 8;
  expect(() => score(pilot)).toThrow("Invalid pilot data");
  pilot.operators[0].weekTwoDays = 0;
  pilot.operators[0].one.result = "private text";
  expect(() => score(pilot)).toThrow("Invalid pilot data");
  pilot.operators[0].one.result = null;
  Object.assign(pilot.operators[0], { host: "private host" });
  expect(() => score(pilot)).toThrow("Invalid pilot data");
});

// @lat: [[compatibility-validation#Recovery qualification#Offline scoring]]
it("distinguishes incomplete, invalid and complete observations in the offline CLI", () => {
  const dir = mkdtempSync(join(tmpdir(), "recovery-score-"));
  const script = join(root, "scripts/score-recovery-pilot.mjs");
  const input = join(dir, "input.json");
  const run = (value: string): ReturnType<typeof spawnSync> => {
    writeFileSync(input, value);
    return spawnSync(process.execPath, [script, input], { encoding: "utf8" });
  };
  try {
    const blank = spawnSync(process.execPath, [script, "--template"], {
      encoding: "utf8",
    });
    expect(run(blank.stdout).status).toBe(2);
    const invalid = run('{"private host":');
    expect(invalid.status).toBe(1);
    expect(invalid.stderr).not.toContain("private host");
    const pilot = syntheticPilot();
    pilot.correctness = {
      trials: 100,
      wrongTarget: 0,
      lostPending: 0,
      duplicateRuns: 0,
      unverifiedSuccess: 0,
    };
    for (const series of Object.values(pilot.performance)) {
      for (const values of Object.values(series))
        values.push([100, 100], [100, 104]);
    }
    expect(run(JSON.stringify(pilot)).status).toBe(0);
    pilot.correctness.duplicateRuns = 1;
    expect(run(JSON.stringify(pilot)).status).toBe(1);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
});
