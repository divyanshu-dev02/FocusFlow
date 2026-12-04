import { describe, expect, it } from "vitest";
import {
  BlinkCounter,
  calculateEyeAspectRatio,
  ObservationWindow,
  PoseSmoother,
  poseFromTransformationMatrix,
} from "./signals";

function eyeLandmarks(open = true): { x: number; y: number; z: number }[] {
  const points = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const left = [
    [0.2, 0.5],
    [0.3, open ? 0.4 : 0.49],
    [0.4, open ? 0.4 : 0.49],
    [0.5, 0.5],
    [0.4, open ? 0.6 : 0.51],
    [0.3, open ? 0.6 : 0.51],
  ];
  const right = [
    [0.5, 0.5],
    [0.6, open ? 0.4 : 0.49],
    [0.7, open ? 0.4 : 0.49],
    [0.8, 0.5],
    [0.7, open ? 0.6 : 0.51],
    [0.6, open ? 0.6 : 0.51],
  ];
  [33, 160, 158, 133, 153, 144].forEach((index, point) => {
    const [x, y] = left[point];
    points[index] = { x, y, z: 0 };
  });
  [362, 385, 387, 263, 373, 380].forEach((index, point) => {
    const [x, y] = right[point];
    points[index] = { x, y, z: 0 };
  });
  return points;
}

function matrixForYaw(degrees: number): number[] {
  const radians = (degrees * Math.PI) / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  return [cosine, 0, -sine, 0, 0, 1, 0, 0, sine, 0, cosine, 0, 0, 0, 0, 1];
}

describe("camera cue helpers", () => {
  it("calculates a symmetric eye aspect ratio and rejects incomplete landmarks", () => {
    expect(calculateEyeAspectRatio(eyeLandmarks(true))).toBeCloseTo(2 / 3);
    const incomplete = eyeLandmarks();
    incomplete[33] = undefined as never;
    expect(calculateEyeAspectRatio(incomplete)).toBeNull();
  });

  it("extracts yaw from a facial transformation matrix and rejects invalid matrices", () => {
    expect(poseFromTransformationMatrix(matrixForYaw(20))?.yaw).toBeCloseTo(20);
    expect(poseFromTransformationMatrix([Number.NaN])).toBeNull();
  });

  it("smooths brief pose changes and resets after face loss", () => {
    const smoother = new PoseSmoother();
    expect(smoother.add({ yaw: 0, pitch: 0, roll: 0 })?.yaw).toBe(0);
    expect(smoother.add({ yaw: 30, pitch: 0, roll: 0 })?.yaw).toBeCloseTo(9);
    expect(smoother.add(null)).toBeNull();
    expect(smoother.add({ yaw: -25, pitch: 0, roll: 0 })?.yaw).toBe(-25);
  });

  it("calibrates blink thresholds and ignores one-frame eye closures", () => {
    const detector = new BlinkCounter();
    for (let time = 0; time <= 1_500; time += 100) detector.addSample(0.3, time);
    detector.addSample(0.05, 1_600);
    detector.addSample(0.3, 1_660);
    expect(detector.blinkCount).toBe(0);

    detector.addSample(0.05, 1_800);
    detector.addSample(0.05, 1_900);
    detector.addSample(0.3, 2_000);
    expect(detector.blinkCount).toBe(1);
    expect(detector.averageBlinkDurationMs).toBe(200);
    expect(detector.blinksPerObservedMinute).toBeNull();

    detector.addSample(0.05, 2_100);
    detector.addSample(null, 2_200);
    detector.addSample(0.3, 2_300);
    expect(detector.blinkCount).toBe(1);
  });

  it("counts steady forward-facing time but clears dwell across long gaps or turns", () => {
    const window = new ObservationWindow();
    for (let time = 0; time <= 1_000; time += 100) {
      window.addPose({ yaw: 2, pitch: -1, roll: 0 }, time);
    }
    expect(window.steadyDurationSeconds).toBe(1);
    expect(window.quality).toBe("steady");

    window.addPose({ yaw: 30, pitch: 0, roll: 0 }, 1_100);
    window.addPose({ yaw: 2, pitch: 0, roll: 0 }, 2_000);
    expect(window.steadyDurationSeconds).toBe(1);
  });

  it("reports limited tracking when the observed pose is unstable", () => {
    const window = new ObservationWindow();
    for (let time = 0; time < 10; time += 1) {
      window.addPose({ yaw: time % 2 === 0 ? -17 : 17, pitch: 0, roll: 0 }, time * 50);
    }
    expect(window.quality).toBe("limited");
  });
});
