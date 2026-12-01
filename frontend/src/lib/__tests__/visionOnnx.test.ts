import { describe, expect, it } from 'vitest';
import {
  applyUnsharpMask,
  classifyConfidenceTier,
  DEFAULT_VISION_CONFIG,
  evaluateVisualClues,
  measureLaplacianSharpness,
  passesIndianCueGate,
  STARTER_INDIAN_MODEL_URL,
  STRICT_INDIAN_MODEL_URL,
} from '../visionOnnx';

function makeImageData(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number]
): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const [r, g, b, a] = fill(x, y);
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = a;
    }
  }
  if (typeof ImageData !== 'undefined') {
    return new ImageData(data, width, height);
  }
  return { data, width, height, colorSpace: 'srgb' } as ImageData;
}

describe('Indian EV Vision Engine (blur, distance & hard-negative guard)', () => {
  it('defaults to Indian 4-class EV v2 production model with Auto-Deblur, Distance Boost & Cue Gate enabled', () => {
    expect(DEFAULT_VISION_CONFIG.classes).toEqual([
      'ambulance',
      'fire_truck',
      'police',
      'disaster_rescue',
    ]);
    expect(DEFAULT_VISION_CONFIG.autoDeblur).toBe(true);
    expect(DEFAULT_VISION_CONFIG.slicedInference).toBe(true);
    expect(DEFAULT_VISION_CONFIG.indianCueGate).toBe(true);
    expect(DEFAULT_VISION_CONFIG.inputSize).toBe(416);
    expect(STARTER_INDIAN_MODEL_URL).toMatch(/models\/intellicross_india_v2\.onnx$/);
    expect(STRICT_INDIAN_MODEL_URL).toMatch(/models\/intellicross_india_v3\.onnx$/);
  });

  it('measures higher Laplacian sharpness for crisp checkerboard than smooth blurry image', () => {
    const sharp = makeImageData(64, 64, (x, y) =>
      (x + y) % 2 === 0 ? [255, 255, 255, 255] : [0, 0, 0, 255]
    );
    const blurry = makeImageData(64, 64, (x) => {
      const v = Math.round(120 + (x / 64) * 20);
      return [v, v, v, 255];
    });

    const sharpScore = measureLaplacianSharpness(sharp);
    const blurryScore = measureLaplacianSharpness(blurry);
    expect(sharpScore).toBeGreaterThan(500);
    expect(blurryScore).toBeLessThan(15);
  });

  it('unsharp-mask deblur increases edge sharpness on a soft-edge road vehicle frame', () => {
    const softEdge = makeImageData(48, 48, (x) => {
      const t = Math.min(1, Math.max(0, (x - 16) / 16));
      const v = Math.round(40 + t * 180);
      return [v, v, v, 255];
    });
    const before = measureLaplacianSharpness(softEdge);
    const sharpened = applyUnsharpMask(softEdge, 1.0);
    const after = measureLaplacianSharpness(sharpened);
    expect(after).toBeGreaterThan(before);
  });

  it('detects Indian roof beacons and 108 livery contrast while rejecting plain civilian vehicles in the Cue Gate', () => {
    const indianAmb = makeImageData(80, 80, (x, y) => {
      if (y < 24 && x >= 15 && x < 30) return [245, 20, 20, 255];
      if (y < 24 && x >= 30 && x < 45) return [20, 90, 250, 255];
      if (y < 24 && x >= 45 && x < 60) return [250, 170, 15, 255];
      if (y >= 40 && y < 48) return [225, 25, 25, 255];
      if (y >= 48 && y < 56) return [245, 210, 20, 255];
      return [245, 245, 245, 255];
    });

    const clues = evaluateVisualClues(indianAmb, [5, 5, 75, 75], 18);
    expect(clues.tooFewPixels).toBe(false);
    expect(clues.flashingLightsScore).toBeGreaterThan(0.5);
    expect(clues.textClueScore).toBeGreaterThan(0.3);
    expect(passesIndianCueGate(0.55, clues)).toBe(true);

    // Plain white civilian Toyota Innova (zero beacons, zero red/orange emergency livery)
    const plainWhiteCar = makeImageData(80, 80, () => [242, 242, 242, 255]);
    const carClues = evaluateVisualClues(plainWhiteCar, [5, 5, 75, 75], 18);
    expect(carClues.flashingLightsScore).toBe(0);
    expect(carClues.textClueScore).toBe(0);
    expect(passesIndianCueGate(0.65, carClues)).toBe(false);

    // Tiny noise box still guarded
    const tiny = evaluateVisualClues(indianAmb, [10, 10, 20, 20], 18);
    expect(tiny.tooFewPixels).toBe(true);
    expect(classifyConfidenceTier(0.95, tiny.tooFewPixels)).toBe('low');
  });
});
