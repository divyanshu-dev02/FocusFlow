import { describe, expect, it } from "vitest";
import { describeCameraError } from "./camera-errors";

describe("camera error messages", () => {
  it("explains browser permission errors", () => {
    expect(describeCameraError(new DOMException("Permission denied", "NotAllowedError"))).toContain(
      "Allow camera access for this site",
    );
  });

  it("explains camera-in-use errors even when the browser throws a plain object", () => {
    expect(describeCameraError({ name: "NotReadableError", message: "Device is busy" })).toContain(
      "already in use",
    );
  });

  it("preserves the name and message of unexpected setup errors", () => {
    expect(describeCameraError({ name: "ModelError", message: "fetch failed" })).toBe(
      "Couldn't start camera observation (ModelError): fetch failed",
    );
  });
});
