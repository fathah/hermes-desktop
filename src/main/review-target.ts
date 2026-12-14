import { createHmac, randomBytes } from "node:crypto";
import { PROFILE_NAME_RE } from "../shared/profile-name";
import type { ReviewTarget } from "../shared/review-target";
import { getConnectionConfig, type ConnectionConfig } from "./config";
import { providerTargetRevision } from "./provider-request-target";
import { sshMachineKey } from "./ssh-identity";

const key = randomBytes(32);

function capture(
  connectionId: string,
  profile: string,
): { connection: ConnectionConfig; revision: string } {
  if (
    typeof connectionId !== "string" ||
    !connectionId.trim() ||
    typeof profile !== "string" ||
    !PROFILE_NAME_RE.test(profile) ||
    profile === "all"
  )
    throw new Error("Review requires a connection and one named profile.");
  const connection = getConnectionConfig(connectionId);
  const revision = createHmac("sha256", key)
    .update(
      JSON.stringify([
        connectionId,
        profile,
        providerTargetRevision(connection),
        connection.mode === "ssh" ? sshMachineKey(connection.ssh) : null,
      ]),
    )
    .digest("hex");
  return { connection, revision };
}

// @lat: [[scheduled-jobs#Review targets]]
export function getReviewTarget(
  connectionId: string,
  profile: string,
): ReviewTarget {
  const { revision } = capture(connectionId, profile);
  return { connectionId, profile, revision };
}

/** Re-read the explicit registry entry, never the selected connection. */
export function assertReviewTarget(target: ReviewTarget): ConnectionConfig {
  if (!target || typeof target.revision !== "string")
    throw new Error("Invalid review target.");
  const { connection, revision } = capture(target.connectionId, target.profile);
  if (revision !== target.revision)
    throw new Error("Review connection changed. Refresh before continuing.");
  return connection;
}
