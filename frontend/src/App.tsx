import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Camera,
  Mic,
  Ambulance,
  Building2,
  Database,
  Cpu,
  Settings,
  PhoneCall,
  HelpCircle,
  SlidersHorizontal,
  Sun,
  Moon,
} from 'lucide-react';
import { ensureAnonymousAuth, ADMIN_ENABLED, USE_FIREBASE } from './lib/firebase';
import {
  buildTelemetryPayload,
  getDataBackendMode,
  saveUserProfile,
  subscribeAlerts,
  subscribeAudioClips,
  subscribeClassRegistry,
  subscribeCorridors,
  subscribeDatasets,
  subscribeDetections,
  subscribeFeedback,
  subscribeHospitals,
  subscribeIncidents,
  subscribeLegacyFastApiTelemetry,
  subscribeLabels,
  subscribeModelEvaluations,
  subscribeModels,
  subscribeSignals,
  subscribeTrainingImages,
  subscribeVehicles,
  upsertDocument,
  getFirestoreConnectionStatus,
  subscribeFirestoreConnection,
} from './services/trafficService';
import { sortVehiclesByPriority } from './lib/corridorManager';
import { combineDetectionSignals } from './lib/decisionCombiner';
import type { SirenFrameAnalysis } from './lib/sirenDetector';
import { speakText, TRANSLATIONS } from './i18n/translations';
import type {
  ActiveVehicleRecord,
  AlertRecord,
  AppLanguage,
  AudioClipRecord,
  BoundingBoxLabel,
  ClassRegistryRecord,
  CorridorRecord,
  DatasetVersionRecord,
  DetectionRecord,
  FeedbackRecord,
  HospitalRecord,
  IncidentRecord,
  ModelEvaluationRecord,
  ModelVersionRecord,
  SignalNodeRecord,
  TelemetryPayload,
  TrainingImageRecord,
  UserRole,
} from './types/domain';
import { sharedVisionEngine, type VisionModelStatus } from './lib/visionOnnx';

// Components
import ActionDashboard from './components/ActionDashboard';
import CorridorTracker from './components/CorridorTracker';
import RolePickerModal from './components/RolePickerModal';
import PageErrorBoundary from './components/PageErrorBoundary';
import OperatorOperationsPanel from './components/OperatorOperationsPanel';
import HelpDrawer from './components/HelpDrawer';

// Full-Stack Feature Pages
import DetectPage from './pages/DetectPage';
import SoundDetectorPage from './pages/SoundDetectorPage';
import DriverViewPage from './pages/DriverViewPage';
import HospitalViewPage from './pages/HospitalViewPage';
import DataStudioPage from './pages/DataStudioPage';
import ModelManagerPage from './pages/ModelManagerPage';
import HelpSettingsPage from './pages/HelpSettingsPage';

type PageKey =
  | 'dashboard'
  | 'detect'
  | 'sound'
  | 'driver'
  | 'hospital'
  | 'dataStudio'
  | 'modelManager'
  | 'settings';

const PAGE_PATHS: Record<PageKey, string> = {
  dashboard: '',
  detect: 'detect',
  sound: 'sound',
  driver: 'driver',
  hospital: 'hospital',
  dataStudio: 'data-studio',
  modelManager: 'model-manager',
  settings: 'settings',
};

function pageFromPath(pathname: string): PageKey | null {
  const segment = pathname.replace(/\/+$/, '').split('/').pop()?.toLowerCase() ?? '';
  if (!segment || segment === 'index.html') return 'dashboard';
  return (Object.entries(PAGE_PATHS).find(([, path]) => path === segment)?.[0] as PageKey) ?? null;
}

function appBasePath(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, '');
  const segment = normalized.split('/').pop()?.toLowerCase() ?? '';
  if (Object.values(PAGE_PATHS).includes(segment)) {
    return normalized.slice(0, -(segment.length + 1));
  }
  if (normalized.toLowerCase().endsWith('/index.html')) {
    return normalized.slice(0, -'/index.html'.length);
  }
  return normalized;
}

type TextSizeOption = 'normal' | 'large' | 'xlarge';

