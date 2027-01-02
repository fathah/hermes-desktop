export const GATEWAY_STATUS_CHANGED_EVENT = "hermes-gateway-status-changed";

export interface GatewayStatusChangedDetail {
  profile: string;
  connectionId?: string;
  running: boolean;
}

function normalizeGatewayProfile(profile?: string): string {
  return profile || "default";
}

export function publishGatewayStatusChanged(
  detail: Omit<GatewayStatusChangedDetail, "profile"> & { profile?: string },
): void {
  window.dispatchEvent(
    new CustomEvent<GatewayStatusChangedDetail>(GATEWAY_STATUS_CHANGED_EVENT, {
      detail: {
        ...detail,
        profile: normalizeGatewayProfile(detail.profile),
      },
    }),
  );
}

export function matchesGatewayStatusScope(
  detail: GatewayStatusChangedDetail | null | undefined,
  scope: { profile?: string; connectionId?: string },
): boolean {
  if (!detail) return false;
  if (detail.profile !== normalizeGatewayProfile(scope.profile)) return false;
  if (
    detail.connectionId &&
    scope.connectionId &&
    detail.connectionId !== scope.connectionId
  ) {
    return false;
  }
  return true;
}
