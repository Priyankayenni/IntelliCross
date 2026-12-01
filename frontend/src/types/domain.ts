/**
 * IntelliCross Domain & Firestore Schema Types
 * ============================================
 * Covers all 17 Firestore collections + classRegistry + legacy telemetry payloads
 * so existing UI components remain compatible without breaking changes.
 */

export type UserRole = 'operator' | 'driver' | 'hospital' | 'admin';
export type AppLanguage = 'en' | 'te' | 'hi';
export type SignalState = 'RED' | 'YELLOW' | 'GREEN' | 'FLASHING_AMBER';
export type ConfidenceTier = 'high' | 'medium' | 'low';
export type EmergencyVehicleType = 'ambulance' | 'fire_truck' | 'police' | 'other_emergency';
export type MedicalNeed = 'trauma' | 'cardiac' | 'burn' | 'general_emergency' | 'pediatric';
export type ConditionTag = 'far' | 'blurry' | 'night' | 'rain' | 'hidden';
export type DatasetSplit = 'train' | 'val' | 'test';
export type PitchTrend = 'rising' | 'falling' | 'flat';

export type VehicleClassKey =
  | 'car'
  | 'bus'
  | 'truck'
  | 'motorcycle'
  | 'autorickshaw'
  | 'person'
  | 'animal'
  | 'emergency'
  | 'ambulance'
  | 'fire_truck'
  | 'police'
  | 'other_emergency';

export interface HospitalRecord {
  id: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  capacity: number;
  availableEmergencyBeds: number;
  emergency_available: boolean; // legacy alias kept for MapPanel compatibility
  hasED: boolean;
  specialties: MedicalNeed[];
  phone: string;
  distance_from_corridor_km: number;
  verified: boolean;
  updatedAt: string;
  updatedBy?: string;
}

export interface SignalNodeRecord {
  id: string;
  node_id: string; // legacy alias
  corridorId: string;
  name: string;
  latitude: number;
  longitude: number;
  distance_from_prev_m: number;
  signal_states: SignalState[];
  green_duration_sec: number;
  cycle_length_sec: number;
  offset_sec: number;
  lane_densities: number[];
  vehicle_composition: Record<string, number>;
  clearance_times?: number[];
  active_green_lane: number;
  conflictingLanePairs: [number, number][]; // lanes that must never be simultaneously green
  preemptedByVehicleId?: string | null;
  preemptionUntil?: number | null;
  simulatedOnly: true;
  is_active: boolean;
  last_update_ts: number;
}

export interface CorridorRecord {
  id: string;
  name: string;
  node_order: string[];
  length_m: number;
  activeVehicleIds: string[];
  updatedAt: string;
}

export interface ActiveVehicleRecord {
  id: string;
  callSign: string;
  vehicleType: EmergencyVehicleType | string;
  severity: 1 | 2 | 3 | 4 | 5; // 5 = most critical
  priorityScore: number;
  medicalNeed: MedicalNeed;
  status: 'active' | 'en_route' | 'arrived' | 'standby';
  latitude: number;
  longitude: number;
  speedKmph: number;
  lane: number;
  currentNodeId: string;
  distanceToNodeM: number;
  corridorId: string;
  assignedHospitalId: string | null;
  assignedHospitalName?: string | null;
  routeCoords: [number, number][];
  etaSec: number;
  distanceRemainingM: number;
  nextTurn: string;
  rerouteReason?: string | null;
  driverUid?: string | null;
  isSimulated: boolean;
  updatedAt: string;
}

export interface AlertRecord {
  id: string;
  vehicleId?: string | null;
  type: 'emergency' | 'confirm_needed' | 'siren_warning' | 'reroute' | 'hospital_update';
  severity: 'critical' | 'warning' | 'info';
  confidenceTier: ConfidenceTier;
  title: string;
  plainReason: string;
  status: 'open' | 'confirmed' | 'dismissed' | 'resolved';
  source: 'camera' | 'siren' | 'combined' | 'routing' | 'simulator';
  createdAt: string;
  handledBy?: string | null;
}

export interface DetectionRecord {
  id: string;
  sessionId?: string;
  sourceType: 'image' | 'video' | 'camera' | 'stream';
  class_name: string;
  confidence: number;
  confidenceTier: ConfidenceTier;
  bbox: [number, number, number, number]; // [x1, y1, x2, y2] in pixels
  x?: number;
  y?: number;
  trackId: number;
  confirmedFrames: number;
  is_emergency: boolean;
  flashingLightsScore: number;
  textClueScore: number;
  plainReason: string;
  decisionAction: 'auto_alert_and_route' | 'operator_confirm' | 'siren_warning_only' | 'log_for_review';
  modelVersion: string;
  isDemoMode: boolean;
  location?: string;
  timestamp: string;
  feedbackId?: string | null;
}

export interface IncidentTimelineEntry {
  at: string;
  actorRole: UserRole | 'system';
  event: string;
  detail: string;
}

export interface IncidentRecord {
  id: string;
  vehicleId: string;
  hospitalId?: string | null;
  title: string;
  status: 'active' | 'resolved';
  timeline: IncidentTimelineEntry[];
  createdAt: string;
  resolvedAt?: string | null;
}

export interface ContactLogRecord {
  id: string;
  action: 'call_108' | 'call_112' | 'hospital_notify';
  role: UserRole;
  vehicleId?: string | null;
  hospitalId?: string | null;
  notes: string;
  createdAt: string;
}

export interface UserProfileRecord {
  uid: string;
  role: UserRole;
  assignedVehicleId?: string | null;
  assignedHospitalId?: string | null;
  language: AppLanguage;
  textSize: 'normal' | 'large' | 'xlarge';
  simpleMode: boolean;
  reduceMotion: boolean;
  darkMode: boolean;
  voiceHelpEnabled: boolean;
  updatedAt: string;
}

