import React, { useCallback, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  Camera,
  Upload,
  Radio,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Cpu,
  Play,
  Square,
  Sliders,
  ShieldAlert,
  Info,
  Sparkles,
  Focus,
  Loader2,
} from 'lucide-react';
import {
  sharedVisionEngine,
  STARTER_INDIAN_MODEL_URL,
  STARTER_INDIAN_MODEL_VERSION,
  STRICT_INDIAN_MODEL_URL,
  STRICT_INDIAN_MODEL_VERSION,
  type VisionModelStatus,
  type SupportedInputSize,
} from '../lib/visionOnnx';
import { getMediaAccessError, getMediaUnavailableMessage } from '../lib/mediaAccess';
import { upsertDocument } from '../services/trafficService';
import type { DetectionRecord, FeedbackRecord, ModelVersionRecord, UserRole } from '../types/domain';

interface DetectPageProps {
  role: UserRole;
  activeModel?: ModelVersionRecord | null;
  onDetectionResult?: (detections: DetectionRecord[]) => void;
  onModelStatusChange?: (status: VisionModelStatus) => void;
  t: (key: string) => string;
}

type SourceTab = 'image' | 'video' | 'camera' | 'stream';

const INDIAN_CLASS_DISPLAY: Record<string, string> = {
  ambulance: '108 / 102 Ambulance',
  fire_truck: 'Indian Fire Tender',
  police: 'Police PCR / Dial 100·112',
  disaster_rescue: 'Disaster / NDRF Rescue',
  other_emergency: 'Emergency Vehicle',
};

