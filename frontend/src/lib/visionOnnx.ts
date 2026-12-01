/**
 * IntelliCross In-Browser Indian Emergency Vehicle Vision Engine (ONNX Runtime Web)
 * =================================================================================
 * Engineered specifically for Indian road conditions & Indian emergency vehicle standards:
 *  - Indian 108 / 102 Ambulances (Force Traveller, Tata Winger, Maruti Eeco)
 *  - Indian Fire Brigade Tenders (Tata, Ashok Leyland, Eicher)
 *  - Indian Police Patrol / PCR / Dial 100 / Dial 112 (Mahindra Bolero, Scorpio, Toyota Innova)
 *  - Indian Disaster Management & Rescue Tenders (NDRF, SDRF, CISF, 112 rescue trucks)
 *
 * Blur- & Distance-Resilient Features:
 *  - Aspect-ratio-preserving YOLO letterbox preprocessing (gray-114 padding)
 *  - Automatic Laplacian sharpness check + fast 3x3 unsharp-mask deblurring on blurry frames
 *  - Adaptive Distance Boost: full frame + center-horizon zoom tile + 2x2 overlapping tiles
 *    so distant approaching emergency vehicles are resolved clearly
 *  - Indian roof-beacon (red/blue/amber) & livery colour-contrast cue scoring
 *  - 5-of-8 multi-frame confirmation via MultiFrameTracker
 *  - NO SILENT MOCK FALLBACK: exposes `isDemoMode` explicitly so UI shows
 *    "Demo mode, not real detection" whenever a real .onnx model is not loaded.
 */

import * as ort from 'onnxruntime-web/all';
import { boxIoU, MultiFrameTracker, type BBox } from './tracker';
import type { ConfidenceTier, DetectionRecord } from '../types/domain';

export const STARTER_INDIAN_MODEL_URL = `${import.meta.env.BASE_URL}models/intellicross_india_v2.onnx`;
export const STARTER_INDIAN_MODEL_VERSION = 'v2.0.0-india-ev';
export const STRICT_INDIAN_MODEL_URL = `${import.meta.env.BASE_URL}models/intellicross_india_v3.onnx`;
export const STRICT_INDIAN_MODEL_VERSION = 'v2.1.0-india-strict';
export const INDIAN_EV_CLASSES = ['ambulance', 'fire_truck', 'police', 'disaster_rescue'] as const;

const isolatedWasmThreadsAvailable =
  typeof window !== 'undefined' &&
  window.crossOriginIsolated &&
  typeof SharedArrayBuffer !== 'undefined';
ort.env.wasm.numThreads = isolatedWasmThreadsAvailable ? 0 : 1;

export type SupportedInputSize = 416 | 640 | 960 | 1280;

export interface VisionEngineConfig {
  inputSize: SupportedInputSize;
  slicedInference: boolean;
  autoDeblur: boolean;
  indianCueGate: boolean;
  blurThreshold: number;
  highThreshold: number;
  mediumThreshold: number;
  lowThreshold: number;
  minPixelsForHighConf: number;
  classes: string[];
}

export const DEFAULT_VISION_CONFIG: VisionEngineConfig = {
  inputSize: 416,
  slicedInference: true,
  autoDeblur: true,
  indianCueGate: true,
  blurThreshold: 145,
  highThreshold: 0.72,
  mediumThreshold: 0.48,
  lowThreshold: 0.42,
  minPixelsForHighConf: 18,
  classes: [...INDIAN_EV_CLASSES],
};

const EMERGENCY_CLASS_SET = new Set([
  'ambulance',
  'fire_truck',
  'firetruck',
  'police',
  'disaster_rescue',
  'rescue_tender',
  'ndrf',
  'other_emergency',
]);

export interface VisionClues {
  flashingLightsScore: number;
  textClueScore: number;
  tooFewPixels: boolean;
}

export interface FrameInferenceOutput {
  detections: DetectionRecord[];
  inferenceMs: number;
  isDemoMode: boolean;
  modelVersion: string;
  sharpnessScore: number;
  deblurApplied: boolean;
  tilesEvaluated: number;
  warning?: string;
}

export interface VisionModelStatus {
  loading: boolean;
  progress: number | null;
  loaded: boolean;
  version: string;
  provider: string;
}

