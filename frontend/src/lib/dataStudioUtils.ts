/**
 * IntelliCross Data Studio Utilities
 * ==================================
 * - Perceptual difference hash (dHash / pHash) & Hamming distance for near-duplicate removal
 * - Video frame extraction in browser
 * - Privacy helper: optional canvas blur for upper-cabin faces & lower-bumper number plates
 * - Leak-free dataset splitting strictly by sourceGroupId (video/location), NEVER by frame
 * - Frozen test set protection
 * - YOLO data.yaml + ZIP export & import helpers
 */

import JSZip from 'jszip';
import type {
  BoundingBoxLabel,
  ClassRegistryRecord,
  ConditionTag,
  DatasetSplit,
  TrainingImageRecord,
} from '../types/domain';

/**
 * Compute 64-bit difference hash (dHash) of a canvas for near-duplicate detection.
 */
export function computePerceptualHash(canvas: HTMLCanvasElement): string {
  const w = 9;
  const h = 8;
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext('2d');
  if (!ctx) return '0'.repeat(16);
  ctx.drawImage(canvas, 0, 0, w, h);
  const data = ctx.getImageData(0, 0, w, h).data;

  const gray = (x: number, y: number) => {
    const i = (y * w + x) * 4;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };

  let bits = '';
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < 8; x++) {
      bits += gray(x, y) > gray(x + 1, y) ? '1' : '0';
    }
  }
  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export function hammingDistanceHex(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return 64;
  let dist = 0;
  for (let i = 0; i < a.length; i++) {
    let xor = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (xor > 0) {
      dist += xor & 1;
      xor >>= 1;
    }
  }
  return dist;
}

export function isNearDuplicateHash(
  candidateHash: string,
  existingHashes: string[],
  maxHammingDistance = 6
): boolean {
  return existingHashes.some((h) => hammingDistanceHex(candidateHash, h) <= maxHammingDistance);
}

/**
 * Apply privacy pixelation/blur on likely face (cabin) and number-plate (lower third) zones
 * or user-drawn boxes before saving stored images.
 */
export function applyPrivacyBlurToCanvas(
  sourceCanvas: HTMLCanvasElement,
  options: { blurFaces: boolean; blurPlates: boolean; boxesNorm?: [number, number, number, number][] }
): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = sourceCanvas.width;
  out.height = sourceCanvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) return sourceCanvas;
  ctx.drawImage(sourceCanvas, 0, 0);

  const blurRect = (rx: number, ry: number, rw: number, rh: number) => {
    const x = Math.max(0, Math.floor(rx));
    const y = Math.max(0, Math.floor(ry));
    const w = Math.max(4, Math.min(out.width - x, Math.floor(rw)));
    const h = Math.max(4, Math.min(out.height - y, Math.floor(rh)));
    const pixelSize = Math.max(6, Math.round(Math.min(w, h) / 6));
    const small = document.createElement('canvas');
    small.width = Math.max(1, Math.floor(w / pixelSize));
    small.height = Math.max(1, Math.floor(h / pixelSize));
    const sctx = small.getContext('2d');
    if (!sctx) return;
    sctx.drawImage(out, x, y, w, h, 0, 0, small.width, small.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, small.width, small.height, x, y, w, h);
    ctx.imageSmoothingEnabled = true;
  };

  const targets =
    options.boxesNorm && options.boxesNorm.length > 0
      ? options.boxesNorm
      : [[0.5, 0.58, 0.5, 0.45] as [number, number, number, number]];

  for (const [cx, cy, bw, bh] of targets) {
    const x1 = (cx - bw / 2) * out.width;
    const y1 = (cy - bh / 2) * out.height;
    const pxW = bw * out.width;
    const pxH = bh * out.height;
    if (options.blurFaces) {
      // Windshield / cabin area (upper-middle band)
      blurRect(x1 + pxW * 0.15, y1 + pxH * 0.12, pxW * 0.7, pxH * 0.28);
    }
    if (options.blurPlates) {
      // Front/rear bumper plate region (lower center band)
      blurRect(x1 + pxW * 0.25, y1 + pxH * 0.68, pxW * 0.5, pxH * 0.24);
    }
  }
  return out;
}

/**
 * Extract frames from a video File at ~1 FPS and drop near-duplicates using dHash.
 */
