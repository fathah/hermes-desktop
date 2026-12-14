#!/usr/bin/env node
/* eslint-disable @typescript-eslint/explicit-function-return-type -- Node acceptance runner. */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { buildSync } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (cwd, ...args) =>
  execFileSync("git", ["--no-replace-objects", ...args], {
    cwd,
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
  });

// Pin both external controls to reviewed Git objects. A new upstream tag
// cannot silently become executable code on a qualification machine.
export function targets(pin) {
  return [
    {
      role: "older",
      version: "0.23.1",
      commit: "3b421578588243f920886e6fe79a6faa87ea026e",
    },
    {
      role: "installer",
      version: pin.PINNED_INSTALL_VERSION,
      commit: pin.PINNED_INSTALL_COMMIT,
    },
    {
      role: "stable",
      version: "1.0.3",
      commit: "0d1146454c1f98757ec420f14ab480c29dc8367e",
    },
  ];
}

async function loadPin() {
  const bundle = buildSync({
    stdin: {
      contents:
        'export * from "./src/main/installer-download"; export * from "./src/main/installer-windows-download";',
      resolveDir: root,
    },
    write: false,
    bundle: true,
    platform: "node",
    format: "esm",
  });
  return import(
    "data:text/javascript;base64," +
      Buffer.from(bundle.outputFiles[0].contents).toString("base64")
  );
}

function verifySource(repo, target, pin) {
  const ref = "refs/tags/v" + target.version + "^{commit}";
  if (
    git(repo, "rev-parse", "--verify", ref).toString().trim() !== target.commit
  )
    throw new Error("Unexpected tag commit");
  if (target.role !== "installer") return;
  for (const [file, hash] of [
    ["install.sh", pin.PINNED_INSTALL_SHA256],
    ["install.ps1", pin.PINNED_WINDOWS_INSTALL_SHA256],
  ]) {
    const bytes = git(repo, "show", target.commit + ":scripts/" + file);
    if (createHash("sha256").update(bytes).digest("hex") !== hash)
      throw new Error("Unexpected installer digest");
  }
}

export function completeRun(report, stage, ref, ssh) {
  if (
    report?.passed !== true ||
    report.agentRef !== ref ||
    !Array.isArray(report.checks)
  )
    return false;
  const modes = ["Local", "Remote token"];
  if (ssh)
    modes.push(
      stage === "shared" ? "SSH dashboard relay" : "SSH loopback tunnel",
    );
  return modes.every((mode) => {
    const row = report.checks.find((entry) => entry?.mode === mode);
    if (stage === "transport")
      return (
        row?.passed === true &&
        Array.isArray(row.cases) &&
        row.cases.includes("cancel retires stale controls")
      );
    if (stage === "shared")
      return (
        row?.approvalReplayedAndDenied === true &&
        row.clarificationReplayed === true &&
        row.bothRepliesPersistedOnce === true &&
        row.secondViewerStreamedAfterDetach === true
      );
    return stage === "standalone" && row?.persistedRows === 4;
  });
}

function runStage(source, python, stage, ref, ssh, temp) {
  const runner =
    stage === "transport"
      ? "verify-agent-compatibility.mjs"
      : "verify-agent-chat.mjs";
  const output = path.join(temp, stage + ".json");
  const result = spawnSync(
    process.execPath,
    [
      path.join(root, "scripts", runner),
      "--agent-repo=" + source,
      "--agent-ref=" + ref,
      "--python=" + python,
      "--output=" + output,
      ...(stage === "shared" ? ["--shared-gateway"] : []),
      ...(ssh ? ["--ssh"] : []),
    ],
    {
      stdio: "ignore",
      env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp },
    },
  );
  if (result.status !== 0) return "failed";
  try {
    return completeRun(
      JSON.parse(fs.readFileSync(output, "utf8")),
      stage,
      ref,
      ssh,
    )
      ? "passed"
      : "failed";
  } catch {
    return "failed";
  }
}

// Extract one clean tree at a time. Never switch the operator's checkout,
// import its local overrides or include raw reports in the aggregate.
function qualify(target, pin, options) {
  const result = {
    ...target,
    source: "untested",
    transport: "untested",
    standalone: "untested",
    shared: target.role === "older" ? "unsupported" : "untested",
  };
  if (!options["agent-repo"]) return result;
  const repo = path.resolve(options["agent-repo"]);
  const python =
    target.role === "older" ? options["older-python"] : options.python;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "one-matrix-"));
  try {
    verifySource(repo, target, pin);
    result.source = "passed";
    if (!python) return result;
    const source = path.join(temp, "source");
    const archive = path.join(temp, "agent.tar");
    fs.mkdirSync(source);
    git(repo, "archive", "--format=tar", "--output=" + archive, target.commit);
    execFileSync("tar", ["-xf", archive, "-C", source], { stdio: "ignore" });
    fs.unlinkSync(archive);
    for (const stage of ["transport", "standalone", "shared"]) {
      if (result[stage] === "unsupported") continue;
      process.stderr.write("Checking " + target.version + " " + stage + "\n");
      result[stage] = runStage(
        source,
        path.resolve(python),
        stage,
        "v" + target.version,
        options.ssh,
        temp,
      );
    }
  } catch {
    result.source = "failed";
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return result;
}

if (path.resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: {
      "agent-repo": { type: "string" },
      python: { type: "string" },
      "older-python": { type: "string" },
      ssh: { type: "boolean", default: false },
    },
  });
  const pin = await loadPin();
  const candidate = git(root, "rev-parse", "HEAD").toString().trim();
  const dirty = git(root, "status", "--porcelain").length > 0;
  const runs = targets(pin).map((target) => qualify(target, pin, values));
  const statuses = runs.flatMap((r) => [
    r.source,
    r.transport,
    r.standalone,
    r.shared,
  ]);
  const sourceStatus = statuses.includes("failed")
    ? "failed"
    : statuses.includes("untested")
      ? "untested"
      : "passed";
  console.log(
    JSON.stringify(
      {
        candidate,
        dirty,
        platform: process.platform,
        architecture: process.arch,
        sourceStatus,
        requestedModes: [
          "local",
          "tokenRemote",
          ...(values.ssh ? ["loopbackSSH"] : []),
        ],
        runs,
        untested: [
          ...(!values.ssh ? ["loopbackSSH"] : []),
          "packagedUI",
          "freshInstall",
          "adoption",
          "upgradeFrom0.7.9",
          "quitAndReopen",
          "externalHosts",
          "concurrentHosts",
          "packageCoexistence",
        ],
      },
      null,
      2,
    ),
  );
  process.exitCode =
    sourceStatus === "passed" ? 0 : sourceStatus === "failed" ? 1 : 2;
}