/**
 * RGB -> HSV helper (h in 0..360, s in 0..1, v in 0..1)
 */
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

/**
 * Compute Laplacian variance sharpness metric (fast strided grayscale pass).
 * Low values (< ~145) indicate motion blur, defocus blur, or distant low-detail frames.
 */
export function measureLaplacianSharpness(imageData: ImageData): number {
  const { width, height, data } = imageData;
  if (width < 4 || height < 4) return 0;

  // Stride for real-time speed on large 1080p/720p frames
  const stride = Math.max(1, Math.floor(Math.min(width, height) / 180));
  let sum = 0;
  let sumSq = 0;
  let count = 0;

  const grayAt = (x: number, y: number): number => {
    const idx = (y * width + x) * 4;
    return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  };

  for (let y = stride; y < height - stride; y += stride) {
    for (let x = stride; x < width - stride; x += stride) {
      const c = grayAt(x, y);
      const lap =
        grayAt(x - stride, y) +
        grayAt(x + stride, y) +
        grayAt(x, y - stride) +
        grayAt(x, y + stride) -
        4 * c;
      sum += lap;
      sumSq += lap * lap;
      count++;
    }
  }

  if (count === 0) return 0;
  const mean = sum / count;
  const variance = Math.max(0, sumSq / count - mean * mean);
  return Math.round(variance * 10) / 10;
}

/**
 * Fast 3x3 unsharp-mask deblurring filter for blurry/motion-blurred road frames.
 * Restores edge contrast on roof light-bars, 108/112 lettering, and Indian vehicle silhouettes.
 */
export function applyUnsharpMask(imageData: ImageData, amount = 0.85): ImageData {
  const { width, height, data } = imageData;
  const out = new Uint8ClampedArray(data.length);

  for (let y = 0; y < height; y++) {
    const yPrev = y > 0 ? y - 1 : 0;
    const yNext = y < height - 1 ? y + 1 : height - 1;
    for (let x = 0; x < width; x++) {
      const xPrev = x > 0 ? x - 1 : 0;
      const xNext = x < width - 1 ? x + 1 : width - 1;
      const idx = (y * width + x) * 4;

      const idxT = (yPrev * width + x) * 4;
      const idxB = (yNext * width + x) * 4;
      const idxL = (y * width + xPrev) * 4;
      const idxR = (y * width + xNext) * 4;

      for (let ch = 0; ch < 3; ch++) {
        const center = data[idx + ch];
        const blur =
          (center * 4 + data[idxT + ch] + data[idxB + ch] + data[idxL + ch] + data[idxR + ch]) *
          0.125;
        const sharpened = center + amount * (center - blur);
        out[idx + ch] = sharpened < 0 ? 0 : sharpened > 255 ? 255 : sharpened;
      }
      out[idx + 3] = data[idx + 3];
    }
  }

  if (typeof ImageData !== 'undefined') {
    return new ImageData(out, width, height);
  }
  return { data: out, width, height, colorSpace: 'srgb' } as ImageData;
}

/**
 * Evaluate Indian emergency vehicle visual clues inside a bounding box:
 *  - Roof beacons: Red, Blue, and Amber/Orange strobe bars
 *  - Indian liveries: 108 white+red/yellow ambulance, fire-red tender,
 *    Dial 100/112 white+red/blue police, NDRF/SDRF bright orange rescue bands
 */
