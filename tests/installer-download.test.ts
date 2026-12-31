// @vitest-environment node
import { createHash } from "crypto";
import { spawnSync } from "child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  readdirSync,
  rmSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { describe, expect, it } from "vitest";
import {
  verifiedInstallerCommand,
  INSTALLER_VERIFICATION_FAILED,
  PINNED_INSTALL_COMMIT,
} from "../src/main/installer-download";

describe.skipIf(process.platform === "win32")("verified Unix installer", () => {
  // @lat: [[desktop-security#Runtime security#Verified Unix bootstrap]]
  it.each(["valid", "update", "tampered", "download-error", "installer-error"])(
    "%s downloads execute only after verification and always clean up",
    (scenario) => {
      const directory = mkdtempSync(join(tmpdir(), "hermes-bootstrap-"));
      try {
        const bin = join(directory, "bin");
        const temporary = join(directory, "temporary");
        const home = join(directory, "O'Brien's Hermes");
        const repo = join(home, "hermes-agent");
        if (scenario === "update")
          mkdirSync(join(repo, ".git"), { recursive: true });
        mkdirSync(bin);
        mkdirSync(temporary);
        const script =
          'printf "%s\\n" "$HERMES_HOME" "$HERMES_INSTALL_DIR" "$@" > "$EXECUTION_MARKER"\nexit "${INSTALL_EXIT:-0}"\n';
        const fixture = join(directory, "fixture.sh");
        writeFileSync(
          fixture,
          scenario === "tampered" ? script + "# modified\n" : script,
        );
        // Stub only network I/O; the generated shell, checksum utilities and
        // downloaded fixture execute for real, without an actual installation.
        writeFileSync(
          join(bin, "curl"),
          '#!/bin/bash\n[ "$DOWNLOAD_ERROR" = 1 ] && exit 22\ncp "$DOWNLOAD_FIXTURE" "$3"\n',
          { mode: 0o755 },
        );
        const marker = join(directory, "executed");
        const result = spawnSync(
          "bash",
          [
            "-c",
            verifiedInstallerCommand(
              home,
              "https://example.invalid/install.sh",
              createHash("sha256").update(script).digest("hex"),
            ),
          ],
          {
            encoding: "utf8",
            env: {
              ...process.env,
              HERMES_HOME: join(directory, "unrelated"),
              HERMES_INSTALL_DIR: join(directory, "unrelated", "hermes-agent"),
              PATH: `${bin}:${process.env.PATH}`,
              TMPDIR: temporary,
              DOWNLOAD_FIXTURE: fixture,
              EXECUTION_MARKER: marker,
              DOWNLOAD_ERROR: scenario === "download-error" ? "1" : "0",
              INSTALL_EXIT: scenario === "installer-error" ? "23" : "0",
            },
          },
        );
        expect(result.error).toBeUndefined();
        const verified =
          scenario !== "tampered" && scenario !== "download-error";
        const exit = scenario === "installer-error" ? 23 : 0;
        expect(result.status).toBe(
          verified ? exit : INSTALLER_VERIFICATION_FAILED,
        );
        expect(existsSync(marker)).toBe(verified);
        if (verified) {
          expect(readFileSync(marker, "utf8").trimEnd().split("\n")).toEqual([
            home,
            repo,
            "--skip-setup",
            ...(scenario === "update"
              ? []
              : ["--commit", PINNED_INSTALL_COMMIT]),
          ]);
        }
        expect(readdirSync(temporary)).toEqual([]);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
});
