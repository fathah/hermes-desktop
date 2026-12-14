// Review the release, commit and both bootstrap hashes together.
// @lat: [[installer-runtime#Reviewed installation baseline]]
export const PINNED_INSTALL_VERSION = "1.0.2";
export const PINNED_INSTALL_COMMIT = "750c82d8c6ea29fe0d431cd71d4baef86692eb64";
export const PINNED_INSTALL_SHA256 =
  "834210f073bf44b46d7831cb909287a5582de9dcad322c76e8fd7a70339faa39";
export const INSTALLER_VERIFICATION_FAILED = 87;

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

export function verifiedInstallerCommand(
  hermesHome: string,
  url = `https://raw.githubusercontent.com/NousResearch/hermes-agent/${PINNED_INSTALL_COMMIT}/scripts/install.sh`,
  sha256 = PINNED_INSTALL_SHA256,
): string {
  if (!/^[a-f0-9]{64}$/.test(sha256))
    throw new Error("Invalid installer SHA-256");
  return [
    "set -eo pipefail",
    `installer_tmp="$(mktemp)" || exit ${INSTALLER_VERIFICATION_FAILED}`,
    `trap 'rm -f "$installer_tmp"' EXIT`,
    `curl -fsSL -o "$installer_tmp" -- ${shellQuote(url)} || exit ${INSTALLER_VERIFICATION_FAILED}`,
    `installer_actual="$( (sha256sum "$installer_tmp" 2>/dev/null || shasum -a 256 "$installer_tmp") | awk '{print $1}' )" || exit ${INSTALLER_VERIFICATION_FAILED}`,
    `if [ "$installer_actual" != "${sha256}" ]; then echo "Hermes installer checksum mismatch; refusing to execute." >&2; exit ${INSTALLER_VERIFICATION_FAILED}; fi`,
    // A sourced shell profile may have redirected the confirmed target.
    `export HERMES_HOME=${shellQuote(hermesHome)}`,
    'export HERMES_INSTALL_DIR="$HERMES_HOME/hermes-agent"',
    // An explicit pin overrides the Agent's channel and downgrade checks.
    "installer_args=(--skip-setup)",
    `if [[ ! -e "$HERMES_INSTALL_DIR/.git" ]]; then installer_args+=(--commit ${PINNED_INSTALL_COMMIT}); fi`,
    'bash "$installer_tmp" "${installer_args[@]}"',
  ].join("\n");
}