export function evaluateVisualClues(
  imageData: ImageData,
  bbox: BBox,
  minPixels = 18
): VisionClues {
  const [rawX1, rawY1, rawX2, rawY2] = bbox;
  const x1 = Math.max(0, Math.floor(rawX1));
  const y1 = Math.max(0, Math.floor(rawY1));
  const x2 = Math.min(imageData.width, Math.ceil(rawX2));
  const y2 = Math.min(imageData.height, Math.ceil(rawY2));
  const bw = Math.max(0, x2 - x1);
  const bh = Math.max(0, y2 - y1);

  if (bw < minPixels || bh < minPixels) {
    return { flashingLightsScore: 0, textClueScore: 0, tooFewPixels: true };
  }

  const data = imageData.data;
  const topEnd = y1 + Math.max(1, Math.floor(bh * 0.36));
  let topPixels = 0;
  let redLightPx = 0;
  let blueLightPx = 0;
  let amberLightPx = 0;

  let bodyPixels = 0;
  let whiteBodyPx = 0;
  let redOrangeMarkPx = 0;
  let yellowBandPx = 0;
  let strongEdgeTransitions = 0;

  const step = bw * bh > 40000 ? 2 : 1;

  for (let y = y1; y < y2; y += step) {
    let prevBright = false;
    for (let x = x1; x < x2; x += step) {
      const idx = (y * imageData.width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const [h, s, v] = rgbToHsv(r, g, b);

      if (y < topEnd) {
        topPixels++;
        const isRed = (h <= 18 || h >= 340) && s > 0.45 && v > 0.4;
        const isBlue = h >= 195 && h <= 255 && s > 0.45 && v > 0.4;
        const isAmber = h > 18 && h <= 46 && s > 0.55 && v > 0.55;
        if (isRed) redLightPx++;
        if (isBlue) blueLightPx++;
        if (isAmber) amberLightPx++;
      } else {
        bodyPixels++;
        const isWhite = s < 0.22 && v > 0.7;
        const isRedOrangeMark = (h <= 28 || h >= 340) && s > 0.48 && v > 0.35;
        const isYellowBand = h >= 38 && h <= 64 && s > 0.45 && v > 0.5;
        if (isWhite) whiteBodyPx++;
        if (isRedOrangeMark) redOrangeMarkPx++;
        if (isYellowBand) yellowBandPx++;
        const bright = v > 0.65;
        if (bright !== prevBright) strongEdgeTransitions++;
        prevBright = bright;
      }
    }
  }

  const redRatio = topPixels > 0 ? redLightPx / topPixels : 0;
  const blueRatio = topPixels > 0 ? blueLightPx / topPixels : 0;
  const amberRatio = topPixels > 0 ? amberLightPx / topPixels : 0;
  const dualBeaconBonus =
    (redRatio > 0.01 && blueRatio > 0.01) || (redRatio > 0.01 && amberRatio > 0.01) ? 0.32 : 0;
  const flashingLightsScore = Math.min(
    1,
    redRatio * 5 + blueRatio * 6 + amberRatio * 4 + dualBeaconBonus
  );

  const whiteRatio = bodyPixels > 0 ? whiteBodyPx / bodyPixels : 0;
  const redOrangeRatio = bodyPixels > 0 ? redOrangeMarkPx / bodyPixels : 0;
  const yellowRatio = bodyPixels > 0 ? yellowBandPx / bodyPixels : 0;
  const edgeDensity = bodyPixels > 0 ? strongEdgeTransitions / bodyPixels : 0;

  // Covers Indian 108 white+red/orange, Fire bright red, Police white+red/blue, NDRF orange/white
  // Plain yellow school buses (no white, no red/orange) and plain white Innovas (no red/orange) score 0.
  const hasIndianLiveryContrast =
    (whiteRatio > 0.16 && redOrangeRatio > 0.014) || redOrangeRatio > 0.2;

  const textClueScore = hasIndianLiveryContrast
    ? Math.min(
        1,
        whiteRatio * 0.4 +
          redOrangeRatio * 3.5 +
          yellowRatio * 1.5 +
          Math.min(0.2, edgeDensity * 1.4)
      )
    : 0;

  return {
    flashingLightsScore: Math.round(flashingLightsScore * 100) / 100,
    textClueScore: Math.round(textClueScore * 100) / 100,
    tooFewPixels: false,
  };
}

function nmsBoxes<T extends { bbox: BBox; confidence: number }>(items: T[], iouThreshold = 0.45): T[] {
  const sorted = [...items].sort((a, b) => b.confidence - a.confidence);
  const keep: T[] = [];
  for (const item of sorted) {
    if (!keep.some((k) => boxIoU(k.bbox, item.bbox) > iouThreshold)) {
      keep.push(item);
    }
  }
  return keep;
}

export function classifyConfidenceTier(
  confidence: number,
  tooFewPixels: boolean,
  config: VisionEngineConfig = DEFAULT_VISION_CONFIG
): ConfidenceTier {
  if (tooFewPixels) return 'low';
  if (confidence >= config.highThreshold) return 'high';
  if (confidence >= config.mediumThreshold) return 'medium';
  return 'low';
}

/**
 * Indian Emergency Vehicle Beacon & Livery Verification Gate.
 * Filters out plain civilian vehicles (e.g., plain white Innovas, blue buses, plain yellow school buses)
 * that exhibit zero roof-beacon AND zero Indian emergency livery contrast unless model confidence is >= 0.92.
 */
export function passesIndianCueGate(confidence: number, clues: VisionClues): boolean {
  if (confidence >= 0.92) return true;
  if (clues.tooFewPixels) return confidence >= 0.55;
  return clues.flashingLightsScore + clues.textClueScore >= 0.1;
}

export class BrowserVisionEngine {
  private session: ort.InferenceSession | null = null;
  private modelVersion = 'v0.0.0-demo';
  private modelUrl: string | null = null;
  private modelLockedInputSize: SupportedInputSize | null = null;
  private executionProvider = 'none';
  private config: VisionEngineConfig;
  private tracker = new MultiFrameTracker({ windowSize: 8, confirmThreshold: 5 });

  constructor(config?: Partial<VisionEngineConfig>) {
    this.config = { ...DEFAULT_VISION_CONFIG, ...config };
  }

  isRealModelLoaded(): boolean {
    return this.session !== null;
  }

  getModelVersion(): string {
    return this.modelVersion;
  }

  getModelUrl(): string | null {
    return this.modelUrl;
  }

  getExecutionProvider(): string {
    return this.executionProvider;
  }

  getLockedInputSize(): SupportedInputSize | null {
    return this.modelLockedInputSize;
  }

  getConfig(): VisionEngineConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<VisionEngineConfig>) {
    this.config = { ...this.config, ...patch };
    if (this.modelLockedInputSize !== null) {
      this.config.inputSize = this.modelLockedInputSize;
    }
  }

  resetTracker() {
    this.tracker.reset();
  }

  private detectInputSizeFromSession(session: ort.InferenceSession, fallback?: number) {
    const validSizes: SupportedInputSize[] = [416, 640, 960, 1280];
    try {
      const meta = (
        session as unknown as {
          inputMetadata?: Array<{ dimensions?: Array<number | string> }>;
        }
      ).inputMetadata;
      const dims = meta?.[0]?.dimensions;
      const h = dims && typeof dims[2] === 'number' ? dims[2] : undefined;
      if (h && validSizes.includes(h as SupportedInputSize)) {
        this.modelLockedInputSize = h as SupportedInputSize;
        this.config.inputSize = h as SupportedInputSize;
        return;
      }
    } catch {
      // Fallback below
    }
    if (fallback && validSizes.includes(fallback as SupportedInputSize)) {
      this.modelLockedInputSize = fallback as SupportedInputSize;
      this.config.inputSize = fallback as SupportedInputSize;
    } else {
      this.modelLockedInputSize = null;
    }
  }

  private async createSessionWithFallback(source: Uint8Array): Promise<ort.InferenceSession> {
    const providers: string[] = [];
    if (typeof navigator !== 'undefined' && 'gpu' in navigator) providers.push('webgpu');
    try {
      if (typeof document !== 'undefined' && document.createElement('canvas').getContext('webgl')) {
        providers.push('webgl');
      }
    } catch {
      // The WASM provider remains available when WebGL context creation is blocked.
    }
    providers.push('wasm');

    let lastError: unknown;
    for (let index = 0; index < providers.length; index++) {
      try {
        const options = {
          executionProviders: providers.slice(index),
        };
        const session = await ort.InferenceSession.create(source, options);
        this.executionProvider = providers[index];
        return session;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }

  private async downloadModel(
    url: string,
    onProgress?: (progress: number | null) => void
  ): Promise<Uint8Array> {
    const readResponse = async (response: Response): Promise<Uint8Array> => {
      if (!response.ok) throw new Error(`Model request failed with status ${response.status}`);
      const total = Number(response.headers.get('content-length'));
      if (!response.body) {
        const buffer = await response.arrayBuffer();
        onProgress?.(100);
        return new Uint8Array(buffer);
      }

      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          chunks.push(value);
          received += value.byteLength;
          onProgress?.(total > 0 ? Math.min(100, Math.round((received / total) * 100)) : null);
        }
      } finally {
        reader.releaseLock();
      }

      const model = new Uint8Array(received);
      let offset = 0;
      for (const chunk of chunks) {
        model.set(chunk, offset);
        offset += chunk.byteLength;
      }
      onProgress?.(100);
      return model;
    };

    let lastError: unknown;
    for (const cache of ['force-cache', 'no-store'] as const) {
      try {
        return await readResponse(await fetch(url, { cache }));
      } catch (error) {
        lastError = error;
        if (cache === 'force-cache') onProgress?.(0);
      }
    }
    throw lastError;
  }

  async loadModelFromUrl(
    url: string,
    version: string,
    classes?: string[],
    expectedInputSize?: number,
    onProgress?: (progress: number | null) => void
  ): Promise<boolean> {
    if (!url) {
      this.session = null;
      this.modelVersion = 'v0.0.0-demo';
      this.modelUrl = null;
      this.modelLockedInputSize = null;
      return false;
    }
    // Avoid re-downloading identical URL if already loaded
    if (this.session && this.modelUrl === url && this.modelVersion === version) {
      onProgress?.(100);
      return true;
    }
    try {
      onProgress?.(0);
      const modelBytes = await this.downloadModel(url, onProgress);
      this.session = await this.createSessionWithFallback(modelBytes);
      this.modelUrl = url;
      this.modelVersion = version;
      if (classes && classes.length > 0) {
        this.config.classes = classes;
      }
      this.detectInputSizeFromSession(this.session, expectedInputSize);
      this.tracker.reset();
      return true;
    } catch (err) {
      console.warn('[IntelliCross] Failed to load ONNX model from URL:', err);
      this.session = null;
      this.modelUrl = null;
      this.modelLockedInputSize = null;
      this.executionProvider = 'none';
      onProgress?.(null);
      return false;
    }
  }

  async loadStarterIndianModel(): Promise<boolean> {
    return this.loadModelFromUrl(
      STARTER_INDIAN_MODEL_URL,
      STARTER_INDIAN_MODEL_VERSION,
      [...INDIAN_EV_CLASSES],
      416
    );
  }

  async loadModelFromBuffer(
    buffer: ArrayBuffer,
    name: string,
    classes?: string[],
    expectedInputSize?: number
  ): Promise<boolean> {
    try {
      this.session = await this.createSessionWithFallback(new Uint8Array(buffer));
      this.modelVersion = name;
      this.modelUrl = 'local-upload';
      if (classes && classes.length > 0) {
        this.config.classes = classes;
      }
      this.detectInputSizeFromSession(this.session, expectedInputSize);
      this.tracker.reset();
      return true;
    } catch (err) {
      console.warn('[IntelliCross] Failed to load local ONNX buffer:', err);
      this.session = null;
      this.modelUrl = null;
      this.modelLockedInputSize = null;
      this.executionProvider = 'none';
      return false;
    }
  }

  /**
   * Run YOLO ONNX inference on a crop using aspect-ratio-preserving letterbox padding (114 gray).
   */
  private async runOnnxTile(
    sourceCanvas: HTMLCanvasElement,
    cropX: number,
    cropY: number,
    cropW: number,
    cropH: number,
    confThreshold: number
  ): Promise<Array<{ className: string; confidence: number; bbox: BBox }>> {
    if (!this.session || cropW <= 0 || cropH <= 0) return [];
    const size = this.modelLockedInputSize ?? this.config.inputSize;
    const offscreen = document.createElement('canvas');
    offscreen.width = size;
    offscreen.height = size;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return [];

    // YOLO standard letterbox: preserve Indian vehicle aspect ratio on gray (114, 114, 114) canvas
    const scale = Math.min(size / cropW, size / cropH);
    const nw = Math.max(1, Math.round(cropW * scale));
    const nh = Math.max(1, Math.round(cropH * scale));
    const padX = Math.floor((size - nw) / 2);
    const padY = Math.floor((size - nh) / 2);

    ctx.fillStyle = 'rgb(114, 114, 114)';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(sourceCanvas, cropX, cropY, cropW, cropH, padX, padY, nw, nh);

    const imgData = ctx.getImageData(0, 0, size, size).data;
    const floatData = new Float32Array(3 * size * size);
    const planeSize = size * size;
    for (let i = 0; i < planeSize; i++) {
      floatData[i] = imgData[i * 4] / 255;
      floatData[planeSize + i] = imgData[i * 4 + 1] / 255;
      floatData[2 * planeSize + i] = imgData[i * 4 + 2] / 255;
    }

    const inputName = this.session.inputNames[0];
    const tensor = new ort.Tensor('float32', floatData, [1, 3, size, size]);
    const outputs = await this.session.run({ [inputName]: tensor });
    const firstOutput = outputs[this.session.outputNames[0]];
    const data = firstOutput.data as Float32Array;
    const dims = firstOutput.dims; // YOLOv8 standard: [1, 4 + nc, numAnchors]

    const raw: Array<{ className: string; confidence: number; bbox: BBox }> = [];
    if (dims.length === 3) {
      const channels = dims[1];
      const anchors = dims[2];
      const numClasses = Math.max(1, channels - 4);

      for (let a = 0; a < anchors; a++) {
        let bestCls = 0;
        let bestScore = 0;
        for (let c = 0; c < numClasses; c++) {
          const score = data[(4 + c) * anchors + a];
          if (score > bestScore) {
            bestScore = score;
            bestCls = c;
          }
        }
        if (bestScore < confThreshold) continue;
        const cx = (data[0 * anchors + a] - padX) / scale;
        const cy = (data[1 * anchors + a] - padY) / scale;
        const w = data[2 * anchors + a] / scale;
        const h = data[3 * anchors + a] / scale;

        const x1 = Math.max(cropX, cropX + cx - w / 2);
        const y1 = Math.max(cropY, cropY + cy - h / 2);
        const x2 = Math.min(cropX + cropW, cropX + cx + w / 2);
        const y2 = Math.min(cropY + cropH, cropY + cy + h / 2);

        if (x2 - x1 < 4 || y2 - y1 < 4) continue;
        raw.push({
          className: this.config.classes[bestCls] ?? `class_${bestCls}`,
          confidence: bestScore,
          bbox: [x1, y1, x2, y2],
        });
      }
    }
    return raw;
  }

  /**
   * Honest Demo Optical Scanner (ONLY runs when no real ONNX weights are loaded,
   * and ALWAYS flags `isDemoMode: true` so the UI displays "Demo mode, not real detection").
   */
  private runDemoOpticalScan(
    imageData: ImageData
  ): Array<{ className: string; confidence: number; bbox: BBox }> {
    const { width, height, data } = imageData;
    const gridCols = 8;
    const gridRows = 6;
    const cellW = Math.floor(width / gridCols);
    const cellH = Math.floor(height / gridRows);
    const candidates: Array<{ className: string; confidence: number; bbox: BBox }> = [];

    for (let gy = 1; gy < gridRows; gy++) {
      for (let gx = 0; gx < gridCols; gx++) {
        let redCount = 0;
        let blueCount = 0;
        let whiteCount = 0;
        let sampled = 0;
        const startX = gx * cellW;
        const startY = gy * cellH;
        for (let y = startY; y < startY + cellH; y += 4) {
          for (let x = startX; x < startX + cellW; x += 4) {
            const idx = (y * width + x) * 4;
            const [h, s, v] = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
            sampled++;
            if ((h <= 16 || h >= 342) && s > 0.5 && v > 0.4) redCount++;
            else if (h >= 200 && h <= 250 && s > 0.5 && v > 0.4) blueCount++;
            else if (s < 0.18 && v > 0.78) whiteCount++;
          }
        }
        if (sampled === 0) continue;
        const rRatio = redCount / sampled;
        const bRatio = blueCount / sampled;
        const wRatio = whiteCount / sampled;
        if ((rRatio > 0.03 && bRatio > 0.02) || (rRatio > 0.04 && wRatio > 0.25)) {
          const bbox: BBox = [
            Math.max(0, startX - cellW * 0.25),
            Math.max(0, startY - cellH * 0.15),
            Math.min(width, startX + cellW * 1.25),
            Math.min(height, startY + cellH * 1.15),
          ];
          const isFire = rRatio > 0.14 && wRatio < 0.15;
          const isPolice = bRatio > rRatio * 1.5;
          const className = isFire ? 'fire_truck' : isPolice ? 'police' : 'ambulance';
          const rawScore = Math.min(0.68, 0.36 + rRatio * 2.2 + bRatio * 2.5 + wRatio * 0.25);
          candidates.push({ className, confidence: rawScore, bbox });
        }
      }
    }

    return nmsBoxes(candidates, 0.35).slice(0, 4);
  }

  async detectCanvas(
    canvas: HTMLCanvasElement,
    options?: {
      sourceType?: 'image' | 'video' | 'camera' | 'stream';
      location?: string;
      isVideoStream?: boolean;
    }
  ): Promise<FrameInferenceOutput> {
    const start = performance.now();
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width === 0 || canvas.height === 0) {
      return {
        detections: [],
        inferenceMs: 0,
        isDemoMode: !this.isRealModelLoaded(),
        modelVersion: this.modelVersion,
        sharpnessScore: 0,
        deblurApplied: false,
        tilesEvaluated: 0,
        warning: 'Empty image frame.',
      };
    }

    const originalImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const sharpnessScore = measureLaplacianSharpness(originalImageData);
    let workingCanvas = canvas;
    let analysisImageData = originalImageData;
    let deblurApplied = false;

    // Auto-Deblur blurry / motion-blurred road frames before running ONNX inference
    if (this.config.autoDeblur && sharpnessScore < this.config.blurThreshold) {
      const sharpData = applyUnsharpMask(originalImageData, 0.85);
      const sharpCanvas = document.createElement('canvas');
      sharpCanvas.width = canvas.width;
      sharpCanvas.height = canvas.height;
      const sCtx = sharpCanvas.getContext('2d');
      if (sCtx) {
        sCtx.putImageData(sharpData, 0, 0);
        workingCanvas = sharpCanvas;
        analysisImageData = sharpData;
        deblurApplied = true;
      }
    }

    const isDemoMode = !this.isRealModelLoaded();
    let rawBoxes: Array<{ className: string; confidence: number; bbox: BBox }> = [];
    let tilesEvaluated = 1;

    if (!isDemoMode) {
      // Pass 1: Full-frame letterbox inference
      rawBoxes = await this.runOnnxTile(
        workingCanvas,
        0,
        0,
        workingCanvas.width,
        workingCanvas.height,
        this.config.lowThreshold
      );

      // Pass 2: Distance Boost — center-horizon zoom + 2x2 overlapping quadrants
      // On live video streams, run horizon zoom immediately when no high-conf vehicle was seen
      // On still images (or when Distance Boost is checked), scan horizon + quadrants for distant EVs
      const hasHighConfFull = rawBoxes.some((b) => b.confidence >= this.config.highThreshold);
      if (this.config.slicedInference && workingCanvas.width >= 320 && workingCanvas.height >= 240) {
        const w = workingCanvas.width;
        const h = workingCanvas.height;
        const tileConf = Math.min(0.9, this.config.lowThreshold + 0.08);

        // Center-horizon zoom tile (where distant vehicles approach down an Indian road)
        const hzX = Math.floor(w * 0.18);
        const hzY = Math.floor(h * 0.18);
        const hzW = Math.floor(w * 0.64);
        const hzH = Math.floor(h * 0.64);
        const horizonBoxes = await this.runOnnxTile(workingCanvas, hzX, hzY, hzW, hzH, tileConf);
        rawBoxes.push(...horizonBoxes);
        tilesEvaluated++;

        // For photos or when full+horizon still haven't found a high-confidence vehicle, scan 2x2 overlap
        if (!options?.isVideoStream || !hasHighConfFull) {
          const halfW = Math.floor(w * 0.62);
          const halfH = Math.floor(h * 0.62);
          const offsets: Array<[number, number]> = [
            [0, 0],
            [w - halfW, 0],
            [0, h - halfH],
            [w - halfW, h - halfH],
          ];
          for (const [ox, oy] of offsets) {
            const tileBoxes = await this.runOnnxTile(workingCanvas, ox, oy, halfW, halfH, tileConf);
            rawBoxes.push(...tileBoxes);
            tilesEvaluated++;
          }
        }
      }
      rawBoxes = nmsBoxes(rawBoxes, 0.45);
      if (this.config.indianCueGate) {
        rawBoxes = rawBoxes.filter((b) => {
          const cues = evaluateVisualClues(
            analysisImageData,
            b.bbox,
            this.config.minPixelsForHighConf
          );
          return passesIndianCueGate(b.confidence, cues);
        });
      }
    } else {
      rawBoxes = this.runDemoOpticalScan(analysisImageData);
    }

    const tracked = this.tracker.update(
      rawBoxes.map((b) => ({
        className: b.className,
        confidence: b.confidence,
        bbox: b.bbox,
        isEmergency: EMERGENCY_CLASS_SET.has(b.className.toLowerCase()),
      }))
    );

    const nowIso = new Date().toISOString();
    const detections: DetectionRecord[] = tracked.map((t, idx) => {
      const clues = evaluateVisualClues(analysisImageData, t.bbox, this.config.minPixelsForHighConf);
      const tier = classifyConfidenceTier(t.confidence, clues.tooFewPixels, this.config);

      let decisionAction: DetectionRecord['decisionAction'] = 'log_for_review';
      let plainReason = '';
      const niceName = t.className.replace(/_/g, ' ');
      const boostNote = `${deblurApplied ? ' • auto-deblurred' : ''}${
        tilesEvaluated > 1 ? ` • distance-boost (${tilesEvaluated} tiles)` : ''
      }`;

      if (clues.tooFewPixels) {
        decisionAction = 'log_for_review';
        plainReason = `Object is very far away (smaller than ${this.config.minPixelsForHighConf}px). Marked low confidence instead of guessing.`;
      } else if (isDemoMode) {
        decisionAction = tier === 'low' ? 'log_for_review' : 'operator_confirm';
        plainReason = `Demo mode optical cue (${niceName}, ${Math.round(t.confidence * 100)}%). Load a trained ONNX model for real Indian EV detection.`;
      } else if (tier === 'high' && (!options?.isVideoStream || t.isMultiFrameConfirmed)) {
        decisionAction = 'auto_alert_and_route';
        plainReason = `High-confidence Indian ${niceName} (${Math.round(t.confidence * 100)}%)${
          options?.isVideoStream ? ` confirmed in ${t.confirmedFrames}/${t.windowLength} frames` : ''
        }${clues.flashingLightsScore > 0.3 ? ' with roof-beacon clue' : ''}${
          clues.textClueScore > 0.3 ? ' and emergency livery contrast' : ''
        }${boostNote}.`;
      } else if (tier === 'medium' || (tier === 'high' && options?.isVideoStream && !t.isMultiFrameConfirmed)) {
        decisionAction = 'operator_confirm';
        plainReason = `Medium confidence Indian ${niceName} (${Math.round(t.confidence * 100)}%)${boostNote}. Asking operator to confirm before routing.`;
      } else {
        decisionAction = 'log_for_review';
        plainReason = `Low confidence (${Math.round(t.confidence * 100)}%)${boostNote}. Logged and queued for Data Studio review.`;
      }

      const [x1, y1, x2, y2] = t.bbox;
      return {
        id: `det-${Date.now()}-${idx}-${t.trackId}`,
        sourceType: options?.sourceType ?? 'image',
        class_name: t.className,
        confidence: Math.round(t.confidence * 1000) / 1000,
        confidenceTier: tier,
        bbox: [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2)],
        x: Math.round((x1 + x2) / 2),
        y: Math.round((y1 + y2) / 2),
        trackId: t.trackId,
        confirmedFrames: t.confirmedFrames,
        is_emergency: t.isEmergency,
        flashingLightsScore: clues.flashingLightsScore,
        textClueScore: clues.textClueScore,
        plainReason,
        decisionAction,
        modelVersion: this.modelVersion,
        isDemoMode,
        location: options?.location,
        timestamp: nowIso,
      };
    });

    const inferenceMs = Math.round(performance.now() - start);
    return {
      detections,
      inferenceMs,
      isDemoMode,
      modelVersion: this.modelVersion,
      sharpnessScore,
      deblurApplied,
      tilesEvaluated,
    };
  }
}

export const sharedVisionEngine = new BrowserVisionEngine();
