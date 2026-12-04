export type Pose = {
  yaw: number;
  pitch: number;
  roll: number;
};

export type Quality = "idle" | "warming" | "limited" | "steady";

type Point3D = {
  x: number;
  y: number;
  z: number;
};

const LEFT_EYE = [33, 160, 158, 133, 153, 144] as const;
const RIGHT_EYE = [362, 385, 387, 263, 373, 380] as const;

const distance = (a: Point3D, b: Point3D): number =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

function eyeAspectRatio(landmarks: Point3D[], indices: readonly number[]): number | null {
  const points = indices.map((index) => landmarks[index]);
  if (points.some((point) => !point)) return null;

  const [outer, upperOuter, upperInner, inner, lowerInner, lowerOuter] = points as [
    Point3D,
    Point3D,
    Point3D,
    Point3D,
    Point3D,
    Point3D,
  ];
  const eyeWidth = distance(outer, inner);
  if (eyeWidth < 0.0001) return null;

  return (distance(upperOuter, lowerOuter) + distance(upperInner, lowerInner)) / (2 * eyeWidth);
}

export function calculateEyeAspectRatio(landmarks: Point3D[]): number | null {
  const left = eyeAspectRatio(landmarks, LEFT_EYE);
  const right = eyeAspectRatio(landmarks, RIGHT_EYE);
  if (left === null || right === null) return null;
  return (left + right) / 2;
}

export function poseFromTransformationMatrix(data: ArrayLike<number>): Pose | null {
  if (data.length < 16 || Array.from(data).slice(0, 16).some((value) => !Number.isFinite(value))) {
    return null;
  }

  // MediaPipe returns a column-major 4x4 facial transform matrix.
  const r00 = data[0];
  const r10 = data[1];
  const r20 = data[2];
  const r21 = data[6];
  const r22 = data[10];
  const yaw = Math.asin(Math.max(-1, Math.min(1, -r20)));
  const nearGimbalLock = Math.abs(r20) > 0.999;
  const pitch = nearGimbalLock ? 0 : Math.atan2(r21, r22);
  const roll = nearGimbalLock ? Math.atan2(-data[4], data[5]) : Math.atan2(r10, r00);

  return {
    yaw: (yaw * 180) / Math.PI,
    pitch: (pitch * 180) / Math.PI,
    roll: (roll * 180) / Math.PI,
  };
}

export class PoseSmoother {
  private readonly smoothing = 0.3;
  private pose: Pose | null = null;

  add(pose: Pose | null): Pose | null {
    if (pose === null) {
      this.pose = null;
      return null;
    }

    if (this.pose === null) {
      this.pose = { ...pose };
      return this.pose;
    }

    this.pose = {
      yaw: this.smoothAngle(this.pose.yaw, pose.yaw),
      pitch: this.smoothAngle(this.pose.pitch, pose.pitch),
      roll: this.smoothAngle(this.pose.roll, pose.roll),
    };
    return this.pose;
  }

  private smoothAngle(previous: number, next: number): number {
    const difference = ((next - previous + 540) % 360) - 180;
    return previous + difference * this.smoothing;
  }
}

export class BlinkCounter {
  private readonly calibrationMs = 1_500;
  private readonly minClosedMs = 80;
  private readonly maxClosedMs = 500;
  private readonly baselineSamples: number[] = [];
  private baseline: number | null = null;
  private closedAt: number | null = null;
  private count = 0;
  private closedDurationMs = 0;
  private observedMs = 0;
  private lastValidSampleAt: number | null = null;
  private startedAt: number | null = null;

