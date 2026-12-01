/**
 * IntelliCross - IoU Multi-Frame Tracker & Distance Estimator
 * ===========================================================
 * Ported & extended from backend/app/detection/tracker.py & distance.py.
 * Adds 5-of-8 multi-frame confirmation to suppress single-frame false positives
 * on blurry, distant, night, or rain frames.
 */

export type BBox = [number, number, number, number]; // [x1, y1, x2, y2]

export function boxIoU(a: BBox, b: BBox): number {
  const interX1 = Math.max(a[0], b[0]);
  const interY1 = Math.max(a[1], b[1]);
  const interX2 = Math.min(a[2], b[2]);
  const interY2 = Math.min(a[3], b[3]);
  const interW = Math.max(0, interX2 - interX1);
  const interH = Math.max(0, interY2 - interY1);
  const inter = interW * interH;
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const union = areaA + areaB - inter;
  return union > 0 ? inter / union : 0;
}

export interface TrackableDetection {
  className: string;
  confidence: number;
  bbox: BBox;
  isEmergency: boolean;
}

export interface TrackedDetection extends TrackableDetection {
  trackId: number;
  confirmedFrames: number;
  windowLength: number;
  isMultiFrameConfirmed: boolean;
  estimatedDistanceM: number | null;
}

interface InternalTrack {
  trackId: number;
  bbox: BBox;
  className: string;
  framesMissing: number;
  emergencyHistory: boolean[]; // sliding window of last 8 frames
  distanceHistory: number[];
}

export class MultiFrameTracker {
  private iouThreshold: number;
  private maxMissingFrames: number;
  private windowSize: number;
  private confirmThreshold: number;
  private tracks = new Map<number, InternalTrack>();
  private nextId = 0;

  constructor(options?: {
    iouThreshold?: number;
    maxMissingFrames?: number;
    windowSize?: number;
    confirmThreshold?: number;
  }) {
    this.iouThreshold = options?.iouThreshold ?? 0.3;
    this.maxMissingFrames = options?.maxMissingFrames ?? 5;
    this.windowSize = options?.windowSize ?? 8;
    this.confirmThreshold = options?.confirmThreshold ?? 5;
  }

  reset() {
    this.tracks.clear();
    this.nextId = 0;
  }

  update(detections: TrackableDetection[], focalLengthPx = 900, assumedHeightM = 2.1): TrackedDetection[] {
    const unmatchedTracks = new Set(this.tracks.keys());
    const output: TrackedDetection[] = [];

    for (const det of detections) {
      let bestId: number | null = null;
      let bestScore = 0;

      for (const tid of unmatchedTracks) {
        const track = this.tracks.get(tid)!;
        const score = boxIoU(det.bbox, track.bbox);
        if (score > bestScore) {
          bestScore = score;
          bestId = tid;
        }
      }

      let track: InternalTrack;
      if (bestId !== null && bestScore >= this.iouThreshold) {
        track = this.tracks.get(bestId)!;
        track.bbox = det.bbox;
        track.className = det.className;
        track.framesMissing = 0;
        unmatchedTracks.delete(bestId);
      } else {
        this.nextId += 1;
        track = {
          trackId: this.nextId,
          bbox: det.bbox,
          className: det.className,
          framesMissing: 0,
          emergencyHistory: [],
          distanceHistory: [],
        };
        this.tracks.set(track.trackId, track);
      }

      track.emergencyHistory.push(det.isEmergency);
      if (track.emergencyHistory.length > this.windowSize) {
        track.emergencyHistory.shift();
      }

      const bboxHeight = Math.max(1, det.bbox[3] - det.bbox[1]);
      const estDist = Math.round(((assumedHeightM * focalLengthPx) / bboxHeight) * 10) / 10;
      track.distanceHistory.push(estDist);
      if (track.distanceHistory.length > 10) {
        track.distanceHistory.shift();
      }

      const confirmedFrames = track.emergencyHistory.filter(Boolean).length;
      output.push({
        ...det,
        trackId: track.trackId,
        confirmedFrames,
        windowLength: track.emergencyHistory.length,
        isMultiFrameConfirmed: confirmedFrames >= this.confirmThreshold,
        estimatedDistanceM: Number.isFinite(estDist) ? estDist : null,
      });
    }

    // Age out unmatched tracks
    for (const tid of unmatchedTracks) {
      const track = this.tracks.get(tid)!;
      track.framesMissing += 1;
      track.emergencyHistory.push(false);
      if (track.emergencyHistory.length > this.windowSize) {
        track.emergencyHistory.shift();
      }
      if (track.framesMissing > this.maxMissingFrames) {
        this.tracks.delete(tid);
      }
    }

    return output;
  }
}

export function estimateDistanceMeters(
  bboxHeightPx: number,
  focalLengthPx = 900,
  vehicleHeightM = 2.1
): number {
  if (bboxHeightPx <= 1) return Infinity;
  return (vehicleHeightM * focalLengthPx) / bboxHeightPx;
}
