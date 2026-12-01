import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  Save,
  TrendingUp,
  TrendingDown,
  Minus,
  ShieldAlert,
  Sliders,
  Info,
} from 'lucide-react';
import {
  analyzeSpectrumFrame,
  DEFAULT_SIREN_CONFIG,
  sharedSoundModel,
  type SirenFrameAnalysis,
} from '../lib/sirenDetector';
import { getMediaAccessError, getMediaUnavailableMessage } from '../lib/mediaAccess';
import { uploadMediaFile } from '../services/mediaStorage';
import { upsertDocument } from '../services/trafficService';
import type { AudioClipRecord } from '../types/domain';

interface SoundDetectorPageProps {
  onSirenUpdate?: (analysis: SirenFrameAnalysis) => void;
  t: (key: string) => string;
}

export default function SoundDetectorPage({ onSirenUpdate, t }: SoundDetectorPageProps) {
  const [listening, setListening] = useState(false);
  const [testingSample, setTestingSample] = useState(false);
  const [minFreqHz, setMinFreqHz] = useState(DEFAULT_SIREN_CONFIG.minFreqHz);
  const [maxFreqHz, setMaxFreqHz] = useState(DEFAULT_SIREN_CONFIG.maxFreqHz);
  const [sensitivity, setSensitivity] = useState(DEFAULT_SIREN_CONFIG.sensitivity);
  const [analysis, setAnalysis] = useState<SirenFrameAnalysis | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Record & Label with explicit consent
  const [consentRawAudio, setConsentRawAudio] = useState(false);
  const [recording, setRecording] = useState(false);
  const [clipLabel, setClipLabel] = useState<AudioClipRecord['label']>('siren_ambulance');
  const [clipPlace, setClipPlace] = useState('Connaught Place Road');
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const peakHistoryRef = useRef<number[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const configRef = useRef({ minFreqHz, maxFreqHz, sensitivity });

  useEffect(() => {
    configRef.current = { minFreqHz, maxFreqHz, sensitivity };
  }, [minFreqHz, maxFreqHz, sensitivity]);

  useEffect(() => {
    const soundUrl = import.meta.env?.VITE_SOUND_MODEL_URL;
    if (soundUrl) {
      sharedSoundModel.load(soundUrl);
    }
    return () => stopListening();
  }, []);

  const stopListening = () => {
    setListening(false);
    setTestingSample(false);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
  };

  const startAnalysisLoop = (ctx: AudioContext, analyser: AnalyserNode) => {
    const freqData = new Uint8Array(analyser.frequencyBinCount);

    const drawTick = () => {
      if (!analyserRef.current) return;
      analyser.getByteFrequencyData(freqData);

      const res = analyzeSpectrumFrame(
        freqData,
        ctx.sampleRate,
        analyser.fftSize,
        peakHistoryRef.current,
        configRef.current
      );
      peakHistoryRef.current = [...peakHistoryRef.current.slice(-15), res.peakFreqHz];
      setAnalysis(res);
      onSirenUpdate?.(res);

      // Draw scrolling spectrogram on canvas
      const canvas = canvasRef.current;
      if (canvas) {
        const c = canvas.getContext('2d');
        if (c) {
          const w = canvas.width;
          const h = canvas.height;
          // Shift left by 2 px
          c.drawImage(canvas, -2, 0);
          // Paint new frequency column on right edge
          const maxVisibleHz = 3500;
          const binHz = ctx.sampleRate / analyser.fftSize;
          const maxBin = Math.min(freqData.length - 1, Math.ceil(maxVisibleHz / binHz));
          for (let y = 0; y < h; y++) {
            const bin = Math.floor(((h - 1 - y) / h) * maxBin);
            const mag = freqData[bin] ?? 0;
            const hz = bin * binHz;
            const inBand = hz >= configRef.current.minFreqHz && hz <= configRef.current.maxFreqHz;
            if (mag < 25) {
              c.fillStyle = '#020617';
            } else if (inBand && mag > 130) {
              c.fillStyle = `rgb(239, ${Math.max(40, 220 - mag)}, 68)`;
            } else {
              c.fillStyle = `rgb(${Math.floor(mag * 0.25)}, ${Math.floor(mag * 0.78)}, ${Math.min(255, mag + 40)})`;
            }
            c.fillRect(w - 2, y, 2, 1);
          }
        }
      }

      rafRef.current = requestAnimationFrame(drawTick);
    };

    rafRef.current = requestAnimationFrame(drawTick);
  };

  const handleStartMicrophone = async () => {
    stopListening();
    setErrorMsg(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(getMediaUnavailableMessage('microphone', window.isSecureContext));
      return;
    }
    let stream: MediaStream | null = null;
    let context: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      context = new AudioContext();
      await context.resume();
      const source = context.createMediaStreamSource(stream);
      const analyser = context.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.65;
      source.connect(analyser);

      streamRef.current = stream;
      audioCtxRef.current = context;
      analyserRef.current = analyser;
      peakHistoryRef.current = [];
      setListening(true);
      startAnalysisLoop(context, analyser);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      context?.close().catch(() => {});
      setErrorMsg(getMediaAccessError(error, 'microphone'));
    }
  };

  /**
   * "Test with a sample siren" button — generates a 5-second sweeping 680–1450 Hz test siren
   * routed through the real FFT analyzer so beginners can see how the detector reacts.
   */
  const handleTestSampleSiren = async () => {
    stopListening();
    setErrorMsg(null);
    const ctx = new AudioContext();
    try {
      await ctx.resume();
    } catch {
      ctx.close().catch(() => {});
      setErrorMsg('Audio playback is blocked. Tap the test button again or check your browser audio settings.');
      return;
    }
    const osc = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const masterGain = ctx.createGain();
    const analyser = ctx.createAnalyser();

    analyser.fftSize = 2048;
    osc.type = 'sawtooth';
    osc.frequency.value = 980;
    lfo.frequency.value = 1.1; // Wail sweep rate
    lfoGain.gain.value = 340; // Sweeps ~640 to ~1320 Hz
    masterGain.gain.value = 0.14;

    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);
    osc.connect(masterGain);
    masterGain.connect(analyser);
    analyser.connect(ctx.destination);

    audioCtxRef.current = ctx;
    analyserRef.current = analyser;
    peakHistoryRef.current = [];
    setListening(true);
    setTestingSample(true);
    osc.start();
    lfo.start();
    startAnalysisLoop(ctx, analyser);

    setTimeout(() => {
      try {
        osc.stop();
        lfo.stop();
      } catch {
        // Already stopped
      }
      stopListening();
    }, 5000);
  };

  const handleRecordAndLabel = async () => {
    setSaveNotice(null);
    if (!listening || !streamRef.current) {
      // Save metadata-only clip from latest analysis if not recording live mic
      const clip: AudioClipRecord = {
        id: `aud-${Date.now()}`,
        clipUrl: null,
        storageProvider: 'none',
        consentGranted: consentRawAudio,
        durationSec: 4,
        sampleRate: audioCtxRef.current?.sampleRate ?? 44100,
        peakFreqHz: analysis?.peakFreqHz ?? 0,
        bandMatchScore: analysis?.bandMatchScore ?? 0,
        soundModelScore: analysis?.soundModelScore ?? 0,
        pitchTrend: analysis?.pitchTrend ?? 'flat',
        label: clipLabel,
        place: clipPlace,
        weather: 'clear',
        licenceOrConsent: consentRawAudio ? 'User consented raw audio' : 'Metadata only (no raw audio stored)',
        createdAt: new Date().toISOString(),
        labelledBy: 'Operator/Admin',
      };
      await upsertDocument('audioClips', clip);
      setSaveNotice('Saved sound analysis metadata to Data Studio (no raw audio stored without mic & consent).');
      return;
    }

    if (recording) return;
    setRecording(true);
    recordedChunksRef.current = [];

    if (consentRawAudio && typeof MediaRecorder !== 'undefined') {
      const rec = new MediaRecorder(streamRef.current);
      recorderRef.current = rec;
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'audio/webm' });
        const stored = await uploadMediaFile(blob, `siren-${Date.now()}.webm`, 'raw');
        const clip: AudioClipRecord = {
          id: `aud-${Date.now()}`,
          clipUrl: stored.url,
          storageProvider: stored.provider,
          consentGranted: true,
          durationSec: 4,
          sampleRate: audioCtxRef.current?.sampleRate ?? 44100,
          peakFreqHz: analysis?.peakFreqHz ?? 0,
          bandMatchScore: analysis?.bandMatchScore ?? 0,
          soundModelScore: analysis?.soundModelScore ?? 0,
          pitchTrend: analysis?.pitchTrend ?? 'flat',
          label: clipLabel,
          place: clipPlace,
          weather: 'clear',
          licenceOrConsent: 'Explicit user consent granted for raw audio clip',
          createdAt: new Date().toISOString(),
          labelledBy: 'Operator/Admin',
        };
        await upsertDocument('audioClips', clip);
        setRecording(false);
        setSaveNotice('Saved 4-second consented audio clip + label to Data Studio.');
      };
      rec.start();
      setTimeout(() => rec.stop(), 4000);
    } else {
      // No raw audio consent -> save spectral features only
      setTimeout(async () => {
        const clip: AudioClipRecord = {
          id: `aud-${Date.now()}`,
          clipUrl: null,
          storageProvider: 'none',
          consentGranted: false,
          durationSec: 4,
          sampleRate: audioCtxRef.current?.sampleRate ?? 44100,
          peakFreqHz: analysis?.peakFreqHz ?? 0,
          bandMatchScore: analysis?.bandMatchScore ?? 0,
          soundModelScore: analysis?.soundModelScore ?? 0,
          pitchTrend: analysis?.pitchTrend ?? 'flat',
          label: clipLabel,
          place: clipPlace,
          weather: 'clear',
          licenceOrConsent: 'Spectral features only — raw audio not stored',
          createdAt: new Date().toISOString(),
          labelledBy: 'Operator/Admin',
        };
        await upsertDocument('audioClips', clip);
        setRecording(false);
        setSaveNotice('Saved spectral features & label to Data Studio (raw audio was NOT stored because consent is off).');
      }, 1000);
    }
  };

  const sirenDetected = Boolean(listening && analysis?.sirenDetected);
  const statusLabel = !listening
    ? 'NO SIREN (IDLE)'
    : sirenDetected
    ? 'SIREN DETECTED'
    : 'LISTENING — NO SIREN';

  return (
    <div className="space-y-6">
      {/* Main Big Green / Red Circle Status Card */}
      <div className="glass rounded-3xl p-6 sm:p-8 flex flex-col items-center text-center space-y-6">
        <div className="w-full flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left">
          <div>
            <h2 className="text-2xl font-bold text-white">{t('nav.sound')}</h2>
            <p className="text-sm text-slate-400">
              On-device microphone siren detector. Sound alone raises a warning, never a full emergency override.
            </p>
          </div>
          <span className="px-3 py-1.5 rounded-full text-xs font-mono bg-slate-900 border border-slate-700 text-slate-300 self-start">
            Audio Model: {sharedSoundModel.loaded ? 'YAMNet ONNX Loaded' : 'Spectral Band Pattern (500–1800 Hz)'}
          </span>
        </div>

        {/* ONE BIG GREEN OR RED CIRCLE WITH TEXT */}
        <div
          role="status"
          aria-live="polite"
          className={`w-56 h-56 sm:w-64 sm:h-64 rounded-full flex flex-col items-center justify-center p-6 border-4 transition-all duration-300 shadow-2xl ${
            sirenDetected
              ? 'bg-red-500/25 border-red-500 text-red-100 shadow-red-500/30'
              : 'bg-emerald-500/20 border-emerald-500 text-emerald-100 shadow-emerald-500/20'
          }`}
        >
          {sirenDetected ? (
            <Volume2 className="w-12 h-12 text-red-400 mb-2" />
          ) : (
            <Mic className="w-12 h-12 text-emerald-400 mb-2" />
          )}
          <span className="text-xl sm:text-2xl font-black tracking-tight leading-tight">
            {statusLabel}
          </span>
          <span className="font-mono text-sm mt-2 opacity-90">
            {analysis ? `${Math.round(analysis.confidence * 100)}% confidence` : 'Tap Start Listening'}
          </span>
        </div>

        {/* Confidence Bar */}
        <div className="w-full max-w-xl space-y-2">
          <div className="flex justify-between text-xs font-mono text-slate-300">
            <span>Siren Confidence</span>
            <span>{analysis ? `${Math.round(analysis.confidence * 100)}%` : '0%'}</span>
          </div>
          <div className="w-full h-4 bg-slate-800 rounded-full overflow-hidden border border-slate-700">
            <div
              className={`h-full transition-all duration-200 ${
                sirenDetected ? 'bg-red-500' : 'bg-emerald-500'
              }`}
              style={{ width: `${Math.round((analysis?.confidence ?? 0) * 100)}%` }}
            />
          </div>
        </div>

        {/* Doppler Pitch Trend Hint + Plain Reason */}
        {analysis && (
          <div className="w-full max-w-xl p-4 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-2 text-left">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="font-mono text-sky-300">Peak Frequency: {analysis.peakFreqHz} Hz</span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                {analysis.pitchTrend === 'rising' ? (
                  <>
                    <TrendingUp className="w-4 h-4 text-red-400" />
                    <span>Pitch Rising — Likely Approaching</span>
                  </>
                ) : analysis.pitchTrend === 'falling' ? (
                  <>
                    <TrendingDown className="w-4 h-4 text-emerald-400" />
                    <span>Pitch Falling — Moving Away</span>
                  </>
                ) : (
                  <>
                    <Minus className="w-4 h-4 text-slate-400" />
                    <span>Steady Pitch</span>
                  </>
                )}
              </span>
            </div>
            <p className="text-sm text-slate-300">{analysis.plainReason}</p>
          </div>
        )}

        {/* Primary Action Buttons (>= 48px, Icon + Text) */}
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={listening ? stopListening : handleStartMicrophone}
            className={`touch-target inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl font-bold text-base ${
              listening
                ? 'bg-red-500 text-white hover:bg-red-400'
                : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
            }`}
          >
            {listening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
            <span>{listening ? 'Stop Listening' : 'Start Microphone'}</span>
          </button>

          <button
            type="button"
            onClick={handleTestSampleSiren}
            disabled={testingSample}
            className="touch-target inline-flex items-center gap-2 px-6 py-3.5 rounded-2xl bg-sky-500 text-slate-950 font-bold text-base hover:bg-sky-400 disabled:opacity-60"
          >
            <Volume2 className="w-5 h-5" />
            <span>{testingSample ? 'Playing Sample Siren...' : 'Test with a Sample Siren'}</span>
          </button>
        </div>

        {errorMsg && (
          <div role="alert" className="w-full max-w-xl p-4 rounded-xl bg-red-500/15 border border-red-500/40 text-red-200 text-sm flex items-start gap-2 text-left">
            <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <span>{errorMsg}</span>
          </div>
        )}
      </div>

      {/* Live Spectrogram + Configurable Frequency Band & Sensitivity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass rounded-3xl p-5 space-y-4">
          <h3 className="font-bold text-white">Live Frequency Spectrogram (0–3500 Hz)</h3>
          <canvas
            ref={canvasRef}
            width={520}
            height={180}
            className="w-full h-44 rounded-2xl bg-slate-950 border border-slate-800 block"
          />
          <p className="text-xs text-slate-400 flex items-center gap-2">
            <Info className="w-4 h-4 text-sky-400 shrink-0" />
            <span>
              Red/orange bands highlight strong energy inside your configured siren range ({minFreqHz}–{maxFreqHz} Hz). Verify thresholds with real local recordings.
            </span>
          </p>
        </div>

        <div className="glass rounded-3xl p-5 space-y-4">
          <h3 className="font-bold text-white flex items-center gap-2">
            <Sliders className="w-5 h-5 text-sky-400" />
            <span>Sensitivity &amp; Siren Band Settings</span>
          </h3>
          <label className="block space-y-1 text-sm">
            <div className="flex justify-between">
              <span className="text-slate-300">Sensitivity</span>
              <span className="font-mono text-sky-300">{Math.round(sensitivity * 100)}%</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={0.95}
              step={0.05}
              value={sensitivity}
              onChange={(e) => setSensitivity(Number(e.target.value))}
              className="w-full accent-sky-500 h-3"
            />
          </label>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Min Band (Hz)</span>
              <input
                type="number"
                min={200}
                max={1200}
                value={minFreqHz}
                onChange={(e) => setMinFreqHz(Number(e.target.value))}
                className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-400">Max Band (Hz)</span>
              <input
                type="number"
                min={1000}
                max={3000}
                value={maxFreqHz}
                onChange={(e) => setMaxFreqHz(Number(e.target.value))}
                className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Record & Label -> Data Studio (with Explicit Consent) */}
      <div className="glass rounded-3xl p-5 sm:p-6 space-y-4">
        <h3 className="text-lg font-bold text-white flex items-center gap-2">
          <Save className="w-5 h-5 text-emerald-400" />
          <span>Record &amp; Label Clip for Data Studio</span>
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            <span className="font-semibold text-slate-200">Sound Label</span>
            <select
              value={clipLabel}
              onChange={(e) => setClipLabel(e.target.value as AudioClipRecord['label'])}
              className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
            >
              <option value="siren_ambulance">Ambulance Siren</option>
              <option value="siren_fire">Fire Truck Siren</option>
              <option value="siren_police">Police Siren</option>
              <option value="non_siren">Non-Siren (Horn / Traffic Noise — Hard Negative)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            <span className="font-semibold text-slate-200">Road / Place</span>
            <input
              type="text"
              value={clipPlace}
              onChange={(e) => setClipPlace(e.target.value)}
              className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
            />
          </label>
        </div>

        <label className="touch-target flex items-start gap-3 p-3.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer text-sm">
          <input
            type="checkbox"
            checked={consentRawAudio}
            onChange={(e) => setConsentRawAudio(e.target.checked)}
            className="w-5 h-5 mt-0.5 accent-emerald-500"
          />
          <span className="text-slate-200">
            I give consent to store this 4-second raw audio clip for training in Data Studio.
            <span className="block text-xs text-slate-400">
              When unchecked, audio stays on your device and only frequency metadata is saved.
            </span>
          </span>
        </label>

        <button
          type="button"
          disabled={recording}
          onClick={handleRecordAndLabel}
          className="touch-target inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-500 text-slate-950 font-bold hover:bg-emerald-400 disabled:opacity-60"
        >
          <Save className="w-5 h-5" />
          <span>{recording ? 'Recording 4s clip...' : 'Record and Label -> Send to Data Studio'}</span>
        </button>

        {saveNotice && (
          <p className="text-sm text-emerald-300 font-medium">{saveNotice}</p>
        )}
      </div>
    </div>
  );
}