  addSample(ear: number | null, timestampMs: number): number {
    if (this.startedAt === null) this.startedAt = timestampMs;
    if (ear === null || !Number.isFinite(ear) || ear <= 0) {
      this.closedAt = null;
      this.lastValidSampleAt = null;
      return this.count;
    }

    if (timestampMs - this.startedAt < this.calibrationMs) {
      if (ear > 0.08) this.baselineSamples.push(ear);
      return this.count;
    }

    if (this.baseline === null && this.baselineSamples.length >= 8) {
      const sorted = [...this.baselineSamples].sort((a, b) => a - b);
      this.baseline = sorted[Math.floor(sorted.length * 0.75)] ?? null;
    }
    if (this.baseline === null) return this.count;

    if (this.lastValidSampleAt !== null) {
      const interval = timestampMs - this.lastValidSampleAt;
      if (interval > 0 && interval <= 250) this.observedMs += interval;
      else this.closedAt = null;
    }
    this.lastValidSampleAt = timestampMs;

    if (ear < this.baseline * 0.68) {
      if (this.closedAt === null) this.closedAt = timestampMs;
      return this.count;
    }

    if (this.closedAt !== null) {
      const closedDuration = timestampMs - this.closedAt;
      if (closedDuration >= this.minClosedMs && closedDuration <= this.maxClosedMs) {
        this.count += 1;
        this.closedDurationMs += closedDuration;
      }
      this.closedAt = null;
    }

    if (ear > this.baseline * 0.82) {
      this.baseline = this.baseline * 0.99 + ear * 0.01;
    }
    return this.count;
  }

  get blinkCount(): number {
    return this.count;
  }

  get averageBlinkDurationMs(): number | null {
    return this.count ? Math.round(this.closedDurationMs / this.count) : null;
  }

  get blinksPerObservedMinute(): number | null {
    return this.observedMs >= 15_000 ? Math.round(this.count * 60_000 / this.observedMs) : null;
  }

  get isCalibrating(): boolean {
    return this.baseline === null;
  }

  get hasEyeSamples(): boolean {
    return this.baselineSamples.length > 0;
  }
}

export class ObservationWindow {
  private readonly recentPoses: Pose[] = [];
  private readonly maxSamples = 24;
  private readonly maxAngleDegrees = 18;
  private readonly minStableSamples = 8;
  private steadySince: number | null = null;
  private steadyDurationMs = 0;
  private lastTimestamp: number | null = null;
  private validPoseSamples = 0;

  addPose(pose: Pose | null, timestampMs: number): void {
    if (pose === null) {
      this.recentPoses.length = 0;
      this.steadySince = null;
      this.lastTimestamp = timestampMs;
      return;
    }

    this.validPoseSamples += 1;
    this.recentPoses.push(pose);
    if (this.recentPoses.length > this.maxSamples) this.recentPoses.shift();

    const withinForwardRange =
      Math.abs(pose.yaw) <= this.maxAngleDegrees && Math.abs(pose.pitch) <= this.maxAngleDegrees;
    if (!withinForwardRange) {
      this.steadySince = null;
      this.lastTimestamp = timestampMs;
      return;
    }

    if (this.steadySince === null || this.lastTimestamp === null || timestampMs - this.lastTimestamp > 500) {
      this.steadySince = timestampMs;
    } else {
      this.steadyDurationMs += Math.max(0, timestampMs - this.lastTimestamp);
    }
    this.lastTimestamp = timestampMs;
  }

  get steadyDurationSeconds(): number {
    return Math.floor(this.steadyDurationMs / 1_000);
  }

  get quality(): Quality {
    if (this.validPoseSamples < this.minStableSamples) return "warming";
    if (this.recentPoses.length < this.minStableSamples) return "limited";
    if (this.standardDeviation("yaw") > 8 || this.standardDeviation("pitch") > 8) return "limited";
    return "steady";
  }

  private standardDeviation(axis: "yaw" | "pitch"): number {
    const mean = this.recentPoses.reduce((sum, pose) => sum + pose[axis], 0) / this.recentPoses.length;
    const variance =
      this.recentPoses.reduce((sum, pose) => sum + (pose[axis] - mean) ** 2, 0) / this.recentPoses.length;
    return Math.sqrt(variance);
  }
}
