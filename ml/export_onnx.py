"""
IntelliCross ONNX Exporter (/ml/export_onnx.py)
===============================================
Exports a trained YOLO .pt model to ONNX for direct in-browser execution
via onnxruntime-web, and verifies the exported graph output shape.

Usage:
  python ml/export_onnx.py --weights ml/runs/intellicross_ev_v1/weights/best.pt --imgsz 960 --out ml/weights/intellicross_v1.onnx
"""

from __future__ import annotations

import argparse
import json
import shutil
from datetime import datetime, timezone
from pathlib import Path


def main() -> None:
    parser = argparse.ArgumentParser(description="Export IntelliCross model to browser-ready ONNX")
    parser.add_argument("--weights", required=True, help="Trained .pt checkpoint path")
    parser.add_argument("--imgsz", type=int, default=960, choices=[640, 960, 1280])
    parser.add_argument("--opset", type=int, default=12, help="ONNX opset (>=12 for onnxruntime-web)")
    parser.add_argument("--version", default="v1.0.0", help="Semantic model version tag")
    parser.add_argument("--dataset-version", default="v0.2.0", help="Dataset version used to train")
    parser.add_argument("--out", default="ml/weights/intellicross_ev.onnx")
    args = parser.parse_args()

    from ultralytics import YOLO
    import onnxruntime as ort
    import numpy as np

    weights_path = Path(args.weights).resolve()
    model = YOLO(str(weights_path))

    exported = model.export(
        format="onnx",
        imgsz=args.imgsz,
        opset=args.opset,
        simplify=True,
        dynamic=False,
    )

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(exported, out_path)

    # Sanity-check exported ONNX graph with dummy input tensor
    sess = ort.InferenceSession(str(out_path), providers=["CPUExecutionProvider"])
    input_meta = sess.get_inputs()[0]
    dummy = np.zeros((1, 3, args.imgsz, args.imgsz), dtype=np.float32)
    outputs = sess.run(None, {input_meta.name: dummy})

    classes = [str(model.names[k]) for k in sorted(model.names.keys())]
    manifest = {
        "version": args.version,
        "datasetVersion": args.dataset_version,
        "inputSize": args.imgsz,
        "opset": args.opset,
        "classes": classes,
        "inputShape": list(input_meta.shape),
        "outputShape": list(outputs[0].shape),
        "fileSizeMb": round(out_path.stat().st_size / (1024 * 1024), 2),
        "exportedAt": datetime.now(timezone.utc).isoformat(),
        "licenceNote": "Exported with Ultralytics YOLO (AGPL-3.0).",
    }

    manifest_path = out_path.with_suffix(".manifest.json")
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"✅ Browser-ready ONNX exported: {out_path} ({manifest['fileSizeMb']} MB)")
    print(f"✅ Manifest written: {manifest_path}")


if __name__ == "__main__":
    main()
