export type RemoteGatewayConnectResult =
  | { connected: true; authMode: "token" | "oauth" }
  | { connected: false; authMode: null; reason: "unreachable" | "connection" }
  | { connected: false; authMode: "token"; reason: "connection" }
  | { connected: false; authMode: "oauth"; reason: "cancelled" | "sign-in" };

export type RemoteGatewayAction = "start" | "stop" | "restart";

export type RemoteGatewayActionResult =
  | { success: true }
  | {
      success: false;
      error: string;
      failureKind: "failed" | "unconfirmed";
    };

export type RemoteGatewayCommandStatus = {
  pending: boolean;
  failure?: { error: string };
};