export async function extractVideoFramesDedup(
  videoFile: File,
  options?: { maxFrames?: number; intervalSec?: number; existingHashes?: string[] }
): Promise<Array<{ blob: Blob; width: number; height: number; pHash: string; frameIndex: number }>> {
  const maxFrames = options?.maxFrames ?? 12;
  const intervalSec = options?.intervalSec ?? 1.5;
  const seenHashes = [...(options?.existingHashes ?? [])];

  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.src = URL.createObjectURL(videoFile);

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error('Could not decode video file.'));
  });

  const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 10;
  const frames: Array<{ blob: Blob; width: number; height: number; pHash: string; frameIndex: number }> = [];
  const canvas = document.createElement('canvas');

  let frameIdx = 0;
  for (let t = 0.2; t < duration && frames.length < maxFrames; t += intervalSec) {
    video.currentTime = Math.min(t, Math.max(0, duration - 0.1));
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
    });
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 360;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const hash = computePerceptualHash(canvas);
    if (isNearDuplicateHash(hash, seenHashes, 6)) {
      continue;
    }
    seenHashes.push(hash);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.88)
    );
    if (blob) {
      frames.push({
        blob,
        width: canvas.width,
        height: canvas.height,
        pHash: hash,
        frameIndex: frameIdx++,
      });
    }
  }

  URL.revokeObjectURL(video.src);
  return frames;
}

/**
 * Deterministic source-group split (by video/location ID, NEVER by single frame).
 * Preserves frozen test groups strictly in `test` and never leaks them into train/val.
 */
export function assignLeakFreeSplit(
  sourceGroupId: string,
  frozenTestGroupIds: string[] = []
): { split: DatasetSplit; isFrozenTest: boolean } {
  const key = sourceGroupId.trim().toLowerCase() || 'default-group';
  if (frozenTestGroupIds.map((g) => g.toLowerCase()).includes(key)) {
    return { split: 'test', isFrozenTest: true };
  }
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  const bucket = hash % 100;
  if (bucket < 70) return { split: 'train', isFrozenTest: false };
  if (bucket < 85) return { split: 'val', isFrozenTest: false };
  return { split: 'test', isFrozenTest: true };
}

/**
 * Analyze dataset gaps and return a plain-language "What to add next" recommendation.
 */
export function computeDatasetGaps(
  images: TrainingImageRecord[],
  labels: BoundingBoxLabel[],
  classes: ClassRegistryRecord[]
): {
  classCounts: Record<string, number>;
  conditionCounts: Record<ConditionTag, number>;
  hardNegativeCount: number;
  frozenTestCount: number;
  recommendations: string[];
} {
  const classCounts: Record<string, number> = {};
  for (const c of classes.filter((c) => c.active)) {
    classCounts[c.key] = 0;
  }
  for (const l of labels) {
    if (!l.hardNegative) {
      classCounts[l.className] = (classCounts[l.className] ?? 0) + 1;
    }
  }

  const conditionCounts: Record<ConditionTag, number> = {
    far: 0,
    blurry: 0,
    night: 0,
    rain: 0,
    hidden: 0,
  };
  for (const img of images) {
    for (const tag of img.tags ?? []) {
      if (tag in conditionCounts) conditionCounts[tag] += 1;
    }
  }

  const hardNegativeCount = images.filter((i) => i.hardNegative).length;
  const frozenTestCount = images.filter((i) => i.isFrozenTest).length;

  const recommendations: string[] = [];
  const lowestClass = Object.entries(classCounts).sort((a, b) => a[1] - b[1])[0];
  if (lowestClass && lowestClass[1] < 50) {
    recommendations.push(
      `Add more "${lowestClass[0].replace('_', ' ')}" photos from different roads (currently ${lowestClass[1]}; aim for 50+ per class before first real training).`
    );
  }
  const lowestCond = Object.entries(conditionCounts).sort((a, b) => a[1] - b[1])[0];
  if (lowestCond && lowestCond[1] < 20) {
    recommendations.push(
      `Collect more "${lowestCond[0]}" condition clips (currently ${lowestCond[1]}) so recall holds up in tough weather/distance.`
    );
  }
  if (hardNegativeCount < Math.max(10, Math.round(images.length * 0.15))) {
    recommendations.push(
      `Add hard negatives (white vans, school buses, red trucks, water tankers) with zero emergency boxes to reduce false alarms (currently ${hardNegativeCount}).`
    );
  }
  if (frozenTestCount < 10) {
    recommendations.push(
      `Freeze at least 10+ images from separate locations/videos as your Frozen Test Set (currently ${frozenTestCount}). Never train on this set.`
    );
  }
  if (recommendations.length === 0) {
    recommendations.push('Dataset balance looks healthy for an iteration! Export YOLO ZIP and run /ml/train.py.');
  }

  return { classCounts, conditionCounts, hardNegativeCount, frozenTestCount, recommendations };
}

