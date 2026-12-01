import React, { useMemo, useState } from 'react';
import {
  Cpu,
  CheckCircle2,
  XCircle,
  RotateCcw,
  ArrowUpCircle,
  Upload,
  AlertTriangle,
  ShieldCheck,
} from 'lucide-react';
import { evaluatePromotionGate } from '../lib/modelPromotion';
import { upsertDocument } from '../services/trafficService';
import type { ModelEvaluationRecord, ModelVersionRecord } from '../types/domain';

interface ModelManagerPageProps {
  models: ModelVersionRecord[];
  evaluations: ModelEvaluationRecord[];
}

export default function ModelManagerPage({ models, evaluations }: ModelManagerPageProps) {
  const [version, setVersion] = useState(`v1.${models.length}.0`);
  const [name, setName] = useState('YOLOv8s Indian Emergency Vehicles');
  const [onnxUrl, setOnnxUrl] = useState('');
  const [datasetVersion, setDatasetVersion] = useState('v0.2.0');
  const [inputSize, setInputSize] = useState(960);
  const [evalJsonText, setEvalJsonText] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const evalByModelId = useMemo(
    () => new Map(evaluations.map((e) => [e.modelId, e])),
    [evaluations]
  );

  const activeModel = models.find((m) => m.status === 'active') ?? models[0];
  const previousModel = models.find((m) => m.status === 'previous') ?? null;
  const activeEval = activeModel ? evalByModelId.get(activeModel.id) : undefined;

  const handleEvalFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setEvalJsonText(text);
    setNotice(`Loaded evaluation JSON from ${file.name}.`);
  };

  const handleRegisterCandidate = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    const modelId = `model-${version.replace(/[^a-zA-Z0-9_-]/g, '-')}-${Date.now().toString(36)}`;
    const newModel: ModelVersionRecord = {
      id: modelId,
      version: version.trim(),
      name: name.trim(),
      onnxUrl: onnxUrl.trim(),
      datasetVersion: datasetVersion.trim(),
      classes: ['ambulance', 'fire_truck', 'police', 'other_emergency'],
      inputSize,
      status: 'candidate',
      createdAt: new Date().toISOString(),
    };
    await upsertDocument('models', newModel);

    if (evalJsonText.trim()) {
      try {
        const parsed = JSON.parse(evalJsonText);
        const evalRec: ModelEvaluationRecord = {
          ...parsed,
          id: `eval-${modelId}`,
          modelId,
          datasetVersion: parsed.datasetVersion || datasetVersion,
          isFrozenTest: Boolean(parsed.isFrozenTest ?? true),
          isMeasured: Boolean(parsed.isMeasured ?? true),
          evaluatedAt: parsed.evaluatedAt || new Date().toISOString(),
        };
        await upsertDocument('modelEvaluations', evalRec);
        setNotice(`Registered candidate ${newModel.version} with Frozen Test Set evaluation.`);
      } catch {
        setNotice('Model registered, but evaluation JSON could not be parsed. Re-upload evaluation_report.json.');
      }
    } else {
      setNotice(`Registered candidate ${newModel.version} (unmeasured — upload evaluation_report.json to enable promotion).`);
    }
    setOnnxUrl('');
    setEvalJsonText('');
  };

  const handlePromote = async (candidate: ModelVersionRecord) => {
    const candEval = evalByModelId.get(candidate.id);
    const gate = evaluatePromotionGate(candEval, activeEval);
    if (!gate.allowed) {
      setNotice(`Promotion blocked: ${gate.reasons.join(' ')}`);
      return;
    }

    // Demote previous -> archived, active -> previous, candidate -> active
    for (const m of models) {
      if (m.status === 'previous') {
        await upsertDocument('models', { ...m, status: 'archived' });
      }
    }
    if (activeModel && activeModel.id !== candidate.id) {
      await upsertDocument('models', { ...activeModel, status: 'previous' });
    }
    await upsertDocument('models', {
      ...candidate,
      status: 'active',
      promotedAt: new Date().toISOString(),
      promotedBy: 'Admin',
    });
    setNotice(`Promoted ${candidate.version} to Active. Previous model kept for instant rollback.`);
  };

  const handleRollback = async () => {
    if (!previousModel || !activeModel) return;
    await upsertDocument('models', { ...activeModel, status: 'archived' });
    await upsertDocument('models', {
      ...previousModel,
      status: 'active',
      promotedAt: new Date().toISOString(),
      promotedBy: 'Admin (Rollback)',
    });
    setNotice(`Rolled back from ${activeModel.version} to ${previousModel.version}.`);
  };

  return (
    <div className="space-y-6">
      <div className="glass rounded-3xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-bold text-white flex items-center gap-2">
              <Cpu className="w-6 h-6 text-sky-400" />
              <span>Model Manager (Admin Only)</span>
            </h2>
            <p className="text-sm text-slate-400 mt-1">
              Compare ONNX model versions on your Frozen Test Set. Promote only when no class recall drops and false alarms stay controlled.
            </p>
          </div>
          {previousModel && (
            <button
              type="button"
              onClick={handleRollback}
              className="touch-target inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-300 font-bold text-sm hover:bg-amber-500/30"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Roll Back to {previousModel.version}</span>
            </button>
          )}
        </div>

        {notice && (
          <div className="p-3 rounded-xl bg-sky-500/15 border border-sky-500/40 text-sky-200 text-sm">
            {notice}
          </div>
        )}

        {/* Active & Previous Model Summary */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
            <p className="text-xs font-mono text-emerald-400 uppercase">Current Active Model</p>
            <p className="text-lg font-bold text-white mt-1">
              {activeModel ? `${activeModel.version} — ${activeModel.name}` : 'None'}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Dataset: {activeModel?.datasetVersion || '—'} • Input: {activeModel?.inputSize || 960}px •{' '}
              {activeEval?.isMeasured
                ? `mAP50 ${(activeEval.overall.mAP50 * 100).toFixed(1)}% | Recall ${(activeEval.overall.recall * 100).toFixed(1)}%`
                : 'Unmeasured (Demo Baseline)'}
            </p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-900/70 border border-slate-800">
            <p className="text-xs font-mono text-slate-400 uppercase">Previous Model (Rollback Backup)</p>
            <p className="text-lg font-bold text-white mt-1">
              {previousModel ? `${previousModel.version} — ${previousModel.name}` : 'No previous model yet'}
            </p>
            <p className="text-xs text-slate-400 mt-1">
              Always retained automatically whenever you promote a newer model.
            </p>
          </div>
        </div>
      </div>

      {/* Model Versions Comparison Table */}
      <div className="glass rounded-3xl p-5 sm:p-6 space-y-4">
        <h3 className="text-lg font-bold text-white">Registered Model Versions</h3>
        <div className="space-y-4">
          {models.map((m) => {
            const ev = evalByModelId.get(m.id);
            const gate =
              m.status === 'active'
                ? null
                : evaluatePromotionGate(ev, activeEval);

            return (
              <div
                key={m.id}
                className={`p-4 rounded-2xl border space-y-3 ${
                  m.status === 'active'
                    ? 'bg-emerald-500/10 border-emerald-500/40'
                    : 'bg-slate-900/60 border-slate-800'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-white text-base">{m.version}</span>
                      <span className="text-sm text-slate-300">{m.name}</span>
                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold uppercase bg-slate-800 text-sky-300 border border-slate-700">
                        {m.status}
                      </span>
                      {gate && (
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-xs font-bold uppercase ${
                            gate.verdict === 'better'
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : gate.verdict === 'worse'
                              ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                              : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                          }`}
                        >
                          {gate.verdict === 'better'
                            ? 'BETTER'
                            : gate.verdict === 'worse'
                            ? 'WORSE'
                            : gate.verdict.toUpperCase()}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      Dataset: {m.datasetVersion} • Input: {m.inputSize}px • ONNX: {m.onnxUrl || 'Not attached (Demo)'}
                    </p>
                  </div>

                  {m.status !== 'active' && (
                    <button
                      type="button"
                      disabled={!gate?.allowed}
                      onClick={() => handlePromote(m)}
                      className={`touch-target inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-bold text-sm ${
                        gate?.allowed
                          ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                          : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                      }`}
                    >
                      <ArrowUpCircle className="w-4 h-4" />
                      <span>Promote to Active</span>
                    </button>
                  )}
                </div>

                {/* Measured Metrics or Honest Unmeasured Notice */}
                {ev?.isMeasured ? (
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono">
                    <div className="p-2.5 rounded-xl bg-slate-950/70">
                      <span className="text-slate-400 block">Precision</span>
                      <span className="text-white text-sm font-bold">{(ev.overall.precision * 100).toFixed(1)}%</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-950/70">
                      <span className="text-slate-400 block">Recall</span>
                      <span className="text-emerald-300 text-sm font-bold">{(ev.overall.recall * 100).toFixed(1)}%</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-950/70">
                      <span className="text-slate-400 block">mAP50</span>
                      <span className="text-sky-300 text-sm font-bold">{(ev.overall.mAP50 * 100).toFixed(1)}%</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-950/70">
                      <span className="text-slate-400 block">mAP50-95</span>
                      <span className="text-sky-300 text-sm font-bold">{(ev.overall.mAP50_95 * 100).toFixed(1)}%</span>
                    </div>
                    <div className="p-2.5 rounded-xl bg-slate-950/70">
                      <span className="text-slate-400 block">False Alarms/hr</span>
                      <span className="text-amber-300 text-sm font-bold">{ev.overall.falseAlarmsPerHour}</span>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-amber-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    <span>Not measured yet — accuracy is never claimed until evaluated on the Frozen Test Set.</span>
                  </p>
                )}

                {gate && (
                  <div className="text-xs space-y-1">
                    {gate.reasons.map((r, i) => (
                      <p key={i} className={`flex items-center gap-1.5 ${gate.allowed ? 'text-emerald-300' : 'text-red-300'}`}>
                        {gate.allowed ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        <span>{r}</span>
                      </p>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Register Candidate Model + Active Model Measured Performance (No Recall Targets Shown) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleRegisterCandidate} className="glass rounded-3xl p-5 sm:p-6 space-y-4">
          <h3 className="text-lg font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-sky-400" />
            <span>Register Trained ONNX Candidate</span>
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              placeholder="Version (e.g. v1.0.0)"
              className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm font-mono"
            />
            <input
              type="text"
              required
              value={datasetVersion}
              onChange={(e) => setDatasetVersion(e.target.value)}
              placeholder="Dataset Version"
              className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm font-mono"
            />
          </div>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Model description"
            className="touch-target w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="url"
              value={onnxUrl}
              onChange={(e) => setOnnxUrl(e.target.value)}
              placeholder="https://.../intellicross_v1.onnx"
              className="touch-target sm:col-span-2 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
            />
            <select
              value={inputSize}
              onChange={(e) => setInputSize(Number(e.target.value))}
              className="touch-target px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm"
            >
              <option value={640}>640 px</option>
              <option value={960}>960 px</option>
              <option value={1280}>1280 px</option>
            </select>
          </div>

          <label className="touch-target inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-800 border border-slate-700 text-slate-200 text-sm font-semibold cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>Import evaluation_report.json from /ml/evaluate.py</span>
            <input type="file" accept=".json" className="hidden" onChange={handleEvalFileUpload} />
          </label>

          <textarea
            rows={3}
            value={evalJsonText}
            onChange={(e) => setEvalJsonText(e.target.value)}
            placeholder="Or paste evaluation_report.json content here..."
            className="w-full p-3 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-mono"
          />
          <button
            type="submit"
            className="touch-target w-full px-5 py-3 rounded-xl bg-indigo-600 text-white font-bold hover:bg-indigo-500"
          >
            Save Candidate Model
          </button>
        </form>

        <div className="glass rounded-3xl p-5 sm:p-6 space-y-4">
          <h3 className="text-lg font-bold text-white">Active Model Measured Results</h3>
          <p className="text-xs text-slate-400">
            Displays only real, verified scores measured on the Frozen Test Set by /ml/evaluate.py.
          </p>
          {activeEval?.isMeasured ? (
            <div className="grid grid-cols-2 gap-3 text-sm">
              {Object.entries(activeEval.perClass).map(([cls, scores]) => (
                <div key={cls} className="p-3 rounded-xl bg-slate-900/70 border border-slate-800">
                  <p className="text-xs text-slate-400 uppercase">{cls.replace('_', ' ')}</p>
                  <p className="font-mono text-white font-bold mt-1">
                    Recall: {Math.round(scores.recall * 100)}%
                  </p>
                  <p className="font-mono text-xs text-sky-300">
                    Precision: {Math.round(scores.precision * 100)}% · mAP50: {Math.round(scores.mAP50 * 100)}%
                  </p>
                </div>
              ))}
            </div>
          ) : (
            <div className="p-5 rounded-2xl bg-slate-900/70 border border-slate-800 text-sm text-slate-400">
              No measured evaluation report uploaded yet. Train a model in <code className="font-mono">/ml</code> and import <code className="font-mono">evaluation_report.json</code> on the left to unlock promotion metrics.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
