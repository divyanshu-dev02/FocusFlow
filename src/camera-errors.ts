interface CameraErrorLike {
  name?: unknown;
  message?: unknown;
  constraint?: unknown;
}

function cameraErrorDetails(error: unknown): CameraErrorLike {
  if (typeof error !== "object" || error === null) return {};
  return error as CameraErrorLike;
}

export function describeCameraError(error: unknown): string {
  const details = cameraErrorDetails(error);
  const name = typeof details.name === "string" ? details.name : "";
  const message = typeof details.message === "string" ? details.message : String(error);

  switch (name) {
    case "NotAllowedError":
      return "Camera access was blocked by the browser or site settings. Allow camera access for this site, then try again.";
    case "NotFoundError":
      return "No camera was found. Connect a camera or choose one in browser settings.";
    case "NotReadableError":
      return "The camera is already in use or unavailable. Close other apps or tabs using it, then try again.";
    case "OverconstrainedError": {
      const constraint = typeof details.constraint === "string" ? ` (${details.constraint})` : "";
      return `The camera does not support a requested video setting${constraint}. Try another camera or browser.`;
    }
    case "SecurityError":
      return "Browser security settings blocked camera access. Open the HTTPS page directly and allow camera access.";
    default:
      return `Couldn't start camera observation${name ? ` (${name})` : ""}: ${message || "Unknown camera setup error."}`;
  }
}