export interface ClassRegistryRecord {
  id: string;
  classIndex: number;
  key: string;
  displayName: { en: string; te: string; hi: string };
  isEmergency: boolean;
  defaultPriority: number;
  colorHex: string;
  active: boolean;
  createdAt: string;
}

export interface DatasetVersionRecord {
  id: string;
  version: string;
  name: string;
  description: string;
  frozenTestGroupIds: string[];
  splitRule: 'source_group';
  classCounts: Record<string, number>;
  conditionCounts: Record<ConditionTag, number>;
  totalImages: number;
  licenceSummary: string;
  createdAt: string;
  createdBy: string;
}

export interface BoundingBoxLabel {
  id: string;
  imageId: string;
  datasetId: string;
  classId: number;
  className: string;
  bboxNorm: [number, number, number, number]; // [cx, cy, w, h] normalized 0..1
  isPreLabel: boolean;
  preLabelConfidence?: number;
  tags: ConditionTag[];
  hardNegative: boolean;
  labelledBy: string;
  reviewedBy?: string | null;
  updatedAt: string;
}

export interface TrainingImageRecord {
  id: string;
  datasetId: string;
  filename: string;
  mediaUrl: string;
  storageProvider: 'cloudinary' | 'indexeddb' | 'external';
  sourceGroupId: string; // source video or location ID for leak-free splitting
  split: DatasetSplit;
  isFrozenTest: boolean;
  width: number;
  height: number;
  source: string;
  place: string;
  capturedAt: string;
  weather: 'clear' | 'rain' | 'fog' | 'night' | 'glare' | 'unknown';
  cameraType: 'phone' | 'cctv' | 'dashcam' | 'webcam' | 'imported';
  licenceOrConsent: string;
  facesBlurred: boolean;
  platesBlurred: boolean;
  pHash: string;
  reviewStatus: 'pending' | 'labelled' | 'reviewed' | 'rejected';
  hardNegative: boolean;
  tags: ConditionTag[];
  labelledBy?: string | null;
  reviewedBy?: string | null;
  createdAt: string;
}

export interface AudioClipRecord {
  id: string;
  clipUrl?: string | null; // ONLY populated when consentGranted === true
  storageProvider?: 'cloudinary' | 'indexeddb' | 'none';
  consentGranted: boolean;
  durationSec: number;
  sampleRate: number;
  peakFreqHz: number;
  bandMatchScore: number;
  soundModelScore: number;
  pitchTrend: PitchTrend;
  label: 'siren_ambulance' | 'siren_fire' | 'siren_police' | 'non_siren' | 'unlabelled';
  place: string;
  weather: string;
  licenceOrConsent: string;
  createdAt: string;
  labelledBy: string;
}

export interface ModelVersionRecord {
  id: string;
  version: string;
  name: string;
  onnxUrl: string;
  datasetVersion: string;
  classes: string[];
  inputSize: number;
  status: 'candidate' | 'active' | 'previous' | 'archived';
  notes?: string;
  createdAt: string;
  promotedAt?: string | null;
  promotedBy?: string | null;
}

export interface ConditionRecallMetrics {
  close: number;
  medium: number;
  far: number;
  light_blur: number;
  heavy_blur: number;
  night: number;
  rain_fog: number;
  hidden: number;
}

export interface ModelEvaluationRecord {
  id: string;
  modelId: string;
  datasetVersion: string;
  isFrozenTest: boolean;
  isMeasured: boolean; // false if placeholder/unmeasured
  overall: {
    precision: number;
    recall: number;
    mAP50: number;
    mAP50_95: number;
    falseAlarmsPerHour: number;
  };
  perClass: Record<string, { precision: number; recall: number; mAP50: number }>;
  perCondition: ConditionRecallMetrics;
  confusionMatrix: { labels: string[]; matrix: number[][] };
  evaluatedAt: string;
}

export interface FeedbackRecord {
  id: string;
  detectionId: string;
  wasCorrect: boolean;
  correctedClass?: string | null;
  notes?: string;
  role: UserRole;
  queuedForReview: boolean;
  createdAt: string;
}

// Legacy telemetry shape preserved so existing dashboard components continue working seamlessly
export interface GreenWaveSchedulePayload {
  ev_node_id: string;
  ev_lane: number;
  ev_speed_kmph: number;
  ev_distance_to_node_m: number;
  node_schedules: Record<string, { trigger_at_sec: number; hold_sec: number }>;
  wave_speed_kmph: number;
  total_corridor_clearance_sec: number;
  confidence: number;
  computed_at: number;
}

export interface TelemetryPayload {
  timestamp: string;
  vision_mode: 'mock' | 'live' | 'error';
  vision_healthy: boolean;
  corridor: {
    name: string;
    length_m: number;
    node_order: string[];
  };
  ev_state: {
    active: boolean;
    node_id: string | null;
    lane: number;
    speed_kmph: number;
    distance_to_node_m: number;
    position_ratio: number | null;
    mock_mode: boolean;
  };
  green_wave: GreenWaveSchedulePayload | null;
  nodes: Record<string, SignalNodeRecord>;
  detections: Array<{
    class_name: string;
    confidence: number;
    bbox?: [number, number, number, number];
    x?: number;
    y?: number;
    is_emergency?: boolean;
  }>;
  routing: {
    lane_densities: number[];
    recommended_direction: 'Left' | 'Straight' | 'Right';
    recommended_speed_kmph: number;
    emergency_detected: boolean;
    emergency_lane: number | null;
  };
}
