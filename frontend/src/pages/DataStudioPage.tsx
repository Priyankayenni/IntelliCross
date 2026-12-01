import React, { useMemo, useRef, useState } from 'react';
import {
  Database,
  Upload,
  Tag,
  CheckSquare,
  Download,
  PlusCircle,
  ShieldCheck,
  AlertCircle,
  Lock,
  Sparkles,
  FileUp,
  Trash2,
} from 'lucide-react';
import {
  applyPrivacyBlurToCanvas,
  assignLeakFreeSplit,
  computeDatasetGaps,
  computePerceptualHash,
  exportYoloDatasetZip,
  extractVideoFramesDedup,
  isNearDuplicateHash,
} from '../lib/dataStudioUtils';
import { sharedVisionEngine } from '../lib/visionOnnx';
import { uploadMediaFile, isCloudinaryConfigured } from '../services/mediaStorage';
import { removeDocument, upsertDocument } from '../services/trafficService';
import type {
  AudioClipRecord,
  BoundingBoxLabel,
  ClassRegistryRecord,
  ConditionTag,
  DatasetVersionRecord,
  DetectionRecord,
  FeedbackRecord,
  TrainingImageRecord,
} from '../types/domain';

interface DataStudioPageProps {
  datasets: DatasetVersionRecord[];
  images: TrainingImageRecord[];
  labels: BoundingBoxLabel[];
  audioClips: AudioClipRecord[];
  feedback: FeedbackRecord[];
  detections: DetectionRecord[];
  classes: ClassRegistryRecord[];
  reviewerName?: string;
}

type StudioStep = 'add' | 'label' | 'review' | 'export';

const ALL_TAGS: ConditionTag[] = ['far', 'blurry', 'night', 'rain', 'hidden'];