const PREFS_KEY = 'intellicross_ui_prefs_v7';
const LEGACY_PREFS_KEY = 'intellicross_ui_prefs_v6';

interface StoredPrefs {
  role: UserRole | null;
  language: AppLanguage;
  textSize: TextSizeOption;
  voiceHelp: boolean;
  theme: 'dark' | 'light';
  reduceMotion: boolean;
  simpleMode: boolean;
}

function loadPrefs(): StoredPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (raw) return JSON.parse(raw) as StoredPrefs;
    // Migrate previous role/language settings while upgrading default theme to polished WunderUI Dark Mode
    const legacyRaw = localStorage.getItem(LEGACY_PREFS_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<StoredPrefs>;
      return {
        role: legacy.role ?? null,
        language: legacy.language ?? 'en',
        textSize: legacy.textSize ?? 'normal',
        voiceHelp: legacy.voiceHelp ?? false,
        theme: 'dark',
        reduceMotion: legacy.reduceMotion ?? false,
        simpleMode: legacy.simpleMode ?? true,
      };
    }
  } catch {
    // ignore
  }
  return {
    role: null,
    language: 'en',
    textSize: 'normal',
    voiceHelp: false,
    theme: 'dark', // Polished WunderUI structure in Dark Mode default (Light mode toggleable anytime!)
    reduceMotion: false,
    simpleMode: true,
  };
}

const ROLE_LABELS: Record<UserRole, { name: string; subtitle: string; initials: string }> = {
  operator: { name: 'Operator', subtitle: 'Control Room', initials: 'OP' },
  driver: { name: 'Driver', subtitle: 'Emergency Unit', initials: 'DR' },
  hospital: { name: 'Hospital Staff', subtitle: 'Emergency Dept', initials: 'HS' },
  admin: { name: 'Administrator', subtitle: 'Data & Models', initials: 'AD' },
};

interface BrowserCapabilities {
  secureContext: boolean;
  camera: boolean;
  microphone: boolean;
  audio: boolean;
  webAssembly: boolean;
  webgl: boolean;
  webgpu: boolean;
  wasmThreads: boolean;
}

function inspectBrowserCapabilities(): BrowserCapabilities {
  const secureContext = window.isSecureContext;
  const mediaAvailable = secureContext && Boolean(navigator.mediaDevices?.getUserMedia);
  let webgl = false;
  try {
    webgl = Boolean(document.createElement('canvas').getContext('webgl'));
  } catch {
    webgl = false;
  }
  return {
    secureContext,
    camera: mediaAvailable,
    microphone: mediaAvailable,
    audio: Boolean(window.AudioContext),
    webAssembly: typeof WebAssembly !== 'undefined',
    webgl,
    webgpu: 'gpu' in navigator,
    wasmThreads: window.crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined',
  };
}

function isSlowNetwork(): boolean {
  const connection = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
  return connection?.effectiveType === 'slow-2g' || connection?.effectiveType === '2g';
}

