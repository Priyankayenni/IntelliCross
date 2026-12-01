import { describe, it, expect } from 'vitest';
import { evaluatePromotionGate } from '../modelPromotion';
import type { ModelEvaluationRecord } from '../../types/domain';

function makeEval(overrides: Partial<ModelEvaluationRecord> = {}): ModelEvaluationRecord {
  return {
    id: 'eval-1',
    modelId: 'model-1',
    datasetVersion: 'v0.1.0',
    isFrozenTest: true,
    isMeasured: true,
    overall: {
      precision: 0.9,
      recall: 0.88,
      mAP50: 0.89,
      mAP50_95: 0.64,
      falseAlarmsPerHour: 1.0,
    },
    perClass: {
      ambulance: { precision: 0.92, recall: 0.9, mAP50: 0.91 },
      fire_truck: { precision: 0.88, recall: 0.85, mAP50: 0.86 },
      police: { precision: 0.89, recall: 0.86, mAP50: 0.87 },
    },
    perCondition: {
      close: 0.97,
      medium: 0.93,
      far: 0.81,
      light_blur: 0.9,
      heavy_blur: 0.76,
      night: 0.85,
      rain_fog: 0.85,
      hidden: 0.86,
    },
    confusionMatrix: {
      labels: ['ambulance', 'fire_truck', 'police'],
      matrix: [
        [90, 0, 0],
        [0, 51, 0],
        [0, 0, 69],
      ],
    },
    evaluatedAt: new Date().toISOString(),
    ...overrides,
  };
}

describe('Model Promotion Safety Gate', () => {
  it('approves promotion when candidate improves recall and keeps false alarms low', () => {
    const current = makeEval();
    const candidate = makeEval({
      modelId: 'model-2',
      overall: { precision: 0.93, recall: 0.92, mAP50: 0.93, mAP50_95: 0.69, falseAlarmsPerHour: 0.8 },
      perClass: {
        ambulance: { precision: 0.94, recall: 0.94, mAP50: 0.94 },
        fire_truck: { precision: 0.9, recall: 0.88, mAP50: 0.89 },
        police: { precision: 0.91, recall: 0.9, mAP50: 0.9 },
      },
    });
    const verdict = evaluatePromotionGate(candidate, current);
    expect(verdict.allowed).toBe(true);
    expect(verdict.verdict).toBe('better');
  });

  it('blocks promotion if ANY single emergency class recall drops', () => {
    const current = makeEval();
    const candidate = makeEval({
      modelId: 'model-2',
      overall: { precision: 0.92, recall: 0.91, mAP50: 0.92, mAP50_95: 0.67, falseAlarmsPerHour: 1.0 },
      perClass: {
        ambulance: { precision: 0.95, recall: 0.96, mAP50: 0.95 },
        fire_truck: { precision: 0.85, recall: 0.72, mAP50: 0.78 },
        police: { precision: 0.91, recall: 0.9, mAP50: 0.9 },
      },
    });
    const verdict = evaluatePromotionGate(candidate, current);
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons.some((r) => r.toLowerCase().includes('fire_truck'))).toBe(true);
  });

  it('blocks promotion if false alarms per hour rise sharply', () => {
    const current = makeEval();
    const candidate = makeEval({
      modelId: 'model-2',
      overall: { precision: 0.88, recall: 0.9, mAP50: 0.9, mAP50_95: 0.65, falseAlarmsPerHour: 4.5 },
    });
    const verdict = evaluatePromotionGate(candidate, current);
    expect(verdict.allowed).toBe(false);
    expect(verdict.reasons.some((r) => r.toLowerCase().includes('false alarm'))).toBe(true);
  });
});