/**
 * Generate YOLO data.yaml + downloadable ZIP archive with images, labels, and audit metadata.
 */
export async function exportYoloDatasetZip(
  datasetVersion: string,
  images: TrainingImageRecord[],
  labels: BoundingBoxLabel[],
  classes: ClassRegistryRecord[]
): Promise<Blob> {
  const zip = new JSZip();
  const activeClasses = [...classes]
    .filter((c) => c.active)
    .sort((a, b) => a.classIndex - b.classIndex);

  const classIdMap = new Map(activeClasses.map((c, idx) => [c.key, idx]));

  const yamlLines = [
    `# IntelliCross YOLO Dataset Export (${datasetVersion})`,
    `# NOTE: Ultralytics YOLO is licensed under AGPL-3.0. Verify all source image licences below.`,
    `path: .`,
    `train: images/train`,
    `val: images/val`,
    `test: images/test  # Frozen test set — DO NOT train on this split`,
    ``,
    `nc: ${activeClasses.length}`,
    `names:`,
    ...activeClasses.map((c, idx) => `  ${idx}: ${c.key}`),
    ``,
  ];
  zip.file('data.yaml', yamlLines.join('\n'));

  const labelsByImage = new Map<string, BoundingBoxLabel[]>();
  for (const l of labels) {
    const arr = labelsByImage.get(l.imageId) ?? [];
    arr.push(l);
    labelsByImage.set(l.imageId, arr);
  }

  for (const img of images) {
    const split = img.isFrozenTest ? 'test' : img.split;
    const baseName = img.filename.replace(/\.[^.]+$/, '') || img.id;
    const imgLabels = (labelsByImage.get(img.id) ?? []).filter((l) => !l.hardNegative);
    const yoloLines = imgLabels.map((l) => {
      const cid = classIdMap.get(l.className) ?? l.classId ?? 0;
      const [cx, cy, w, h] = l.bboxNorm;
      return `${cid} ${cx.toFixed(6)} ${cy.toFixed(6)} ${w.toFixed(6)} ${h.toFixed(6)}`;
    });
    zip.file(`labels/${split}/${baseName}.txt`, yoloLines.join('\n') + (yoloLines.length ? '\n' : ''));

    // Include actual image bytes if data URL or fetchable CORS URL
    if (img.mediaUrl.startsWith('data:')) {
      const base64 = img.mediaUrl.split(',')[1];
      if (base64) {
        zip.file(`images/${split}/${baseName}.jpg`, base64, { base64: true });
      }
    } else if (img.mediaUrl.startsWith('http')) {
      try {
        const resp = await fetch(img.mediaUrl);
        if (resp.ok) {
          const buf = await resp.arrayBuffer();
          zip.file(`images/${split}/${baseName}.jpg`, buf);
        }
      } catch {
        // Keep URL reference in manifest if remote image blocks CORS
      }
    }
  }

  zip.file(
    'metadata_audit.json',
    JSON.stringify(
      {
        datasetVersion,
        exportedAt: new Date().toISOString(),
        splitRule: 'source_group (leak-free by video/location)',
        ultralyticsLicenceNote: 'Ultralytics YOLO uses AGPL-3.0. Check every image licence/consent.',
        classes: activeClasses,
        images: images.map((i) => ({
          id: i.id,
          filename: i.filename,
          sourceGroupId: i.sourceGroupId,
          split: i.isFrozenTest ? 'test' : i.split,
          isFrozenTest: i.isFrozenTest,
          source: i.source,
          place: i.place,
          weather: i.weather,
          cameraType: i.cameraType,
          licenceOrConsent: i.licenceOrConsent,
          facesBlurred: i.facesBlurred,
          platesBlurred: i.platesBlurred,
          tags: i.tags,
          hardNegative: i.hardNegative,
          labelledBy: i.labelledBy,
          reviewedBy: i.reviewedBy,
          mediaUrl: i.mediaUrl.startsWith('data:') ? 'embedded-in-zip' : i.mediaUrl,
        })),
      },
      null,
      2
    )
  );

  return zip.generateAsync({ type: 'blob' });
}