export default function App() {
  const [prefs, setPrefs] = useState<StoredPrefs>(() => loadPrefs());
  const [rolePickerOpen, setRolePickerOpen] = useState<boolean>(() => !loadPrefs().role);
  const [activePage, setActivePageState] = useState<PageKey>(() => {
    const pathPage = typeof window !== 'undefined' ? pageFromPath(window.location.pathname) : null;
    if (pathPage) return pathPage;
    const r = loadPrefs().role;
    if (r === 'driver') return 'driver';
    if (r === 'hospital') return 'hospital';
    return 'dashboard';
  });
  const basePathRef = useRef(typeof window !== 'undefined' ? appBasePath(window.location.pathname) : '');
  const setActivePage = (page: PageKey) => {
    setActivePageState(page);
    const path = PAGE_PATHS[page];
    const nextPath = path ? `${basePathRef.current}/${path}` : `${basePathRef.current}/`;
    if (window.location.pathname !== nextPath) window.history.pushState({}, '', nextPath);
  };
  const [helpOpen, setHelpOpen] = useState(false);
  const [userUid, setUserUid] = useState<string>('local-anon');
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [slowNetwork, setSlowNetwork] = useState(isSlowNetwork);
  const [browserCapabilities] = useState(inspectBrowserCapabilities);
  const [firestoreStatus, setFirestoreStatus] = useState(getFirestoreConnectionStatus);
  const [modelState, setModelState] = useState<VisionModelStatus>(() => ({
    loading: false,
    progress: null,
    loaded: sharedVisionEngine.isRealModelLoaded(),
    version: sharedVisionEngine.getModelVersion(),
    provider: sharedVisionEngine.getExecutionProvider(),
  }));

  const handleModelStatusChange = useCallback((status: VisionModelStatus) => {
    setModelState(status);
  }, []);

  useEffect(() => {
    const updateNetworkState = () => {
      setIsOnline(navigator.onLine);
      setSlowNetwork(isSlowNetwork());
    };
    const connection = (navigator as Navigator & { connection?: EventTarget }).connection;
    window.addEventListener('online', updateNetworkState);
    window.addEventListener('offline', updateNetworkState);
    connection?.addEventListener('change', updateNetworkState);
    return () => {
      window.removeEventListener('online', updateNetworkState);
      window.removeEventListener('offline', updateNetworkState);
      connection?.removeEventListener('change', updateNetworkState);
    };
  }, []);

  useEffect(() => subscribeFirestoreConnection(setFirestoreStatus), []);

  // Real-time Firestore / Local subscriptions
  const [legacyTelemetry, setLegacyTelemetry] = useState<TelemetryPayload | null>(null);
  const [hospitals, setHospitals] = useState<HospitalRecord[]>([]);
  const [signals, setSignals] = useState<SignalNodeRecord[]>([]);
  const [corridors, setCorridors] = useState<CorridorRecord[]>([]);
  const [vehicles, setVehicles] = useState<ActiveVehicleRecord[]>([]);
  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [detections, setDetections] = useState<DetectionRecord[]>([]);
  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [datasets, setDatasets] = useState<DatasetVersionRecord[]>([]);
  const [trainingImages, setTrainingImages] = useState<TrainingImageRecord[]>([]);
  const [labels, setLabels] = useState<BoundingBoxLabel[]>([]);
  const [audioClips, setAudioClips] = useState<AudioClipRecord[]>([]);
  const [models, setModels] = useState<ModelVersionRecord[]>([]);
  const [evaluations, setEvaluations] = useState<ModelEvaluationRecord[]>([]);
  const [feedback, setFeedback] = useState<FeedbackRecord[]>([]);
  const [classes, setClasses] = useState<ClassRegistryRecord[]>([]);

  useEffect(() => {
    const handlePopState = () => {
      const pathPage = pageFromPath(window.location.pathname);
      if (pathPage) setActivePageState(pathPage);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const [selectedDriverVehicleId] = useState<string>('EV-AMB-101');
  const [selectedHospitalId] = useState<string>('hosp-rml');
  const latestSirenRef = useRef<SirenFrameAnalysis | null>(null);
  const lastCombinedAlertTsRef = useRef<number>(0);

  const role: UserRole = prefs.role ?? 'operator';
  const roleMeta = ROLE_LABELS[role];
  const t = TRANSLATIONS[prefs.language];
  const backendMode = getDataBackendMode();

  const translateKey = useCallback(
    (key: string) => {
      const flat = t as unknown as Record<string, string>;
      return typeof flat[key] === 'string' ? flat[key] : key;
    },
    [t]
  );

  // Persist & apply UI preferences to <html>
  useEffect(() => {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // ignore
    }
    const root = document.documentElement;
    root.classList.toggle('dark', prefs.theme === 'dark');
    root.classList.toggle('text-size-large', prefs.textSize === 'large');
    root.classList.toggle('text-size-xlarge', prefs.textSize === 'xlarge');
    root.classList.toggle('reduce-motion', prefs.reduceMotion);
  }, [prefs]);

  useEffect(() => {
    ensureAnonymousAuth().then((uid) => {
      if (uid) setUserUid(uid);
    });
  }, []);

  useEffect(() => {
    if (prefs.voiceHelp) {
      speakText(t.pageHelp[activePage] ?? t.pageHelp.dashboard, prefs.language);
    }
  }, [activePage, prefs.voiceHelp, prefs.language, t.pageHelp]);

  useEffect(() => {
    const unsubs: Array<() => void> = [
      subscribeHospitals(setHospitals),
      subscribeSignals(setSignals),
      subscribeCorridors(setCorridors),
      subscribeVehicles(setVehicles),
      subscribeAlerts(setAlerts),
      subscribeDetections(setDetections),
      subscribeIncidents(setIncidents),
      subscribeDatasets(setDatasets),
      subscribeTrainingImages(setTrainingImages),
      subscribeLabels(setLabels),
      subscribeAudioClips(setAudioClips),
      subscribeModels(setModels),
      subscribeModelEvaluations(setEvaluations),
      subscribeFeedback(setFeedback),
      subscribeClassRegistry(setClasses),
    ];

    if (!USE_FIREBASE) {
      unsubs.push(
        subscribeLegacyFastApiTelemetry(
          (payload) => setLegacyTelemetry(payload),
          () => undefined
        )
      );
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, []);

  const activeModel = useMemo(
    () => models.find((m) => m.status === 'active') ?? null,
    [models]
  );

  const telemetry = useMemo<TelemetryPayload | null>(() => {
    if (!USE_FIREBASE && legacyTelemetry) return legacyTelemetry;
    if (signals.length === 0) return null;
    return buildTelemetryPayload(corridors[0], signals, vehicles, detections);
  }, [legacyTelemetry, corridors, signals, vehicles, detections]);

  const handleDetectionResult = useCallback(async (newDetections: DetectionRecord[]) => {
    if (newDetections.length === 0) return;
    const now = Date.now();
    if (now - lastCombinedAlertTsRef.current < 4000) return;

    const top = newDetections[0];
    const siren = latestSirenRef.current;
    const decision = combineDetectionSignals({
      cameraDetected: true,
      cameraConfidenceTier: top.confidenceTier,
      cameraConfidence: top.confidence,
      vehicleType: top.class_name,
      flashingLightsDetected: top.flashingLightsScore >= 0.4,
      sirenDetected: Boolean(siren?.sirenDetected),
      sirenConfidence: siren?.confidence ?? 0,
      isDemoMode: top.isDemoMode,
    });

    if (decision.shouldAlert && decision.alertType) {
      lastCombinedAlertTsRef.current = now;
      await upsertDocument<AlertRecord>('alerts', {
        id: `alert-comb-${now}`,
        vehicleId: null,
        type: decision.alertType,
        severity: decision.action === 'auto_alert_and_route' ? 'critical' : 'warning',
        confidenceTier: decision.effectiveTier,
        title: `${top.class_name.replace('_', ' ').toUpperCase()} — ${
          decision.action === 'auto_alert_and_route'
            ? 'High-Confidence Alert'
            : 'Operator Confirmation Needed'
        }`,
        plainReason: decision.plainReason,
        status: 'open',
        source: siren?.sirenDetected ? 'combined' : 'camera',
        createdAt: new Date().toISOString(),
      });
    }
  }, []);

  const handleSirenUpdate = useCallback(async (analysis: SirenFrameAnalysis) => {
    latestSirenRef.current = analysis;
    if (analysis.sirenDetected) {
      const now = Date.now();
      if (now - lastCombinedAlertTsRef.current < 10000) return;
      lastCombinedAlertTsRef.current = now;
      const decision = combineDetectionSignals({
        cameraDetected: false,
        cameraConfidenceTier: null,
        flashingLightsDetected: false,
        sirenDetected: true,
        sirenConfidence: analysis.confidence,
        isDemoMode: false,
      });
      await upsertDocument<AlertRecord>('alerts', {
        id: `alert-siren-${now}`,
        vehicleId: null,
        type: 'siren_warning',
        severity: 'warning',
        confidenceTier: decision.effectiveTier,
        title: `Siren Sound Warning (${analysis.peakFreqHz} Hz)`,
        plainReason: decision.plainReason,
        status: 'open',
        source: 'siren',
        createdAt: new Date().toISOString(),
      });
    }
  }, []);

  const handleSelectRole = async (newRole: UserRole) => {
    setPrefs((prev) => ({ ...prev, role: newRole }));
    setRolePickerOpen(false);
    if (newRole === 'driver') setActivePage('driver');
    else if (newRole === 'hospital') setActivePage('hospital');
    else setActivePage('dashboard');

    await saveUserProfile({
      uid: userUid,
      role: newRole,
      language: prefs.language,
      textSize: prefs.textSize,
      voiceHelpEnabled: prefs.voiceHelp,
      simpleMode: prefs.simpleMode,
      darkMode: prefs.theme === 'dark',
      reduceMotion: prefs.reduceMotion,
      updatedAt: new Date().toISOString(),
    });
  };

  // STRICT Role-Segregated Navigation (No cross-role leaks or unauthorized views!)
  const navItems = useMemo(() => {
    const all: Array<{
      key: PageKey;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      roles: UserRole[];
    }> = [
      { key: 'dashboard', label: t.navDashboard, icon: LayoutDashboard, roles: ['operator', 'admin'] },
      { key: 'detect', label: t.navDetect, icon: Camera, roles: ['operator', 'admin'] },
      { key: 'sound', label: t.navSound, icon: Mic, roles: ['operator', 'admin'] },
      { key: 'driver', label: t.navDriver, icon: Ambulance, roles: ['driver'] },
      { key: 'hospital', label: t.navHospital, icon: Building2, roles: ['hospital'] },
      ...(ADMIN_ENABLED
        ? [
            { key: 'dataStudio' as PageKey, label: t.navDataStudio, icon: Database, roles: ['admin' as UserRole] },
            { key: 'modelManager' as PageKey, label: t.navModelManager, icon: Cpu, roles: ['admin' as UserRole] },
          ]
        : []),
      { key: 'settings', label: t.navSettings, icon: Settings, roles: ['operator', 'driver', 'hospital', 'admin'] },
    ];
    return all.filter((item) => item.roles.includes(role));
  }, [role, t]);

  useEffect(() => {
    if (!navItems.some((item) => item.key === activePage)) {
      setActivePage(navItems[0]?.key ?? 'settings');
    }
  }, [navItems, activePage]);

  const sortedVehicles = useMemo(() => sortVehiclesByPriority(vehicles), [vehicles]);
  const primaryCorridor = corridors[0];
  const nodeStatesMap = useMemo(() => {
    const map: Record<string, SignalNodeRecord> = {};
    signals.forEach((s) => {
      map[s.node_id] = s;
    });
    return map;
  }, [signals]);

  const avgHeatScore = useMemo(() => {
    if (signals.length === 0) return 0.35;
    const all = signals.flatMap((s) => s.lane_densities ?? [35]);
    return all.reduce((a, b) => a + b, 0) / (all.length * 100);
  }, [signals]);

  const statusText =
    backendMode === 'firebase'
      ? t.statusOnlineFirebase
      : backendMode === 'legacy_ws'
      ? t.statusLegacyWs
      : t.statusLocalDemo;

  return (
    <div className="min-h-screen min-w-0 flex flex-col">
      {/* Row 1: Clean WunderUI Top Navigation Bar (Dark-First + Smooth Light Mode) */}
      <header className="sticky top-0 z-30 w-full min-w-0 bg-white/95 dark:bg-[#0b1222]/95 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/90">
        <div className="max-w-7xl min-w-0 mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Brand Logo (Left) */}
          <div className="flex items-center gap-2.5 shrink-0">
            <img
              src={`${import.meta.env.BASE_URL}intellicross-logo.png`}
              alt="IntelliCross logo"
              className="w-10 h-10 rounded-xl object-cover shadow-md shadow-sky-500/20 ring-1 ring-slate-200/80 dark:ring-white/15 shrink-0"
            />
            <div className="leading-tight">
              <span className="block text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
                {t.appName}
              </span>
              <span className="hidden sm:block text-[10px] font-semibold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                Emergency Routing
              </span>
            </div>
          </div>

          {/* Primary Navigation (Center — clean WunderUI pills, Icon + Text always) */}
          <nav
            aria-label="Main navigation"
            className="hidden lg:flex items-center gap-1 overflow-x-auto"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activePage === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setActivePage(item.key)}
                  className={`touch-target inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-sm transition-colors whitespace-nowrap border ${
                    active
                      ? 'bg-indigo-50 dark:bg-indigo-500/15 border-indigo-200 dark:border-indigo-500/35 text-indigo-700 dark:text-indigo-200 font-semibold'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/70 font-medium'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Controls: Help, Theme Toggle, Role Profile Chip */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              aria-label={t.help}
              className="touch-target inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <HelpCircle className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span className="hidden sm:inline">{t.help}</span>
            </button>

            <button
              type="button"
              onClick={() => setPrefs((p) => ({ ...p, theme: p.theme === 'dark' ? 'light' : 'dark' }))}
              aria-label="Toggle dark or light theme"
              className="touch-target w-11 h-11 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 flex items-center justify-center hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {prefs.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setRolePickerOpen(true)}
              className="touch-target inline-flex items-center gap-2.5 pl-1.5 pr-3 py-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <span className="w-9 h-9 rounded-full bg-indigo-100 dark:bg-indigo-500/25 text-indigo-700 dark:text-indigo-300 font-bold text-xs flex items-center justify-center">
                {roleMeta.initials}
              </span>
              <span className="text-left hidden sm:block leading-tight">
                <span className="block text-xs font-bold text-slate-900 dark:text-white">
                  {roleMeta.name}
                </span>
                <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                  {roleMeta.subtitle}
                </span>
              </span>
            </button>
          </div>
        </div>

        {/* Mobile / Tablet Scrollable Navigation Strip */}
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden w-full min-w-0 px-4 pb-2.5 flex items-center gap-1.5 overflow-x-auto border-t border-slate-100 dark:border-slate-800/80 pt-2"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activePage === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setActivePage(item.key)}
                className={`touch-target inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 dark:bg-indigo-600 text-white font-semibold'
                    : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 font-medium'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content Container (Calm spacing, zero crowding) */}
      <main className="flex-1 min-w-0 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Row 2: WunderUI Calm Greeting + Always-Visible Panic-Proof Emergency Actions */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Hello, {roleMeta.name}
            </h1>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex min-w-0 max-w-full items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                {t.prototypeBanner}
              </span>
              <span className="hidden sm:inline text-slate-300 dark:text-slate-700">•</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className={`w-2 h-2 rounded-full ${
                    backendMode === 'firebase' ? 'bg-emerald-500' : 'bg-indigo-500'
                  }`}
                />
                {statusText}
              </span>
              <span className="inline-flex items-center gap-1.5" role="status" aria-live="polite">
                <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-emerald-500' : 'bg-red-500'}`} />
                {isOnline ? 'Online' : 'Offline'}
              </span>
              <span className="inline-flex items-center gap-1.5" role="status" aria-live="polite">
                <span className={`w-2 h-2 rounded-full ${firestoreStatus === 'online' ? 'bg-emerald-500' : firestoreStatus === 'offline' ? 'bg-red-500' : 'bg-amber-500'}`} />
                {firestoreStatus === 'local'
                  ? 'Local demo data'
                  : firestoreStatus === 'online'
                  ? 'Firestore connected'
                  : firestoreStatus === 'offline'
                  ? 'Firestore offline; reconnecting'
                  : 'Connecting to Firestore'}
              </span>
              <span className="inline-flex items-center gap-1.5" role="status" aria-live="polite">
                <span className={`w-2 h-2 rounded-full ${modelState.loaded ? 'bg-emerald-500' : modelState.loading ? 'bg-amber-500' : 'bg-amber-500'}`} />
                {modelState.loading
                  ? `Loading model${modelState.progress === null ? '' : ` ${modelState.progress}%`}`
                  : modelState.loaded
                  ? `Model ${modelState.version} loaded (${modelState.provider})`
                  : 'Demo mode (model missing)'}
              </span>
              {!browserCapabilities.wasmThreads && (
                <span className="text-amber-700 dark:text-amber-300">Single-thread WASM fallback may run slower.</span>
              )}
              {!isOnline && (
                <span className="inline-flex items-center gap-2 text-red-700 dark:text-red-300">
                  Cloud sync and map services may be unavailable.
                  <button type="button" className="underline" onClick={() => window.location.reload()}>
                    Retry
                  </button>
                </span>
              )}
              {isOnline && slowNetwork && (
                <span className="inline-flex items-center gap-2 text-amber-700 dark:text-amber-300">
                  Slow network detected. Model and map loading may take longer.
                  <button type="button" className="underline" onClick={() => window.location.reload()}>
                    Retry
                  </button>
                </span>
              )}
              <details className="basis-full min-w-0 max-w-full text-xs">
                <summary>Browser compatibility</summary>
                <ul className="flex w-full min-w-0 max-w-full flex-wrap gap-x-3 gap-y-1 pt-1">
                  <li className="min-w-0 max-w-full">Camera: {browserCapabilities.camera ? 'supported' : 'unavailable; use HTTPS and allow access'}</li>
                  <li className="min-w-0 max-w-full">Microphone: {browserCapabilities.microphone ? 'supported' : 'unavailable; use HTTPS and allow access'}</li>
                  <li className="min-w-0 max-w-full">Web Audio: {browserCapabilities.audio ? 'supported' : 'unavailable'}</li>
                  <li className="min-w-0 max-w-full">WebAssembly: {browserCapabilities.webAssembly ? 'supported' : 'unavailable'}</li>
                  <li className="min-w-0 max-w-full">WASM threads: {browserCapabilities.wasmThreads ? 'available' : 'unavailable; single-thread inference may be slower'}</li>
                  <li className="min-w-0 max-w-full">WebGL: {browserCapabilities.webgl ? 'supported' : 'unavailable'}</li>
                  <li className="min-w-0 max-w-full">WebGPU: {browserCapabilities.webgpu ? 'available' : 'not available; CPU/WASM fallback will be used'}</li>
                  {!browserCapabilities.camera || !browserCapabilities.microphone || !browserCapabilities.webAssembly ? (
                    <li className="min-w-0 max-w-full">Your browser may not support all IntelliCross features. Try a current version of Chrome, Edge, Firefox, or Safari over HTTPS.</li>
                  ) : null}
                </ul>
              </details>
            </div>
          </div>

          {/* Right Quick Action Pills (Always in the exact same calm spot on every screen!) */}
          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href="tel:108"
              className="touch-target inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 text-white font-semibold text-sm hover:bg-red-500 shadow-sm transition-colors"
            >
              <PhoneCall className="w-4 h-4" />
              <span>{t.call108}</span>
            </a>
            <a
              href="tel:112"
              className="touch-target inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-sm shadow-sm transition-colors"
            >
              <PhoneCall className="w-4 h-4" />
              <span>{t.call112}</span>
            </a>
            {(role === 'operator' || role === 'admin') && (
              <button
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, simpleMode: !p.simpleMode }))}
                className="touch-target inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold text-xs sm:text-sm hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <SlidersHorizontal className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
                <span>{prefs.simpleMode ? t.simpleMode : t.detailedMode}</span>
              </button>
            )}
          </div>
        </div>

        {/* Active Page Body */}
        <PageErrorBoundary key={activePage}>
        <>
        {activePage === 'dashboard' && (role === 'operator' || role === 'admin') && (
          <div className="space-y-6">
            <OperatorOperationsPanel
              role={role}
              vehicles={sortedVehicles}
              hospitals={hospitals}
              signals={signals}
              alerts={alerts}
              incidents={incidents}
              nodeStatesMap={nodeStatesMap}
              telemetry={telemetry}
              primaryCorridor={primaryCorridor}
              avgHeatScore={avgHeatScore}
              theme={prefs.theme}
            />

            {!prefs.simpleMode && telemetry && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pt-2">
                <ActionDashboard
                  routing={telemetry.routing}
                  evState={telemetry.ev_state}
                  greenWave={telemetry.green_wave}
                  nodeStates={nodeStatesMap}
                  corridorData={telemetry.corridor}
                />
                <CorridorTracker
                  corridorData={telemetry.corridor}
                  evState={telemetry.ev_state}
                  greenWave={telemetry.green_wave}
                  nodeStates={nodeStatesMap}
                />
              </div>
            )}
          </div>
        )}

        {activePage === 'detect' && (role === 'operator' || role === 'admin') && (
          <DetectPage
            role={role}
            activeModel={activeModel}
            onDetectionResult={handleDetectionResult}
        onModelStatusChange={handleModelStatusChange}
            t={translateKey}
          />
        )}

        {activePage === 'sound' && (role === 'operator' || role === 'admin') && (
          <SoundDetectorPage onSirenUpdate={handleSirenUpdate} t={translateKey} />
        )}

        {activePage === 'driver' && role === 'driver' && (() => {
          // Strictly isolate ONLY this driver's own vehicle and assigned hospital name/coords (NO bed counts, NO fleet!)
          const ownVehicle =
            sortedVehicles.find((v) => v.id === selectedDriverVehicleId) ??
            sortedVehicles[0] ??
            null;
          const rawHosp = hospitals.find((h) => h.id === ownVehicle?.assignedHospitalId) ?? null;
          const sanitizedHospital = rawHosp
            ? {
                id: rawHosp.id,
                name: rawHosp.name,
                address: rawHosp.address,
                latitude: rawHosp.latitude,
                longitude: rawHosp.longitude,
                phone: rawHosp.phone,
              }
            : null;
          return (
            <DriverViewPage
              vehicle={ownVehicle}
              assignedHospital={sanitizedHospital}
              signals={signals}
              theme={prefs.theme}
            />
          );
        })()}

        {activePage === 'hospital' && role === 'hospital' && (() => {
          // Strictly isolate ONLY this hospital's own record & incoming vehicles routed to it
          const ownHospital =
            hospitals.find((h) => h.id === selectedHospitalId) ?? hospitals[0] ?? null;
          const incomingOnly = ownHospital
            ? sortedVehicles.filter((v) => v.assignedHospitalId === ownHospital.id)
            : [];
          const ownIncidents = ownHospital
            ? incidents.filter((i) => i.hospitalId === ownHospital.id)
            : [];
          return (
            <HospitalViewPage
              hospital={ownHospital}
              incomingVehicles={incomingOnly}
              incidents={ownIncidents}
            />
          );
        })()}

        {activePage === 'dataStudio' && role === 'admin' && (
          <DataStudioPage
            datasets={datasets}
            images={trainingImages}
            labels={labels}
            audioClips={audioClips}
            feedback={feedback}
            detections={detections}
            classes={classes}
            reviewerName={`Admin (${userUid.slice(0, 6)})`}
          />
        )}

        {activePage === 'modelManager' && role === 'admin' && (
          <ModelManagerPage models={models} evaluations={evaluations} />
        )}

        {activePage === 'settings' && (
          <HelpSettingsPage
            language={prefs.language}
            onChangeLanguage={(language) => setPrefs((p) => ({ ...p, language }))}
            textSize={prefs.textSize}
            onChangeTextSize={(textSize) => setPrefs((p) => ({ ...p, textSize }))}
            voiceHelp={prefs.voiceHelp}
            onToggleVoiceHelp={(voiceHelp) => setPrefs((p) => ({ ...p, voiceHelp }))}
            theme={prefs.theme}
            onToggleTheme={(theme) => setPrefs((p) => ({ ...p, theme }))}
            reduceMotion={prefs.reduceMotion}
            onToggleReduceMotion={(reduceMotion) => setPrefs((p) => ({ ...p, reduceMotion }))}
            simpleMode={prefs.simpleMode}
            onToggleSimpleMode={(simpleMode) => setPrefs((p) => ({ ...p, simpleMode }))}
            role={role}
            onOpenRolePicker={() => setRolePickerOpen(true)}
          />
        )}
        </>
        </PageErrorBoundary>
      </main>

      <RolePickerModal
        open={rolePickerOpen}
        currentRole={prefs.role}
        onSelectRole={handleSelectRole}
        onClose={prefs.role ? () => setRolePickerOpen(false) : undefined}
      />

      <HelpDrawer
        open={helpOpen}
        onClose={() => setHelpOpen(false)}
        pageKey={activePage}
        language={prefs.language}
      />
    </div>
  );
}