export default function DetectPage({ role, activeModel, onDetectionResult, onModelStatusChange, t }: DetectPageProps) {
  const [sourceTab, setSourceTab] = useState<SourceTab>('image');
  const [isRunning, setIsRunning] = useState(false);
  const [inputSize, setInputSize] = useState<SupportedInputSize>(
    sharedVisionEngine.getLockedInputSize() ?? 416
  );
  const [slicedInference, setSlicedInference] = useState(true);
  const [autoDeblur, setAutoDeblur] = useState(true);
  const [indianCueGate, setIndianCueGate] = useState(true);
  const [streamUrl, setStreamUrl] = useState('');
  const [locationLabel, setLocationLabel] = useState('Connaught Place Camera 1');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [detections, setDetections] = useState<DetectionRecord[]>([]);
  const [inferenceMs, setInferenceMs] = useState<number>(0);
  const [sharpnessScore, setSharpnessScore] = useState<number | null>(null);
  const [deblurApplied, setDeblurApplied] = useState<boolean>(false);
  const [tilesEvaluated, setTilesEvaluated] = useState<number>(1);
  const [fps, setFps] = useState<number>(0);
  const [isLoadingModel, setIsLoadingModel] = useState<boolean>(false);
  const [modelLoadProgress, setModelLoadProgress] = useState<number | null>(null);
  const [modelLoadAttempt, setModelLoadAttempt] = useState(0);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(!sharedVisionEngine.isRealModelLoaded());
  const [modelStatus, setModelStatus] = useState<string>(sharedVisionEngine.getModelVersion());
  const [lockedInputSize, setLockedInputSize] = useState<SupportedInputSize | null>(
    sharedVisionEngine.getLockedInputSize()
  );
  const [feedbackSent, setFeedbackSent] = useState<Record<string, boolean>>({});
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const rafRef = useRef<number | null>(null);
  const runningRef = useRef<boolean>(false);

  const publishModelStatus = useCallback((loading: boolean, progress: number | null, loaded: boolean, version: string) => {
    onModelStatusChange?.({
      loading,
      progress,
      loaded,
      version,
      provider: loaded ? sharedVisionEngine.getExecutionProvider() : 'none',
    });
  }, [onModelStatusChange]);

  // Auto-load promoted ONNX model OR default Indian EV Starter ONNX model (/models/intellicross_india_v1.onnx)
  useEffect(() => {
    let cancelled = false;
    const targetUrl = activeModel?.onnxUrl || STARTER_INDIAN_MODEL_URL;
    const targetVersion = activeModel?.onnxUrl
      ? activeModel.version
      : STARTER_INDIAN_MODEL_VERSION;
    const targetClasses =
      activeModel?.onnxUrl && activeModel.classes?.length
        ? activeModel.classes
        : ['ambulance', 'fire_truck', 'police', 'disaster_rescue'];
    const targetInputSize = activeModel?.onnxUrl ? activeModel.inputSize : 416;

    if (
      sharedVisionEngine.isRealModelLoaded() &&
      sharedVisionEngine.getModelUrl() === targetUrl
    ) {
      setIsDemoMode(false);
      setModelStatus(sharedVisionEngine.getModelVersion());
      setModelLoadProgress(100);
      publishModelStatus(false, 100, true, sharedVisionEngine.getModelVersion());
      const locked = sharedVisionEngine.getLockedInputSize();
      setLockedInputSize(locked);
      if (locked) setInputSize(locked);
      return;
    }

    setIsLoadingModel(true);
    setModelLoadProgress(0);
    publishModelStatus(true, 0, false, targetVersion);
    sharedVisionEngine
      .loadModelFromUrl(targetUrl, targetVersion, targetClasses, targetInputSize, (progress) => {
        if (cancelled) return;
        setModelLoadProgress(progress);
        publishModelStatus(true, progress, false, targetVersion);
      })
      .then((loaded) => {
        if (cancelled) return;
        setIsLoadingModel(false);
        setIsDemoMode(!loaded);
        setModelStatus(loaded ? targetVersion : 'v0.0.0-demo (ONNX unavailable)');
        setModelLoadProgress(loaded ? 100 : null);
        publishModelStatus(false, loaded ? 100 : null, loaded, loaded ? targetVersion : 'Demo mode (model missing)');
        const locked = sharedVisionEngine.getLockedInputSize();
        setLockedInputSize(locked);
        if (locked) setInputSize(locked);
      });

    return () => {
      cancelled = true;
    };
  }, [activeModel?.onnxUrl, activeModel?.version, activeModel?.classes, activeModel?.inputSize, modelLoadAttempt, publishModelStatus]);

  useEffect(() => {
    sharedVisionEngine.updateConfig({ inputSize, slicedInference, autoDeblur, indianCueGate });
  }, [inputSize, slicedInference, autoDeblur, indianCueGate]);

  const handleSwitchBuiltInModel = async (mode: 'balanced' | 'strict') => {
    setStatusError(null);
    setIsLoadingModel(true);
    setModelLoadProgress(0);
    const url = mode === 'strict' ? STRICT_INDIAN_MODEL_URL : STARTER_INDIAN_MODEL_URL;
    const version = mode === 'strict' ? STRICT_INDIAN_MODEL_VERSION : STARTER_INDIAN_MODEL_VERSION;
    publishModelStatus(true, 0, false, version);
    const ok = await sharedVisionEngine.loadModelFromUrl(
      url,
      version,
      ['ambulance', 'fire_truck', 'police', 'disaster_rescue'],
      416,
      (progress) => {
        setModelLoadProgress(progress);
        publishModelStatus(true, progress, false, version);
      }
    );
    setIsLoadingModel(false);
    setIsDemoMode(!ok);
    setModelStatus(ok ? version : 'v0.0.0-demo (ONNX unavailable)');
    setModelLoadProgress(ok ? 100 : null);
    publishModelStatus(false, ok ? 100 : null, ok, ok ? version : 'Demo mode (model missing)');
    const locked = sharedVisionEngine.getLockedInputSize();
    setLockedInputSize(locked);
    if (locked) setInputSize(locked);
  };

  const stopAllStreams = () => {
    runningRef.current = false;
    setIsRunning(false);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => stopAllStreams, []);

  const drawDetectionsOverlay = (
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dets: DetectionRecord[]
  ) => {
    for (const d of dets) {
      const [x1, y1, x2, y2] = d.bbox;
      const color =
        d.confidenceTier === 'high'
          ? '#dc2626'
          : d.confidenceTier === 'medium'
          ? '#d97706'
          : '#0284c7';

      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(2, Math.round(width / 260));
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);

      const niceClass = INDIAN_CLASS_DISPLAY[d.class_name] ?? d.class_name;
      const label = `${niceClass} ${Math.round(d.confidence * 100)}% #${d.trackId} (${d.confirmedFrames}/8)`;
      ctx.font = 'bold 13px Inter, sans-serif';
      const textWidth = ctx.measureText(label).width;
      const drawInsideTop = y1 < 26;
      const boxY = drawInsideTop ? y1 + 2 : y1 - 24;
      ctx.fillStyle = color;
      ctx.fillRect(Math.max(0, x1), Math.max(0, boxY), Math.min(width, textWidth + 14), 22);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, Math.max(6, x1 + 6), Math.max(15, boxY + 15));
    }
    void height;
  };

  const handleLocalOnnxUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatusError(null);
    setIsLoadingModel(true);
    setModelLoadProgress(0);
    publishModelStatus(true, 0, false, file.name);
    try {
      const buffer = await file.arrayBuffer();
      const ok = await sharedVisionEngine.loadModelFromBuffer(buffer, file.name);
      setIsLoadingModel(false);
      if (ok) {
        setIsDemoMode(false);
        setModelStatus(file.name);
        setModelLoadProgress(100);
        publishModelStatus(false, 100, true, file.name);
        const locked = sharedVisionEngine.getLockedInputSize();
        setLockedInputSize(locked);
        if (locked) setInputSize(locked);
      } else {
        setIsDemoMode(true);
        setModelLoadProgress(null);
        publishModelStatus(false, null, false, 'Demo mode (model missing)');
        setStatusError(
          'Could not load this ONNX file. Make sure it is a YOLOv8/ONNX opset 12+ export from /ml/export_onnx.py.'
        );
      }
    } catch {
      setIsLoadingModel(false);
      setIsDemoMode(true);
      setModelLoadProgress(null);
      publishModelStatus(false, null, false, 'Demo mode (model missing)');
      setStatusError('Could not read the selected ONNX file. Choose a valid model file and retry.');
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopAllStreams();
    setStatusError(null);
    sharedVisionEngine.resetTracker();

    const img = new Image();
    img.onload = async () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const out = await sharedVisionEngine.detectCanvas(canvas, {
        sourceType: 'image',
        location: locationLabel,
        isVideoStream: false,
      });
      drawDetectionsOverlay(ctx, canvas.width, canvas.height, out.detections);
      setDetections(out.detections);
      setInferenceMs(out.inferenceMs);
      setSharpnessScore(out.sharpnessScore);
      setDeblurApplied(out.deblurApplied);
      setTilesEvaluated(out.tilesEvaluated);
      setIsDemoMode(out.isDemoMode);
      onDetectionResult?.(out.detections);
      for (const det of out.detections) {
        await upsertDocument('detections', det);
      }
    };
    img.onerror = () => setStatusError('Could not read that image file. Try a JPG or PNG photo.');
    img.src = URL.createObjectURL(file);
  };

  const startContinuousVideoLoop = (sourceType: 'video' | 'camera' | 'stream') => {
    runningRef.current = true;
    setIsRunning(true);
    sharedVisionEngine.resetTracker();

    let lastTick = performance.now();
    const step = async () => {
      if (!runningRef.current) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const out = await sharedVisionEngine.detectCanvas(canvas, {
            sourceType,
            location: locationLabel,
            isVideoStream: true,
          });
          drawDetectionsOverlay(ctx, canvas.width, canvas.height, out.detections);
          setDetections(out.detections);
          setInferenceMs(out.inferenceMs);
          setSharpnessScore(out.sharpnessScore);
          setDeblurApplied(out.deblurApplied);
          setTilesEvaluated(out.tilesEvaluated);
          setIsDemoMode(out.isDemoMode);
          const now = performance.now();
          const frameFps = 1000 / Math.max(1, now - lastTick);
          lastTick = now;
          setFps(Math.round(frameFps * 10) / 10);
          if (out.detections.length > 0) {
            onDetectionResult?.(out.detections);
          }
        }
      }
      if (runningRef.current) {
        rafRef.current = requestAnimationFrame(step);
      }
    };
    rafRef.current = requestAnimationFrame(step);
  };

  const handleVideoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopAllStreams();
    setStatusError(null);
    const video = videoRef.current;
    if (!video) return;
    video.src = URL.createObjectURL(file);
    video.loop = true;
    video.muted = true;
    video.playsInline = true;
    video
      .play()
      .then(() => startContinuousVideoLoop('video'))
      .catch(() =>
        setStatusError('Could not play this video file in the browser. Use H.264 MP4 or WebM.')
      );
  };

  const handleStartCamera = async () => {
    stopAllStreams();
    setStatusError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatusError(getMediaUnavailableMessage('camera', window.isSecureContext));
      return;
    }
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      mediaStreamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        video.muted = true;
        video.playsInline = true;
        await video.play();
        startContinuousVideoLoop('camera');
      }
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
      setStatusError(getMediaAccessError(error, 'camera'));
    }
  };

  const handleStartStreamUrl = () => {
    stopAllStreams();
    setStatusError(null);
    const trimmed = streamUrl.trim();
    if (!trimmed) {
      setStatusError('Enter an HLS (.m3u8) or browser-readable video URL first.');
      return;
    }
    if (trimmed.toLowerCase().startsWith('rtsp://')) {
      setStatusError(
        'Web browsers cannot read RTSP streams directly. Convert RTSP to HLS (.m3u8) using MediaMTX or FFmpeg with CORS enabled, then paste the HLS URL here.'
      );
      return;
    }

    const video = videoRef.current;
    if (!video) return;
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;

    if (trimmed.includes('.m3u8') && Hls.isSupported()) {
      const hls = new Hls();
      hlsRef.current = hls;
      hls.loadSource(trimmed);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video
          .play()
          .then(() => startContinuousVideoLoop('stream'))
          .catch(() =>
            setStatusError('Stream loaded but browser blocked autoplay. Click Start Stream again.')
          );
      });
      hls.on(Hls.Events.ERROR, (_ev, data) => {
        if (data.fatal) {
          setStatusError(
            'Stream failed or was blocked by CORS. Make sure the server sends Access-Control-Allow-Origin headers.'
          );
          stopAllStreams();
        }
      });
    } else {
      video.src = trimmed;
      video
        .play()
        .then(() => startContinuousVideoLoop('stream'))
        .catch(() =>
          setStatusError(
            'Could not open this stream URL. Verify it is an HLS/MP4/WebM URL that allows browser CORS access.'
          )
        );
    }
  };

  const handleFeedback = async (det: DetectionRecord, wasCorrect: boolean) => {
    const fb: FeedbackRecord = {
      id: `fb-${Date.now()}-${det.trackId}`,
      detectionId: det.id,
      wasCorrect,
      role,
      queuedForReview: !wasCorrect || det.confidenceTier === 'low',
      createdAt: new Date().toISOString(),
    };
    await upsertDocument('feedback', fb);
    await upsertDocument('detections', { ...det, feedbackId: fb.id });
    setFeedbackSent((prev) => ({ ...prev, [det.id]: wasCorrect }));
  };

  return (
    <div className="space-y-6">
      {/* Model Status Banner: Real Indian EV ONNX Active OR Honest Demo Mode Fallback */}
      {isLoadingModel ? (
        <div className="p-4 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 flex items-center gap-3 text-indigo-950 dark:text-indigo-100">
          <Loader2 className="w-5 h-5 text-indigo-600 dark:text-indigo-400 animate-spin shrink-0" />
          <div>
            <p className="font-semibold text-sm">Loading Indian Emergency Vehicle ONNX model…</p>
            <p className="text-xs text-indigo-700 dark:text-indigo-300">
              Initializing WebAssembly runtime for 108 Ambulance, Fire Tender, Dial 100/112 Police &amp; NDRF Rescue detection.
            </p>
            <progress
              className="w-full h-2 mt-2"
              aria-label="ONNX model download progress"
              max={100}
              value={modelLoadProgress ?? undefined}
            />
            {modelLoadProgress !== null && (
              <p className="text-xs text-indigo-700 dark:text-indigo-300">{modelLoadProgress}% downloaded</p>
            )}
          </div>
        </div>
      ) : isDemoMode ? (
        <div
          role="alert"
          className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-500/15 border-2 border-amber-300 dark:border-amber-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-6 h-6 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-amber-950 dark:text-amber-200 text-base">
                Demo mode, not real detection
              </p>
              <p className="text-sm text-amber-900/90 dark:text-amber-200/85 mt-0.5">
                Could not load the ONNX emergency-vehicle model. Showing optical cue previews only. Upload a trained <code className="font-mono">.onnx</code> model here or promote one in Model Manager.
              </p>
            </div>
          </div>
          <label className="touch-target inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 text-white font-semibold text-sm cursor-pointer hover:bg-amber-500 transition-colors shrink-0">
            <Cpu className="w-4 h-4" />
            <span>Load .onnx Model</span>
            <input type="file" accept=".onnx" className="hidden" onChange={handleLocalOnnxUpload} />
          </label>
          <button type="button" className="touch-target px-4 py-2.5 rounded-xl border border-amber-500 text-amber-900 dark:text-amber-100 font-semibold text-sm" onClick={() => setModelLoadAttempt((attempt) => attempt + 1)}>
            Retry model load
          </button>
        </div>
      ) : (
        <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-emerald-950 dark:text-emerald-200 text-sm">
                Indian Emergency Vehicle ONNX Engine Active ({modelStatus})
              </p>
              <p className="text-xs text-emerald-800 dark:text-emerald-300/85 mt-0.5">
                Trained for Indian 108 Force Traveller ambulances, Tata/Ashok Leyland fire tenders, Dial 100/112 Police Bolero/Innova/Scorpio patrol vans, and NDRF/112 disaster rescue tenders — with Auto-Deblur &amp; Distance Boost enabled.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                handleSwitchBuiltInModel(
                  modelStatus === STRICT_INDIAN_MODEL_VERSION ? 'balanced' : 'strict'
                )
              }
              className="touch-target inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-semibold text-xs hover:bg-emerald-500 transition-colors shadow-sm"
            >
              <span>
                {modelStatus === STRICT_INDIAN_MODEL_VERSION
                  ? 'Switch to Balanced v2'
                  : 'Switch to Zero-FA Strict v2.1'}
              </span>
            </button>
            <label className="touch-target inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl bg-white dark:bg-slate-800 border border-emerald-300 dark:border-emerald-500/40 text-emerald-800 dark:text-emerald-200 font-semibold text-xs cursor-pointer hover:bg-emerald-100/60 dark:hover:bg-slate-700 transition-colors">
              <Cpu className="w-4 h-4" />
              <span>Load .onnx</span>
              <input type="file" accept=".onnx" className="hidden" onChange={handleLocalOnnxUpload} />
            </label>
          </div>
        </div>
      )}

      {/* Main Detection Card */}
      <div className="ic-card rounded-2xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Camera className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <span>{t('nav.detect')} — Indian Road Standard</span>
            </h2>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Runs locally in your browser via ONNX Runtime Web. Auto-deblurs shaky/motion-blurred frames and scans distant horizon tiles.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
            <span className="px-3 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
              Latency: {inferenceMs} ms
            </span>
            {sharpnessScore !== null && (
              <span
                className={`px-3 py-1.5 rounded-full border ${
                  deblurApplied
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-200 dark:border-amber-500/35 text-amber-800 dark:text-amber-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {deblurApplied
                  ? `Blurry (${sharpnessScore}) → Deblurred`
                  : `Sharp (${sharpnessScore})`}
              </span>
            )}
            {tilesEvaluated > 1 && (
              <span className="px-3 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/35 text-indigo-700 dark:text-indigo-300">
                Distance Boost: {tilesEvaluated} tiles
              </span>
            )}
            {isRunning && (
              <span className="px-3 py-1.5 rounded-full bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/35 text-emerald-700 dark:text-emerald-300">
                {fps.toFixed(1)} FPS
              </span>
            )}
          </div>
        </div>

        {/* Source Picker Buttons */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {(
            [
              { id: 'image', label: 'Photo / Image', icon: Upload },
              { id: 'video', label: 'Video File', icon: Play },
              { id: 'camera', label: 'Phone / Laptop Camera', icon: Camera },
              { id: 'stream', label: 'HLS / Stream URL', icon: Radio },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = sourceTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  stopAllStreams();
                  setSourceTab(tab.id);
                  setStatusError(null);
                }}
                className={`touch-target flex items-center justify-center gap-2 px-4 py-3 rounded-xl font-semibold text-sm border transition-all ${
                  active
                    ? 'bg-indigo-50 dark:bg-indigo-500/20 border-indigo-400 dark:border-indigo-400/70 text-indigo-700 dark:text-indigo-200 shadow-sm'
                    : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Indian Blur- & Distance-Resilience Controls */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800">
          <label className="flex flex-col gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <span className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <Sliders className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" /> Camera / Road Location
            </span>
            <input
              type="text"
              value={locationLabel}
              onChange={(e) => setLocationLabel(e.target.value)}
              className="touch-target px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm focus:border-indigo-500"
            />
          </label>

          <label className="flex flex-col gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Model Input Size {lockedInputSize ? `(Locked ${lockedInputSize}px)` : ''}
            </span>
            <select
              value={inputSize}
              disabled={lockedInputSize !== null}
              onChange={(e) => setInputSize(Number(e.target.value) as SupportedInputSize)}
              className="touch-target px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm disabled:opacity-60"
            >
              <option value={416}>416 px (Indian Starter — Fast)</option>
              <option value={640}>640 px (Standard)</option>
              <option value={960}>960 px (High Resolution)</option>
              <option value={1280}>1280 px (Ultra-Far)</option>
            </select>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-xl bg-white dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 cursor-pointer touch-target hover:border-indigo-300 dark:hover:border-indigo-500/40 transition-colors">
            <input
              type="checkbox"
              checked={autoDeblur}
              onChange={(e) => setAutoDeblur(e.target.checked)}
              className="w-4 h-4 accent-indigo-500"
            />
            <span className="text-sm text-slate-800 dark:text-slate-100 font-medium">
              <span className="inline-flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" /> Auto-Deblur
              </span>
              <span className="block text-xs text-slate-500 dark:text-slate-400 font-normal">
                Sharpens blurry/shaky frames
              </span>
            </span>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-xl bg-white dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 cursor-pointer touch-target hover:border-indigo-300 dark:hover:border-indigo-500/40 transition-colors">
            <input
              type="checkbox"
              checked={slicedInference}
              onChange={(e) => setSlicedInference(e.target.checked)}
              className="w-4 h-4 accent-indigo-500"
            />
            <span className="text-sm text-slate-800 dark:text-slate-100 font-medium">
              <span className="inline-flex items-center gap-1">
                <Focus className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" /> Distance Boost
              </span>
              <span className="block text-xs text-slate-500 dark:text-slate-400 font-normal">
                Horizon zoom + 2×2 slices
              </span>
            </span>
          </label>

          <label className="flex items-center gap-3 p-3 rounded-xl bg-white dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 cursor-pointer touch-target md:col-span-2 lg:col-span-4 hover:border-indigo-300 dark:hover:border-indigo-500/40 transition-colors">
            <input
              type="checkbox"
              checked={indianCueGate}
              onChange={(e) => setIndianCueGate(e.target.checked)}
              className="w-4 h-4 accent-indigo-500"
            />
            <span className="text-sm text-slate-800 dark:text-slate-100 font-medium">
              Indian Beacon &amp; Livery Hard-Negative Guard
              <span className="block text-xs text-slate-500 dark:text-slate-400 font-normal">
                Rejects plain civilian white Innovas/Travellers, blue city buses &amp; yellow school buses unless emergency roof beacons or Indian 108/112/Fire/NDRF livery cues are present
              </span>
            </span>
          </label>
        </div>

        {/* Source Input Action Buttons */}
        <div className="flex flex-wrap items-center gap-3">
          {sourceTab === 'image' && (
            <label className="touch-target inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 text-white font-semibold text-sm cursor-pointer hover:bg-indigo-500 transition-colors shadow-sm">
              <Upload className="w-4 h-4" />
              <span>Upload Indian Road Photo (JPG / PNG)</span>
              <input type="file" accept="image/*" className="hidden" onChange={handleImageUpload} />
            </label>
          )}

          {sourceTab === 'video' && (
            <>
              <label className="touch-target inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-indigo-600 text-white font-semibold text-sm cursor-pointer hover:bg-indigo-500 transition-colors shadow-sm">
                <Upload className="w-4 h-4" />
                <span>Choose Video File (MP4 / WebM)</span>
                <input type="file" accept="video/*" className="hidden" onChange={handleVideoFileUpload} />
              </label>
              {isRunning && (
                <button
                  type="button"
                  onClick={stopAllStreams}
                  className="touch-target inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-red-600 text-white font-semibold text-sm hover:bg-red-500"
                >
                  <Square className="w-4 h-4" />
                  <span>Stop Video</span>
                </button>
              )}
            </>
          )}

          {sourceTab === 'camera' && (
            <>
              <button
                type="button"
                onClick={isRunning ? stopAllStreams : handleStartCamera}
                className={`touch-target inline-flex items-center gap-2 px-5 py-3 rounded-xl font-semibold text-sm ${
                  isRunning
                    ? 'bg-red-600 text-white hover:bg-red-500'
                    : 'bg-emerald-600 text-white hover:bg-emerald-500'
                }`}
              >
                {isRunning ? <Square className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
                <span>{isRunning ? 'Stop Camera' : 'Start Live Camera'}</span>
              </button>
              <button
                type="button"
                onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
                className="touch-target px-4 py-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-700"
              >
                Camera: {facingMode === 'environment' ? 'Rear (Road)' : 'Front'}
              </button>
            </>
          )}

          {sourceTab === 'stream' && (
            <div className="flex flex-col sm:flex-row w-full gap-3">
              <input
                type="url"
                value={streamUrl}
                onChange={(e) => setStreamUrl(e.target.value)}
                placeholder="https://example.com/camera/stream.m3u8 (CORS-enabled HLS or MP4)"
                className="touch-target flex-1 px-4 py-3 rounded-xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm placeholder:text-slate-400"
              />
              <button
                type="button"
                onClick={isRunning ? stopAllStreams : handleStartStreamUrl}
                className={`touch-target inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl font-semibold text-sm ${
                  isRunning
                    ? 'bg-red-600 text-white hover:bg-red-500'
                    : 'bg-indigo-600 text-white hover:bg-indigo-500'
                }`}
              >
                {isRunning ? <Square className="w-4 h-4" /> : <Radio className="w-4 h-4" />}
                <span>{isRunning ? 'Stop Stream' : 'Connect Stream'}</span>
              </button>
            </div>
          )}
        </div>

        {statusError && (
          <div
            role="alert"
            className="p-4 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/35 text-red-800 dark:text-red-200 text-sm flex items-start gap-3"
          >
            <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <span>{statusError}</span>
          </div>
        )}

        {/* Hidden Video Element + Detection Canvas */}
        <video ref={videoRef} className="hidden" muted playsInline />
        <div className="ic-video-stage relative rounded-2xl overflow-hidden bg-slate-950 border border-slate-200 dark:border-slate-800 min-h-[300px] flex items-center justify-center">
          <canvas ref={canvasRef} className="max-w-full max-h-[520px] w-auto h-auto block" />
          {detections.length === 0 && !isRunning && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 pointer-events-none bg-slate-100/95 dark:bg-slate-950/95">
              <div className="w-14 h-14 rounded-2xl bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-center mb-3">
                <Camera className="w-7 h-7 text-indigo-600 dark:text-indigo-400" />
              </div>
              <p className="text-slate-900 dark:text-white font-semibold">
                Upload an Indian road photo/video or start your live camera
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1.5 max-w-lg leading-relaxed">
                Engineered for Indian 108 ambulances, fire tenders, Dial 100/112 police vehicles, and NDRF rescue trucks. Blurry frames are auto-sharpened and distant vehicles are zoomed with horizon + 2×2 tiles.
              </p>
            </div>
          )}
        </div>

        <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-2">
          <Info className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span>
            Privacy: All ONNX vision inference runs 100% locally in your browser; frames are never uploaded unless saved in Data Studio with face/number-plate blur enabled.
          </span>
        </p>
      </div>

      {/* Detection Cards + "Was this correct? Yes / No" Feedback */}
      <div className="ic-card rounded-2xl p-5 sm:p-6 space-y-4">
        <h3 className="text-lg font-bold text-slate-900 dark:text-white">
          Latest Detections &amp; Plain-Language Reasons ({detections.length})
        </h3>
        {detections.length === 0 ? (
          <p className="text-sm text-slate-500 dark:text-slate-400">
            No emergency vehicles detected in the current frame yet.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {detections.map((det) => {
              const fbVal = feedbackSent[det.id];
              const niceLabel = INDIAN_CLASS_DISPLAY[det.class_name] ?? det.class_name.replace(/_/g, ' ');
              return (
                <div
                  key={det.id}
                  className={`p-4 rounded-2xl border space-y-3 ${
                    det.confidenceTier === 'high'
                      ? 'bg-red-50/70 dark:bg-red-500/10 border-red-200 dark:border-red-500/35'
                      : det.confidenceTier === 'medium'
                      ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/35'
                      : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-base text-slate-900 dark:text-white">{niceLabel}</span>
                    <span
                      className={`font-mono text-xs font-semibold px-2.5 py-1 rounded-full border ${
                        det.confidenceTier === 'high'
                          ? 'bg-red-100 dark:bg-red-500/20 border-red-200 dark:border-red-500/40 text-red-800 dark:text-red-200'
                          : det.confidenceTier === 'medium'
                          ? 'bg-amber-100 dark:bg-amber-500/20 border-amber-200 dark:border-amber-500/40 text-amber-800 dark:text-amber-200'
                          : 'bg-indigo-50 dark:bg-indigo-500/20 border-indigo-200 dark:border-indigo-500/40 text-indigo-800 dark:text-indigo-200'
                      }`}
                    >
                      {Math.round(det.confidence * 100)}% • {det.confidenceTier.toUpperCase()}
                    </span>
                  </div>
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{det.plainReason}</p>
                  <div className="flex flex-wrap gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
                    <span>Track #{det.trackId}</span>
                    <span>• Frames: {det.confirmedFrames}/8</span>
                    <span>• Beacon clue: {Math.round(det.flashingLightsScore * 100)}%</span>
                    <span>• Livery clue: {Math.round(det.textClueScore * 100)}%</span>
                    <span>• {new Date(det.timestamp).toLocaleTimeString()}</span>
                  </div>

                  {/* Was this correct? Yes / No */}
                  <div className="pt-2.5 border-t border-slate-200/80 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">Was this correct?</span>
                    {fbVal !== undefined ? (
                      <span className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                        {fbVal
                          ? 'Saved: Marked Correct'
                          : 'Saved: Queued for Data Studio Review'}
                      </span>
                    ) : (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => handleFeedback(det, true)}
                          className="touch-target inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/40 text-emerald-800 dark:text-emerald-300 font-semibold text-sm hover:bg-emerald-100 dark:hover:bg-emerald-500/25"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Yes</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleFeedback(det, false)}
                          className="touch-target inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/40 text-red-800 dark:text-red-300 font-semibold text-sm hover:bg-red-100 dark:hover:bg-red-500/25"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>No</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