export default function DataStudioPage({
  datasets,
  images,
  labels,
  audioClips,
  feedback,
  detections,
  classes,
  reviewerName = 'Admin',
}: DataStudioPageProps) {
  const [step, setStep] = useState<StudioStep>('add');
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Step 1 (Add) metadata form
  const [sourceGroupId, setSourceGroupId] = useState('loc-connaught-place-cam1');
  const [sourceName, setSourceName] = useState('Phone Field Capture');
  const [place, setPlace] = useState('Connaught Place, New Delhi');
  const [weather, setWeather] = useState<TrainingImageRecord['weather']>('clear');
  const [cameraType, setCameraType] = useState<TrainingImageRecord['cameraType']>('phone');
  const [licenceOrConsent, setLicenceOrConsent] = useState('Self-recorded with consent / CC-BY-4.0');
  const [blurFaces, setBlurFaces] = useState(true);
  const [blurPlates, setBlurPlates] = useState(true);
  const [markHardNegative, setMarkHardNegative] = useState(false);
  const [freezeAsTest, setFreezeAsTest] = useState(false);
  const [preLabelOnAdd, setPreLabelOnAdd] = useState(true);

  // Step 2 (Label) canvas state
  const [selectedImageId, setSelectedImageId] = useState<string>(images[0]?.id ?? '');
  const [activeClassKey, setActiveClassKey] = useState<string>(classes[0]?.key ?? 'ambulance');
  const [drawStart, setDrawStart] = useState<{ x: number; y: number } | null>(null);
  const [draftBox, setDraftBox] = useState<[number, number, number, number] | null>(null);
  const [labellerName, setLabellerName] = useState(reviewerName);
  const imgContainerRef = useRef<HTMLDivElement | null>(null);

  // Dynamic vehicle class form (add without code changes!)
  const [newClassEn, setNewClassEn] = useState('');
  const [newClassTe, setNewClassTe] = useState('');
  const [newClassHi, setNewClassHi] = useState('');
  const [newClassEmergency, setNewClassEmergency] = useState(true);

  // Dataset version name for export
  const [newVersionTag, setNewVersionTag] = useState(`v0.${datasets.length + 1}.0`);

  const activeDataset = datasets[0];
  const activeImage = images.find((i) => i.id === selectedImageId) ?? images[0] ?? null;
  const activeImageLabels = useMemo(
    () => labels.filter((l) => l.imageId === activeImage?.id),
    [labels, activeImage?.id]
  );

  const gaps = useMemo(
    () => computeDatasetGaps(images, labels, classes),
    [images, labels, classes]
  );

  // Review queue: detections flagged wrong in feedback OR low confidence
  const reviewQueue = useMemo(() => {
    const wrongIds = new Set(feedback.filter((f) => !f.wasCorrect).map((f) => f.detectionId));
    return detections.filter((d) => wrongIds.has(d.id) || d.confidenceTier === 'low');
  }, [detections, feedback]);

  const handleUploadImagesOrVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;

    setNotice(null);
    setBusyMsg('Processing files (checking near-duplicates and privacy blur)...');
    const existingHashes = images.map((i) => i.pHash).filter(Boolean);
    const frozenGroups = [
      ...(activeDataset?.frozenTestGroupIds ?? []),
      ...(freezeAsTest ? [sourceGroupId] : []),
    ];

    let addedCount = 0;
    let dupCount = 0;

    for (const file of files) {
      if (file.type.startsWith('video/')) {
        setBusyMsg(`Cutting frames from ${file.name} and removing near-duplicates...`);
        const frames = await extractVideoFramesDedup(file, {
          maxFrames: 10,
          intervalSec: 1.5,
          existingHashes,
        });
        for (const fr of frames) {
          existingHashes.push(fr.pHash);
          const { split, isFrozenTest } = assignLeakFreeSplit(sourceGroupId, frozenGroups);
          const stored = await uploadMediaFile(fr.blob, `${file.name}_f${fr.frameIndex}.jpg`, 'image');
          const rec: TrainingImageRecord = {
            id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            datasetId: activeDataset?.id ?? 'ds-v0-starter',
            filename: `${file.name.replace(/\.[^.]+$/, '')}_f${fr.frameIndex}.jpg`,
            mediaUrl: stored.url,
            storageProvider: stored.provider,
            sourceGroupId,
            split,
            isFrozenTest: freezeAsTest || isFrozenTest,
            width: fr.width,
            height: fr.height,
            source: sourceName,
            place,
            capturedAt: new Date().toISOString(),
            weather,
            cameraType,
            licenceOrConsent,
            facesBlurred: blurFaces,
            platesBlurred: blurPlates,
            pHash: fr.pHash,
            reviewStatus: markHardNegative ? 'labelled' : 'pending',
            hardNegative: markHardNegative,
            tags: weather === 'night' ? ['night'] : weather === 'rain' ? ['rain'] : [],
            labelledBy: markHardNegative ? labellerName : null,
            reviewedBy: null,
            createdAt: new Date().toISOString(),
          };
          await upsertDocument('images', rec);
          addedCount++;
        }
      } else if (file.type.startsWith('image/')) {
        const img = new Image();
        const objUrl = URL.createObjectURL(file);
        await new Promise<void>((resolve) => {
          img.onload = () => resolve();
          img.onerror = () => resolve();
          img.src = objUrl;
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || 640;
        canvas.height = img.naturalHeight || 480;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const pHash = computePerceptualHash(canvas);
          if (isNearDuplicateHash(pHash, existingHashes, 5)) {
            dupCount++;
            URL.revokeObjectURL(objUrl);
            continue;
          }
          existingHashes.push(pHash);

          const processedCanvas =
            blurFaces || blurPlates
              ? applyPrivacyBlurToCanvas(canvas, { blurFaces, blurPlates })
              : canvas;

          const blob = await new Promise<Blob | null>((resolve) =>
            processedCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.9)
          );
          if (blob) {
            const stored = await uploadMediaFile(blob, file.name, 'image');
            const { split, isFrozenTest } = assignLeakFreeSplit(sourceGroupId, frozenGroups);
            const imgId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const rec: TrainingImageRecord = {
              id: imgId,
              datasetId: activeDataset?.id ?? 'ds-v0-starter',
              filename: file.name,
              mediaUrl: stored.url,
              storageProvider: stored.provider,
              sourceGroupId,
              split,
              isFrozenTest: freezeAsTest || isFrozenTest,
              width: processedCanvas.width,
              height: processedCanvas.height,
              source: sourceName,
              place,
              capturedAt: new Date().toISOString(),
              weather,
              cameraType,
              licenceOrConsent,
              facesBlurred: blurFaces,
              platesBlurred: blurPlates,
              pHash,
              reviewStatus: markHardNegative ? 'labelled' : 'pending',
              hardNegative: markHardNegative,
              tags: weather === 'night' ? ['night'] : weather === 'rain' ? ['rain'] : [],
              labelledBy: markHardNegative ? labellerName : null,
              reviewedBy: null,
              createdAt: new Date().toISOString(),
            };
            await upsertDocument('images', rec);

            // Optional model pre-labelling (only when not a hard negative)
            if (preLabelOnAdd && !markHardNegative) {
              const pre = await sharedVisionEngine.detectCanvas(processedCanvas, {
                sourceType: 'image',
              });
              for (const det of pre.detections) {
                const [x1, y1, x2, y2] = det.bbox;
                const cx = (x1 + x2) / 2 / processedCanvas.width;
                const cy = (y1 + y2) / 2 / processedCanvas.height;
                const bw = (x2 - x1) / processedCanvas.width;
                const bh = (y2 - y1) / processedCanvas.height;
                const clsObj = classes.find((c) => c.key === det.class_name) ?? classes[0];
                const lbl: BoundingBoxLabel = {
                  id: `lbl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  imageId: imgId,
                  datasetId: rec.datasetId,
                  classId: clsObj?.classIndex ?? 0,
                  className: det.class_name,
                  bboxNorm: [cx, cy, bw, bh],
                  isPreLabel: true,
                  preLabelConfidence: det.confidence,
                  tags: rec.tags,
                  hardNegative: false,
                  labelledBy: 'pre-label-model',
                  reviewedBy: null,
                  updatedAt: new Date().toISOString(),
                };
                await upsertDocument('labels', lbl);
              }
            }

            if (!selectedImageId) setSelectedImageId(imgId);
            addedCount++;
          }
        }
        URL.revokeObjectURL(objUrl);
      }
    }

    setBusyMsg(null);
    setNotice(
      `Added ${addedCount} unique image(s) under source group "${sourceGroupId}".${
        dupCount > 0 ? ` Skipped ${dupCount} near-duplicate(s).` : ''
      }`
    );
    if (addedCount > 0) setStep('label');
  };

  // Interactive box drawing in Step 2 (Label)
  const getRelativePointer = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = imgContainerRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const pt = getRelativePointer(e);
    setDrawStart(pt);
    setDraftBox([pt.x, pt.y, 0, 0]);
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!drawStart) return;
    const pt = getRelativePointer(e);
    const x1 = Math.min(drawStart.x, pt.x);
    const y1 = Math.min(drawStart.y, pt.y);
    const w = Math.abs(pt.x - drawStart.x);
    const h = Math.abs(pt.y - drawStart.y);
    setDraftBox([x1 + w / 2, y1 + h / 2, w, h]);
  };

  const handlePointerUp = async () => {
    if (!drawStart || !draftBox || !activeImage) {
      setDrawStart(null);
      setDraftBox(null);
      return;
    }
    const [cx, cy, w, h] = draftBox;
    if (w > 0.02 && h > 0.02) {
      const clsObj = classes.find((c) => c.key === activeClassKey) ?? classes[0];
      const lbl: BoundingBoxLabel = {
        id: `lbl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        imageId: activeImage.id,
        datasetId: activeImage.datasetId,
        classId: clsObj?.classIndex ?? 0,
        className: activeClassKey,
        bboxNorm: [cx, cy, w, h],
        isPreLabel: false,
        tags: activeImage.tags ?? [],
        hardNegative: false,
        labelledBy: labellerName || 'Admin',
        reviewedBy: null,
        updatedAt: new Date().toISOString(),
      };
      await upsertDocument('labels', lbl);
      await upsertDocument('images', {
        ...activeImage,
        hardNegative: false,
        reviewStatus: 'labelled',
        labelledBy: labellerName || 'Admin',
      });
    }
    setDrawStart(null);
    setDraftBox(null);
  };

  const toggleImageTag = async (tag: ConditionTag) => {
    if (!activeImage) return;
    const exists = activeImage.tags.includes(tag);
    const nextTags = exists
      ? activeImage.tags.filter((t) => t !== tag)
      : [...activeImage.tags, tag];
    await upsertDocument('images', { ...activeImage, tags: nextTags });
  };

  const handleApproveReview = async (img: TrainingImageRecord) => {
    await upsertDocument('images', {
      ...img,
      reviewStatus: 'reviewed',
      reviewedBy: labellerName || 'Admin',
    });
  };

  const handleAddVehicleClass = async (e: React.FormEvent) => {
    e.preventDefault();
    const key = newClassEn
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_');
    if (!key) return;
    const nextIdx = classes.reduce((m, c) => Math.max(m, c.classIndex), -1) + 1;
    const newCls: ClassRegistryRecord = {
      id: `cls-${key}`,
      classIndex: nextIdx,
      key,
      displayName: {
        en: newClassEn.trim(),
        te: newClassTe.trim() || newClassEn.trim(),
        hi: newClassHi.trim() || newClassEn.trim(),
      },
      isEmergency: newClassEmergency,
      defaultPriority: newClassEmergency ? 80 : 10,
      colorHex: '#a855f7',
      active: true,
      createdAt: new Date().toISOString(),
    };
    await upsertDocument('classRegistry', newCls);
    setNewClassEn('');
    setNewClassTe('');
    setNewClassHi('');
    setNotice(`Added new vehicle class "${newCls.displayName.en}" without code changes.`);
  };

  const handleExportYolo = async () => {
    setBusyMsg('Building YOLO ZIP export with data.yaml and frozen test split...');
    const versionRec: DatasetVersionRecord = {
      id: `ds-${Date.now()}`,
      version: newVersionTag,
      name: `IntelliCross Dataset ${newVersionTag}`,
      description: `Leak-free source-group split with ${images.length} images (${gaps.frozenTestCount} frozen test).`,
      frozenTestGroupIds: Array.from(
        new Set(images.filter((i) => i.isFrozenTest).map((i) => i.sourceGroupId))
      ),
      splitRule: 'source_group',
      classCounts: gaps.classCounts,
      conditionCounts: gaps.conditionCounts,
      totalImages: images.length,
      licenceSummary: 'See metadata_audit.json inside ZIP. Ultralytics YOLO is AGPL-3.0.',
      createdAt: new Date().toISOString(),
      createdBy: labellerName || 'Admin',
    };
    await upsertDocument('datasets', versionRec);

    const blob = await exportYoloDatasetZip(newVersionTag, images, labels, classes);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `intellicross-yolo-${newVersionTag}.zip`;
    a.click();
    URL.revokeObjectURL(url);
    setBusyMsg(null);
    setNotice(`Exported ${newVersionTag} YOLO ZIP with data.yaml and audit manifest.`);
  };

  const handleImportManifest = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const importedImages = Array.isArray(parsed.images) ? parsed.images : [];
      for (const item of importedImages) {
        const rec: TrainingImageRecord = {
          id: item.id || `imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          datasetId: activeDataset?.id ?? 'ds-v0-starter',
          filename: item.filename || 'imported.jpg',
          mediaUrl: item.mediaUrl || '',
          storageProvider: 'external',
          sourceGroupId: item.sourceGroupId || 'imported-dataset',
          split: item.split || 'train',
          isFrozenTest: Boolean(item.isFrozenTest),
          width: item.width || 640,
          height: item.height || 480,
          source: item.source || 'Imported Dataset',
          place: item.place || 'Unknown',
          capturedAt: item.capturedAt || new Date().toISOString(),
          weather: item.weather || 'unknown',
          cameraType: item.cameraType || 'imported',
          licenceOrConsent: item.licenceOrConsent || 'Verify licence before training',
          facesBlurred: Boolean(item.facesBlurred),
          platesBlurred: Boolean(item.platesBlurred),
          pHash: item.pHash || '',
          reviewStatus: 'pending',
          hardNegative: Boolean(item.hardNegative),
          tags: Array.isArray(item.tags) ? item.tags : [],
          labelledBy: item.labelledBy || null,
          reviewedBy: item.reviewedBy || null,
          createdAt: new Date().toISOString(),
        };
        await upsertDocument('images', rec);
      }
      setNotice(`Imported ${importedImages.length} dataset record(s) from ${file.name}.`);
    } catch {
      setNotice('Could not parse import file. Upload a metadata_audit.json exported from Data Studio.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Big Stepper (Add -> Label -> Review -> Export) */}
      <div className="glass rounded-3xl p-4 sm:p-6 space-y-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-white flex items-center gap-2">
              <Database className="w-6 h-6 text-sky-400" />
              <span>Data Studio (Admin Only)</span>
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Add newest emergency vehicle images/videos, label boxes, review mistakes, and export leak-free YOLO datasets.
            </p>
          </div>
          <div className="text-xs font-mono px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-slate-300">
            Media Storage: {isCloudinaryConfigured() ? 'Cloudinary Free Tier' : 'Local IndexedDB (Zero Blaze Cost)'}
          </div>
        </div>

        {/* Big Ordered Steps */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {(
            [
              { id: 'add', num: '1', label: 'Add Data', icon: Upload },
              { id: 'label', num: '2', label: 'Label Boxes', icon: Tag },
              { id: 'review', num: '3', label: `Review (${reviewQueue.length})`, icon: CheckSquare },
              { id: 'export', num: '4', label: 'Export & Classes', icon: Download },
            ] as const
          ).map((s) => {
            const Icon = s.icon;
            const active = step === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStep(s.id)}
                className={`touch-target flex items-center justify-center gap-2 px-4 py-3.5 rounded-2xl border font-bold text-sm transition-all ${
                  active
                    ? 'bg-sky-500 text-slate-950 border-sky-400 shadow-lg shadow-sky-500/20'
                    : 'bg-slate-900/70 text-slate-200 border-slate-700 hover:border-slate-500'
                }`}
              >
                <span
                  className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black ${
                    active ? 'bg-slate-950 text-sky-400' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {s.num}
                </span>
                <Icon className="w-4 h-4" />
                <span>{s.label}</span>
              </button>
            );
          })}
        </div>

        {busyMsg && (
          <div className="p-3 rounded-xl bg-sky-500/15 border border-sky-500/40 text-sky-200 text-sm">
            {busyMsg}
          </div>
        )}
        {notice && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-sm">
            {notice}
          </div>
        )}
      </div>

      {/* Gap Charts + "What to add next" Card (always visible at a glance) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass rounded-3xl p-5 space-y-4">
          <h3 className="font-bold text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <span>What to Add Next</span>
          </h3>
          <ul className="space-y-2 text-sm text-slate-200">
            {gaps.recommendations.map((rec, idx) => (
              <li key={idx} className="p-3 rounded-xl bg-slate-900/70 border border-slate-800 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>{rec}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-3 text-xs font-mono text-slate-400">
            <span>Total Images: {images.length}</span>
            <span>• Hard Negatives: {gaps.hardNegativeCount}</span>
            <span>• Frozen Test: {gaps.frozenTestCount}</span>
            <span>• Audio Clips: {audioClips.length}</span>
          </div>
        </div>

        <div className="glass rounded-3xl p-5 space-y-4">
          <h3 className="font-bold text-white">Dataset Coverage &amp; Condition Gaps</h3>
          <div className="grid grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <p className="text-slate-400 uppercase font-semibold">Boxes per Class</p>
              {Object.entries(gaps.classCounts).map(([cls, count]) => (
                <div key={cls} className="space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-200">{cls.replace('_', ' ')}</span>
                    <span className="font-mono text-sky-300">{count}</span>
                  </div>
                  <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-sky-500 rounded-full"
                      style={{ width: `${Math.min(100, (count / 50) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <p className="text-slate-400 uppercase font-semibold">Hard Conditions</p>
              {Object.entries(gaps.conditionCounts).map(([cond, count]) => (
                <div key={cond} className="space-y-1">
                  <div className="flex justify-between">
                    <span className="text-slate-200">{cond}</span>
                    <span className="font-mono text-amber-300">{count}</span>
                  </div>
                  <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-amber-500 rounded-full"
                      style={{ width: `${Math.min(100, (count / 20) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* STEP 1: ADD */}
      {step === 'add' && (
        <div className="glass rounded-3xl p-5 sm:p-6 space-y-5">
          <h3 className="text-xl font-bold text-white">Step 1: Add Images, Videos or Hard Negatives</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Source Video / Location Group ID (for leak-free split)</span>
              <input
                type="text"
                value={sourceGroupId}
                onChange={(e) => setSourceGroupId(e.target.value)}
                className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Place / Road Name</span>
              <input
                type="text"
                value={place}
                onChange={(e) => setPlace(e.target.value)}
                className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Source / Capture Origin</span>
              <input
                type="text"
                value={sourceName}
                onChange={(e) => setSourceName(e.target.value)}
                className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Weather</span>
              <select
                value={weather}
                onChange={(e) => setWeather(e.target.value as TrainingImageRecord['weather'])}
                className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
              >
                <option value="clear">Clear</option>
                <option value="rain">Rain</option>
                <option value="fog">Fog</option>
                <option value="night">Night</option>
                <option value="glare">Sun Glare</option>
                <option value="unknown">Unknown</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Camera Type</span>
              <select
                value={cameraType}
                onChange={(e) => setCameraType(e.target.value as TrainingImageRecord['cameraType'])}
                className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
              >
                <option value="phone">Phone Photo / Video</option>
                <option value="cctv">Road CCTV</option>
                <option value="dashcam">Dashcam</option>
                <option value="webcam">Laptop Webcam</option>
                <option value="imported">Open Dataset</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Licence or Consent Record (Required)</span>
              <input
                type="text"
                value={licenceOrConsent}
                onChange={(e) => setLicenceOrConsent(e.target.value)}
                className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-sm">
            <label className="touch-target flex items-center gap-2 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
              <input type="checkbox" checked={blurFaces} onChange={(e) => setBlurFaces(e.target.checked)} className="w-5 h-5 accent-sky-500" />
              <span>Blur Faces</span>
            </label>
            <label className="touch-target flex items-center gap-2 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
              <input type="checkbox" checked={blurPlates} onChange={(e) => setBlurPlates(e.target.checked)} className="w-5 h-5 accent-sky-500" />
              <span>Blur Plates</span>
            </label>
            <label className="touch-target flex items-center gap-2 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
              <input type="checkbox" checked={preLabelOnAdd} onChange={(e) => setPreLabelOnAdd(e.target.checked)} className="w-5 h-5 accent-sky-500" />
              <span>Pre-label Model</span>
            </label>
            <label className="touch-target flex items-center gap-2 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
              <input type="checkbox" checked={markHardNegative} onChange={(e) => setMarkHardNegative(e.target.checked)} className="w-5 h-5 accent-amber-500" />
              <span>Hard Negative</span>
            </label>
            <label className="touch-target flex items-center gap-2 p-3 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
              <input type="checkbox" checked={freezeAsTest} onChange={(e) => setFreezeAsTest(e.target.checked)} className="w-5 h-5 accent-emerald-500" />
              <span className="flex items-center gap-1"><Lock className="w-3.5 h-3.5" /> Frozen Test</span>
            </label>
          </div>

          <div className="flex flex-wrap gap-3">
            <label className="touch-target inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-sky-500 text-slate-950 font-bold cursor-pointer hover:bg-sky-400">
              <Upload className="w-5 h-5" />
              <span>Upload Photos or Videos (Auto Cut &amp; Dedup)</span>
              <input
                type="file"
                accept="image/*,video/*"
                multiple
                className="hidden"
                onChange={handleUploadImagesOrVideo}
              />
            </label>
            <label className="touch-target inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 font-semibold cursor-pointer hover:bg-slate-700">
              <FileUp className="w-5 h-5" />
              <span>Import Dataset JSON</span>
              <input type="file" accept=".json" className="hidden" onChange={handleImportManifest} />
            </label>
          </div>
        </div>
      )}

      {/* STEP 2: LABEL */}
      {step === 'label' && (
        <div className="glass rounded-3xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="text-xl font-bold text-white">Step 2: Draw Boxes, Tags &amp; Hard Negatives</h3>
            <label className="flex items-center gap-2 text-xs text-slate-400">
              <span>Labeller Name:</span>
              <input
                type="text"
                value={labellerName}
                onChange={(e) => setLabellerName(e.target.value)}
                className="px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-white text-sm"
              />
            </label>
          </div>

          {images.length === 0 ? (
            <p className="text-sm text-slate-400">No training images yet. Go to Step 1 (Add Data) to upload road photos or videos.</p>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              {/* Image Picker List */}
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {images.map((img) => (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() => setSelectedImageId(img.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                      activeImage?.id === img.id
                        ? 'bg-sky-500/20 border-sky-400 text-white'
                        : 'bg-slate-900/60 border-slate-800 text-slate-300'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold truncate">{img.filename}</p>
                      <p className="text-xs text-slate-400 font-mono">
                        {img.isFrozenTest ? 'FROZEN TEST' : img.split.toUpperCase()} • {img.reviewStatus}
                      </p>
                    </div>
                    {img.hardNegative && (
                      <span className="px-2 py-0.5 text-[10px] rounded bg-amber-500/20 text-amber-300 font-bold">
                        HARD NEG
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Interactive Canvas */}
              {activeImage && (
                <div className="lg:col-span-2 space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400">Active Box Class:</span>
                    {classes.filter((c) => c.active).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setActiveClassKey(c.key)}
                        className={`touch-target px-3 py-1.5 rounded-xl text-xs font-bold border ${
                          activeClassKey === c.key
                            ? 'bg-sky-500 text-slate-950 border-sky-400'
                            : 'bg-slate-900 text-slate-200 border-slate-700'
                        }`}
                      >
                        {c.displayName.en}
                      </button>
                    ))}
                  </div>

                  <div
                    ref={imgContainerRef}
                    onMouseDown={handlePointerDown}
                    onMouseMove={handlePointerMove}
                    onMouseUp={handlePointerUp}
                    className="relative select-none cursor-crosshair rounded-2xl overflow-hidden border border-slate-700 bg-slate-950"
                  >
                    {activeImage.mediaUrl ? (
                      <img
                        src={activeImage.mediaUrl}
                        alt={activeImage.filename}
                        draggable={false}
                        className="w-full max-h-[420px] object-contain block"
                      />
                    ) : (
                      <div className="h-64 flex items-center justify-center text-slate-500 text-sm">
                        External media URL not previewable locally
                      </div>
                    )}

                    {/* Saved Boxes */}
                    {activeImageLabels.map((lbl) => {
                      const [cx, cy, w, h] = lbl.bboxNorm;
                      return (
                        <div
                          key={lbl.id}
                          style={{
                            left: `${(cx - w / 2) * 100}%`,
                            top: `${(cy - h / 2) * 100}%`,
                            width: `${w * 100}%`,
                            height: `${h * 100}%`,
                          }}
                          className="absolute border-2 border-emerald-400 bg-emerald-400/10 pointer-events-none"
                        >
                          <span className="absolute -top-5 left-0 px-1.5 py-0.5 text-[10px] font-bold bg-emerald-500 text-slate-950 rounded">
                            {lbl.className} {lbl.isPreLabel ? '(pre)' : ''}
                          </span>
                        </div>
                      );
                    })}

                    {/* Draft Box */}
                    {draftBox && (
                      <div
                        style={{
                          left: `${(draftBox[0] - draftBox[2] / 2) * 100}%`,
                          top: `${(draftBox[1] - draftBox[3] / 2) * 100}%`,
                          width: `${draftBox[2] * 100}%`,
                          height: `${draftBox[3] * 100}%`,
                        }}
                        className="absolute border-2 border-dashed border-sky-400 bg-sky-400/15 pointer-events-none"
                      />
                    )}
                  </div>

                  {/* Condition Tags + Hard Negative toggle */}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-slate-400">Condition Tags:</span>
                    {ALL_TAGS.map((tag) => {
                      const on = activeImage.tags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleImageTag(tag)}
                          className={`touch-target px-3 py-1.5 rounded-xl text-xs font-semibold border ${
                            on
                              ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                              : 'bg-slate-900 border-slate-700 text-slate-400'
                          }`}
                        >
                          #{tag}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() =>
                        upsertDocument('images', {
                          ...activeImage,
                          hardNegative: !activeImage.hardNegative,
                          reviewStatus: 'labelled',
                          labelledBy: labellerName || 'Admin',
                        })
                      }
                      className={`touch-target px-3 py-1.5 rounded-xl text-xs font-bold border ${
                        activeImage.hardNegative
                          ? 'bg-red-500/25 border-red-400 text-red-200'
                          : 'bg-slate-900 border-slate-700 text-slate-300'
                      }`}
                    >
                      {activeImage.hardNegative ? 'Marked Hard Negative ✓' : 'Mark Hard Negative (No EV)'}
                    </button>
                  </div>

                  {/* Box List with Delete */}
                  <div className="flex flex-wrap gap-2">
                    {activeImageLabels.map((lbl) => (
                      <div
                        key={lbl.id}
                        className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs"
                      >
                        <span className="font-bold text-emerald-300">{lbl.className}</span>
                        <span className="text-slate-400">by {lbl.labelledBy}</span>
                        <button
                          type="button"
                          onClick={() => removeDocument('labels', lbl.id)}
                          aria-label={`Delete ${lbl.className} box`}
                          className="text-red-400 hover:text-red-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 3: REVIEW QUEUE */}
      {step === 'review' && (
        <div className="glass rounded-3xl p-5 sm:p-6 space-y-5">
          <h3 className="text-xl font-bold text-white">
            Step 3: Review Wrong / Low-Confidence Detections &amp; Approve Labels
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-3">
              <h4 className="font-semibold text-amber-300 text-sm">
                Operator Flagged / Low-Confidence Queue ({reviewQueue.length})
              </h4>
              {reviewQueue.length === 0 ? (
                <p className="text-sm text-slate-400">No flagged or low-confidence detections waiting for review.</p>
              ) : (
                reviewQueue.slice(0, 12).map((d) => (
                  <div key={d.id} className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-1">
                    <div className="flex justify-between text-sm">
                      <span className="font-bold text-white">{d.class_name}</span>
                      <span className="font-mono text-amber-300">{Math.round(d.confidence * 100)}%</span>
                    </div>
                    <p className="text-xs text-slate-400">{d.plainReason}</p>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-3">
              <h4 className="font-semibold text-emerald-300 text-sm">
                Dataset Images Pending Sign-Off ({images.filter((i) => i.reviewStatus !== 'reviewed').length})
              </h4>
              {images.filter((i) => i.reviewStatus !== 'reviewed').length === 0 ? (
                <p className="text-sm text-slate-400">All uploaded dataset images have been reviewed.</p>
              ) : (
                images
                  .filter((i) => i.reviewStatus !== 'reviewed')
                  .slice(0, 12)
                  .map((img) => (
                    <div
                      key={img.id}
                      className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{img.filename}</p>
                        <p className="text-xs text-slate-400">
                          Group: {img.sourceGroupId} • Split: {img.isFrozenTest ? 'FROZEN TEST' : img.split} • Labelled by: {img.labelledBy || 'Unlabelled'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleApproveReview(img)}
                        className="touch-target px-3 py-2 rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold shrink-0"
                      >
                        <ShieldCheck className="w-4 h-4 inline mr-1" />
                        Approve
                      </button>
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* STEP 4: EXPORT & DYNAMIC CLASS REGISTRY */}
      {step === 'export' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="glass rounded-3xl p-5 sm:p-6 space-y-4">
            <h3 className="text-xl font-bold text-white">Step 4: Export YOLO Dataset (data.yaml)</h3>
            <p className="text-sm text-slate-300">
              Splits are grouped by <code className="font-mono">sourceGroupId</code> (video/location) so frames from the same clip never leak across train/val/test. Frozen test images stay locked in <code className="font-mono">images/test</code>.
            </p>
            <label className="flex flex-col gap-1 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">New Dataset Version Tag</span>
              <input
                type="text"
                value={newVersionTag}
                onChange={(e) => setNewVersionTag(e.target.value)}
                className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm font-mono"
              />
            </label>
            <button
              type="button"
              onClick={handleExportYolo}
              className="touch-target w-full inline-flex items-center justify-center gap-2 px-5 py-3.5 rounded-xl bg-emerald-500 text-slate-950 font-bold hover:bg-emerald-400"
            >
              <Download className="w-5 h-5" />
              <span>Download YOLO Dataset ZIP (with data.yaml)</span>
            </button>
            <p className="text-xs text-amber-300">
              Licence Reminder: Ultralytics YOLO is AGPL-3.0. Verify consent/licence for every dataset source in <code>metadata_audit.json</code>.
            </p>
          </div>

          <div className="glass rounded-3xl p-5 sm:p-6 space-y-4">
            <h3 className="text-xl font-bold text-white flex items-center gap-2">
              <PlusCircle className="w-5 h-5 text-sky-400" />
              <span>Add Vehicle Class (No Code Changes)</span>
            </h3>
            <form onSubmit={handleAddVehicleClass} className="space-y-3">
              <input
                type="text"
                required
                placeholder="English name (e.g. Disaster Rescue Van)"
                value={newClassEn}
                onChange={(e) => setNewClassEn(e.target.value)}
                className="touch-target w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  placeholder="Telugu name (optional)"
                  value={newClassTe}
                  onChange={(e) => setNewClassTe(e.target.value)}
                  className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
                />
                <input
                  type="text"
                  placeholder="Hindi name (optional)"
                  value={newClassHi}
                  onChange={(e) => setNewClassHi(e.target.value)}
                  className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
                />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={newClassEmergency}
                  onChange={(e) => setNewClassEmergency(e.target.checked)}
                  className="w-5 h-5 accent-sky-500"
                />
                <span>Treat as Emergency Vehicle class</span>
              </label>
              <button
                type="submit"
                className="touch-target w-full px-4 py-3 rounded-xl bg-sky-500 text-slate-950 font-bold hover:bg-sky-400"
              >
                Add Class to Registry
              </button>
            </form>
            <div className="flex flex-wrap gap-2 pt-2">
              {classes.map((c) => (
                <span key={c.id} className="px-2.5 py-1 rounded-full text-xs bg-slate-800 border border-slate-700 text-slate-200 font-mono">
                  #{c.classIndex} {c.key}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
