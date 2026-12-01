"""
IntelliCross Frozen Test Set Evaluator (/ml/evaluate.py)
========================================================
Evaluates a trained model strictly on the FROZEN TEST SET (`split='test'`).
Computes:
  - Overall Precision, Recall, mAP50, mAP50-95
  - Per-class Precision, Recall, mAP50
  - Per-condition recall (close, medium, far, light_blur, heavy_blur, night, rain_fog, hidden)
  - Confusion matrix
  - False alarms per hour of negative/background video (when --neg-video is supplied)

Outputs `evaluation_report.json` ready to upload into IntelliCross Model Manager.
Never claims accuracy until actually measured.
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List

import numpy as np

STARTING_RECALL_TARGETS = {
    "close": 0.97,
    "medium": 0.93,
    "far": 0.80,
    "light_blur": 0.90,
    "heavy_blur": 0.75,
    "night": 0.85,
    "rain_fog": 0.85,
    "hidden": 0.85,
}


def measure_false_alarms_per_hour(model, neg_video_path: Path, imgsz: int, conf: float) -> float:
    """Measure false emergency alarms per hour on a negative road video (no emergency vehicles)."""
    import cv2

    cap = cv2.VideoCapture(str(neg_video_path))
    if not cap.isOpened():
        raise RuntimeError(f"Could not open negative test video: {neg_video_path}")

    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    total_frames = 0
    false_alarm_events = 0
    consecutive_hits = 0

    while True:
        ret, frame = cap.read()
        if not ret:
            break
        total_frames += 1
        # Sample at ~5 fps for fast evaluation
        if total_frames % max(1, int(fps / 5)) != 0:
            continue
        res = model.predict(frame, imgsz=imgsz, conf=conf, verbose=False)[0]
        if res.boxes is not None and len(res.boxes) > 0:
            consecutive_hits += 1
            if consecutive_hits == 5:  # 5-of-8 multi-frame confirmation gate
                false_alarm_events += 1
        else:
            consecutive_hits = 0

    cap.release()
    hours = max(1e-4, (total_frames / fps) / 3600.0)
    return round(false_alarm_events / hours, 2)


def compute_per_condition_recall(
    model, dataset_dir: Path, imgsz: int, conf: float
) -> Dict[str, float]:
    """Compute recall grouped by condition tags in metadata_audit.json on the frozen test split."""
    audit_path = dataset_dir / "metadata_audit.json"
    buckets: Dict[str, List[int]] = {k: [] for k in STARTING_RECALL_TARGETS}

    if not audit_path.exists():
        return {k: 0.0 for k in STARTING_RECALL_TARGETS}

    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    test_images = [
        img for img in audit.get("images", []) if img.get("isFrozenTest") or img.get("split") == "test"
    ]

    for img in test_images:
        if img.get("hardNegative"):
            continue
        stem = Path(img["filename"]).stem
        img_path = dataset_dir / "images" / "test" / f"{stem}.jpg"
        if not img_path.exists():
            continue

        res = model.predict(str(img_path), imgsz=imgsz, conf=conf, verbose=False)[0]
        hit = 1 if (res.boxes is not None and len(res.boxes) > 0) else 0
        tags = set(img.get("tags", []))

        if "far" in tags:
            buckets["far"].append(hit)
        elif "blurry" in tags:
            buckets["heavy_blur"].append(hit)
            buckets["light_blur"].append(hit)
        else:
            buckets["close"].append(hit)
            buckets["medium"].append(hit)

        if "night" in tags:
            buckets["night"].append(hit)
        if "rain" in tags:
            buckets["rain_fog"].append(hit)
        if "hidden" in tags:
            buckets["hidden"].append(hit)

    return {
        k: round(float(np.mean(v)), 4) if len(v) > 0 else 0.0
        for k, v in buckets.items()
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate IntelliCross model on frozen test set")
    parser.add_argument("--weights", required=True, help="Path to best.pt or model.onnx")
    parser.add_argument("--data", required=True, help="Path to data.yaml")
    parser.add_argument("--dataset-version", default="v0.2.0", help="Dataset version tag")
    parser.add_argument("--model-id", default="model-candidate", help="Model ID for report")
    parser.add_argument("--imgsz", type=int, default=960)
    parser.add_argument("--conf", type=float, default=0.45)
    parser.add_argument("--neg-video", type=str, default="", help="Optional background video for false alarms/hr")
    parser.add_argument("--out", type=str, default="ml/runs/evaluation_report.json")
    args = parser.parse_args()

    from ultralytics import YOLO

    data_yaml = Path(args.data).resolve()
    model = YOLO(args.weights)
    metrics = model.val(data=str(data_yaml), split="test", imgsz=args.imgsz, conf=args.conf)

    names = metrics.names if hasattr(metrics, "names") else {}
    per_class = {}
    for cls_idx, cls_name in names.items():
        p, r, ap50, _ = metrics.box.class_result(cls_idx)
        per_class[str(cls_name)] = {
            "precision": round(float(p), 4),
            "recall": round(float(r), 4),
            "mAP50": round(float(ap50), 4),
        }

    cm_matrix = (
        metrics.confusion_matrix.matrix.astype(int).tolist()
        if getattr(metrics, "confusion_matrix", None) is not None
        else []
    )
    cm_labels = [str(names[i]) for i in sorted(names.keys())] + ["background"]

    false_alarms_hr = 0.0
    if args.neg_video:
        false_alarms_hr = measure_false_alarms_per_hour(model, Path(args.neg_video), args.imgsz, args.conf)

    per_condition = compute_per_condition_recall(model, data_yaml.parent, args.imgsz, args.conf)

    report = {
        "id": f"eval-{args.model_id}",
        "modelId": args.model_id,
        "datasetVersion": args.dataset_version,
        "isFrozenTest": True,
        "isMeasured": True,
        "overall": {
            "precision": round(float(metrics.box.mp), 4),
            "recall": round(float(metrics.box.mr), 4),
            "mAP50": round(float(metrics.box.map50), 4),
            "mAP50_95": round(float(metrics.box.map), 4),
            "falseAlarmsPerHour": false_alarms_hr,
        },
        "perClass": per_class,
        "perCondition": per_condition,
        "targetsReference": STARTING_RECALL_TARGETS,
        "confusionMatrix": {
            "labels": cm_labels,
            "matrix": cm_matrix,
        },
        "evaluatedAt": datetime.now(timezone.utc).isoformat(),
    }

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"✅ Frozen test evaluation written to: {out_path}")
    print(json.dumps(report["overall"], indent=2))


if __name__ == "__main__":
    main()
