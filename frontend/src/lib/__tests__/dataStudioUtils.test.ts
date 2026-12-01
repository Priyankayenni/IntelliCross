import { describe, it, expect } from 'vitest';
import {
  assignLeakFreeSplit,
  computeDatasetGaps,
  isNearDuplicateHash,
} from '../dataStudioUtils';
import type { ClassRegistryRecord, TrainingImageRecord } from '../../types/domain';

function makeImg(overrides: Partial<TrainingImageRecord> = {}): TrainingImageRecord {
  return {
    id: `img-${Math.random().toString(36).slice(2, 7)}`,
    datasetId: 'ds-v0-1',
    filename: 'frame_001.jpg',
    mediaUrl: 'https://example.com/a.jpg',
    storageProvider: 'external',
    sourceGroupId: 'video-01',
    split: 'train',
    isFrozenTest: false,
    width: 1280,
    height: 720,
    source: 'dashcam_upload',
    place: 'Connaught Place',
    capturedAt: new Date().toISOString(),
    weather: 'clear',
    cameraType: 'dashcam',
    licenceOrConsent: 'CC-BY-4.0',
    facesBlurred: true,
    platesBlurred: true,
    pHash: '0000000000000000',
    reviewStatus: 'reviewed',
    hardNegative: false,
    tags: [],
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

const SAMPLE_CLASSES: ClassRegistryRecord[] = [
  {
    id: 'ambulance',
    key: 'ambulance',
    classIndex: 0,
    displayName: { en: 'Ambulance', te: 'అంబులెన్స్', hi: 'एम्बुलेंस' },
    defaultPriority: 5,
    colorHex: '#ef4444',
    active: true,
    isEmergency: true,
    createdAt: '',
  },
  {
    id: 'fire_truck',
    key: 'fire_truck',
    classIndex: 1,
    displayName: { en: 'Fire Truck', te: 'అగ్నిమాపక', hi: 'दमकल' },
    defaultPriority: 4,
    colorHex: '#f97316',
    active: true,
    isEmergency: true,
    createdAt: '',
  },
  {
    id: 'police',
    key: 'police',
    classIndex: 2,
    displayName: { en: 'Police', te: 'పోలీస్', hi: 'पुलिस' },
    defaultPriority: 3,
    colorHex: '#3b82f6',
    active: true,
    isEmergency: true,
    createdAt: '',
  },
];

describe('Data Studio Leak-Free Splitting & Gap Analysis', () => {
  it('assigns all frames from the same sourceGroupId to the exact same split (zero leakage)', () => {
    const first = assignLeakFreeSplit('cam-delhi-01', ['frozen-group-99']);
    const second = assignLeakFreeSplit('cam-delhi-01', ['frozen-group-99']);
    expect(first.split).toBe(second.split);

    const frozen = assignLeakFreeSplit('frozen-group-99', ['frozen-group-99']);
    expect(frozen.split).toBe('test');
    expect(frozen.isFrozenTest).toBe(true);
  });

  it('detects near-duplicate 64-bit hashes via Hamming distance', () => {
    expect(isNearDuplicateHash('ffffffffffffffff', ['fffffffffffffffe'])).toBe(true);
    expect(isNearDuplicateHash('0000000000000000', ['ffffffffffffffff'])).toBe(false);
  });

  it('recommends missing conditions and hard negatives in What to add next', () => {
    const images = [makeImg({ tags: ['far'] })];
    const gaps = computeDatasetGaps(images, [], SAMPLE_CLASSES);
    expect(gaps.recommendations.length).toBeGreaterThan(0);
    expect(gaps.conditionCounts.night).toBe(0);
    expect(gaps.conditionCounts.rain).toBe(0);
  });
});
