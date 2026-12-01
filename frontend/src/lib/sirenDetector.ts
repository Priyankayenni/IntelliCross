/**
 * IntelliCross On-Device Siren Detection Engine
 * =============================================
 * Processes microphone audio strictly on the user's device using Web Audio FFT.
 * Combines:
 *   1. Configurable siren frequency band check (default 500–1800 Hz, to be verified on real Indian sirens)
 *   2. Temporal pitch-modulation (wail/yelp/hi-lo sweep) check to distinguish sirens from constant horns
 *   3. Optional small sound model (YAMNet ONNX via onnxruntime-web when VITE_SOUND_MODEL_URL is supplied)
 *   4. Doppler pitch trend hint: rising -> approaching, falling -> moving away
 *
 * SAFETY RULE: Sound alone ONLY raises a warning ("Siren heard, vehicle not seen"),
 * never a full emergency signal preemption or routing override.
 */

import * as ort from 'onnxruntime-web/all';
import type { PitchTrend } from '../types/domain';

export interface SirenDetectorConfig {
  minFreqHz: number; // default 500
  maxFreqHz: number; // default 1800
  sensitivity: number; // 0.2 .. 0.95 (higher = more sensitive)
}

export const DEFAULT_SIREN_CONFIG: SirenDetectorConfig = {
  minFreqHz: 500,
  maxFreqHz: 1800,
  sensitivity: 0.6,
};

export interface SirenFrameAnalysis {
  sirenDetected: boolean;
  confidence: number; // 0..1
  bandMatchScore: number; // 0..1
  soundModelScore: number; // 0..1
  peakFreqHz: number;
  pitchTrend: PitchTrend;
  plainReason: string;
}

/**
 * Pure FFT-spectrum analyzer (easily unit-testable without hardware mic).
 */
export function analyzeSpectrumFrame(
  fftMagnitudes: Uint8Array | number[],
  sampleRate: number,
  fftSize: number,
  peakHistoryHz: number[],
  config: SirenDetectorConfig = DEFAULT_SIREN_CONFIG,
  optionalModelScore?: number
): SirenFrameAnalysis {
  const binHz = sampleRate / fftSize;
  const minBin = Math.max(1, Math.floor(config.minFreqHz / binHz));
  const maxBin = Math.min(fftMagnitudes.length - 1, Math.ceil(config.maxFreqHz / binHz));

  let totalEnergy = 0;
  let bandEnergy = 0;
  let peakBin = minBin;
  let peakVal = 0;

  for (let i = 1; i < fftMagnitudes.length; i++) {
    const val = fftMagnitudes[i];
    totalEnergy += val;
    if (i >= minBin && i <= maxBin) {
      bandEnergy += val;
      if (val > peakVal) {
        peakVal = val;
        peakBin = i;
      }
    }
  }

  const peakFreqHz = Math.round(peakBin * binHz);
  const bandDominance = totalEnergy > 0 ? bandEnergy / totalEnergy : 0;
  const peakStrength = peakVal / 255;

  // Track frequency modulation (sirens sweep up/down in pitch; horns stay flat)
  const history = [...peakHistoryHz.slice(-15), peakFreqHz];
  let freqSpan = 0;
  let pitchTrend: PitchTrend = 'flat';
  if (history.length >= 6) {
    const minF = Math.min(...history);
    const maxF = Math.max(...history);
    freqSpan = maxF - minF;
    const firstAvg = history.slice(0, Math.floor(history.length / 2)).reduce((a, b) => a + b, 0) / Math.floor(history.length / 2);
    const secondHalf = history.slice(Math.floor(history.length / 2));
    const secondAvg = secondHalf.reduce((a, b) => a + b, 0) / secondHalf.length;
    if (secondAvg - firstAvg > 35) pitchTrend = 'rising';
    else if (firstAvg - secondAvg > 35) pitchTrend = 'falling';
  }

  // Modulation bonus rewards realistic siren sweep (80–1100 Hz)
  const modulationScore = freqSpan >= 80 && freqSpan <= 1200 ? Math.min(1, freqSpan / 350) : 0.2;
  const bandMatchScore = Math.max(
    0,
    Math.min(1, peakStrength * 0.55 + bandDominance * 0.9 + modulationScore * 0.35 - 0.18)
  );

  // If external YAMNet ONNX model score is provided, fuse 50/50; else use spectral harmonic check
  const harmonicBin = Math.min(fftMagnitudes.length - 1, peakBin * 2);
  const harmonicSupport = harmonicBin > peakBin ? (fftMagnitudes[harmonicBin] / 255) * 0.45 : 0;
  const soundModelScore =
    optionalModelScore !== undefined
      ? optionalModelScore
      : Math.min(1, bandMatchScore * 0.7 + harmonicSupport);

  const combinedConfidence = Math.round(
    Math.max(0, Math.min(1, bandMatchScore * 0.55 + soundModelScore * 0.45)) * 100
  ) / 100;

  // Higher sensitivity lowers detection threshold
  const threshold = Math.max(0.25, Math.min(0.85, 1.05 - config.sensitivity * 0.75));
  const sirenDetected = combinedConfidence >= threshold && peakStrength >= 0.28;

  const trendHint =
    pitchTrend === 'rising'
      ? 'Pitch rising (may be approaching)'
      : pitchTrend === 'falling'
      ? 'Pitch falling (may be moving away)'
      : 'Steady pitch';

  const plainReason = sirenDetected
    ? `Possible siren in ${config.minFreqHz}–${config.maxFreqHz} Hz band (peak ${peakFreqHz} Hz, ${trendHint}). Warning only — camera confirmation required for full emergency routing.`
    : `No siren pattern detected (peak ${peakFreqHz} Hz, confidence ${Math.round(combinedConfidence * 100)}%).`;

  return {
    sirenDetected,
    confidence: combinedConfidence,
    bandMatchScore: Math.round(bandMatchScore * 100) / 100,
    soundModelScore: Math.round(soundModelScore * 100) / 100,
    peakFreqHz,
    pitchTrend,
    plainReason,
  };
}

/**
 * Optional YAMNet / small ONNX sound classifier wrapper.
 */
export class OptionalSoundModel {
  private session: ort.InferenceSession | null = null;
  public loaded = false;

  async load(url?: string): Promise<boolean> {
    if (!url) return false;
    try {
      this.session = await ort.InferenceSession.create(url, { executionProviders: ['wasm'] });
      this.loaded = true;
      return true;
    } catch {
      this.session = null;
      this.loaded = false;
      return false;
    }
  }

  async scoreWaveform(pcm16k: Float32Array): Promise<number | undefined> {
    if (!this.session) return undefined;
    try {
      const inputName = this.session.inputNames[0];
      const tensor = new ort.Tensor('float32', pcm16k, [pcm16k.length]);
      const out = await this.session.run({ [inputName]: tensor });
      const scores = out[this.session.outputNames[0]].data as Float32Array;
      // YAMNet AudioSet siren class indices (316: Siren, 317: Civil defense siren, 318: Police car, 319: Ambulance, 320: Fire engine)
      const sirenIndices = [316, 317, 318, 319, 320];
      let maxSiren = 0;
      for (const idx of sirenIndices) {
        if (idx < scores.length) maxSiren = Math.max(maxSiren, scores[idx]);
      }
      return maxSiren;
    } catch {
      return undefined;
    }
  }
}

export const sharedSoundModel = new OptionalSoundModel();
