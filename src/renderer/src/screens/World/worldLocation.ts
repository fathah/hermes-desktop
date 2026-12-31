export interface WorldLocation {
  center: [longitude: number, latitude: number];
  accuracy: number;
  approximate: boolean;
}

const DEVICE_TIMEOUT_MS = 4_000;
const NETWORK_TIMEOUT_MS = 8_000;

export class DeviceLocationError extends Error {
  constructor(readonly status: "deviceDenied" | "deviceUnavailable") {
    super("Device location is unavailable.");
  }
}

function readDeviceLocation(): Promise<WorldLocation> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new DeviceLocationError("deviceUnavailable"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) =>
        resolve({
          center: [coords.longitude, coords.latitude],
          accuracy: coords.accuracy,
          approximate: false,
        }),
      (error) =>
        reject(
          new DeviceLocationError(
            error.code === error.PERMISSION_DENIED
              ? "deviceDenied"
              : "deviceUnavailable",
          ),
        ),
      {
        enableHighAccuracy: true,
        timeout: DEVICE_TIMEOUT_MS,
        maximumAge: 60_000,
      },
    );
  });
}

// @lat: [[world-preview#Location lookup]]
export async function readWorldLocation(
  signal: AbortSignal,
  allowApproximate: boolean,
): Promise<WorldLocation> {
  try {
    return await readDeviceLocation();
  } catch (error) {
    signal.throwIfAborted();
    if (
      !allowApproximate ||
      !(error instanceof DeviceLocationError) ||
      error.status === "deviceDenied"
    ) {
      throw error;
    }
    return readApproximateLocation(signal);
  }
}

export async function readApproximateLocation(
  signal: AbortSignal,
): Promise<WorldLocation> {
  const response = await fetch("https://get.geojs.io/v1/ip/geo.json", {
    credentials: "omit",
    signal: AbortSignal.any([signal, AbortSignal.timeout(NETWORK_TIMEOUT_MS)]),
  });
  if (!response.ok) throw new Error("Approximate location is unavailable.");

  const data = (await response.json()) as Record<string, unknown> | null;
  const longitude =
    typeof data?.longitude === "string" && data.longitude.trim()
      ? Number(data.longitude)
      : NaN;
  const latitude =
    typeof data?.latitude === "string" && data.latitude.trim()
      ? Number(data.latitude)
      : NaN;
  if (
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180 ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90
  ) {
    throw new Error("Approximate location coordinates are unavailable.");
  }

  const accuracyKm = Number(data?.accuracy);
  return {
    center: [longitude, latitude],
    accuracy:
      Number.isFinite(accuracyKm) && accuracyKm > 0
        ? Math.max(5, accuracyKm) * 1_000
        : 20_000,
    approximate: true,
  };
}
