"""
IntelliCross Offline Training Script (/ml/train.py)
===================================================
Trains an emergency-vehicle detector outside Firebase (local GPU or Google Colab).

Features:
- High input resolution (default 960, supports 1280 for small distant vehicles)
- Realistic road augmentations: motion blur, low-resolution downscale, JPEG artifacts,
  night darkening, rain streaks, sun/headlight glare
- Leak check: refuses to train if frozen test source groups overlap with train/val
- Supports hard-negative background images (empty .txt label files for white vans,
  school buses, red trucks, water tankers)

LICENCE WARNING:
  Ultralytics YOLO is licensed under AGPL-3.0. Verify the licence/consent of every
  training image in metadata_audit.json before training or redistributing weights.

Usage:
  python ml/train.py --data ./dataset/data.yaml --imgsz 960 --epochs 80 --weights yolo11s.pt
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


def check_frozen_test_leakage(dataset_dir: Path) -> None:
    """Verify no sourceGroupId from the frozen test set appears in train or val."""
    audit_path = dataset_dir / "metadata_audit.json"
    if not audit_path.exists():
        print("⚠️  metadata_audit.json not found — skipping automated sourceGroupId leak check.")
        return

    audit = json.loads(audit_path.read_text(encoding="utf-8"))
    images = audit.get("images", [])
    frozen_groups = {img.get("sourceGroupId") for img in images if img.get("isFrozenTest")}
    train_val_groups = {
        img.get("sourceGroupId")
        for img in images
        if not img.get("isFrozenTest") and img.get("split") in ("train", "val")
    }

    overlap = {g for g in (frozen_groups & train_val_groups) if g}
    if overlap:
        raise ValueError(
            f"❌ DATA LEAK DETECTED: Frozen test sourceGroupId(s) also appear in train/val: {sorted(overlap)}. "
            "Fix splits by video/location before training."
        )
    print(f"✅ Leak check passed ({len(frozen_groups)} frozen test group(s) isolated from train/val).")


def build_road_augmentations(preset: str = "india"):
    """
    Return Albumentations transforms targeting Indian road conditions:
      - Heavy motion blur & camera defocus blur (fast approaching EVs & low-cost CCTV)
      - Aggressive low-resolution downscale/upscale (simulating distant far-away vehicles)
      - JPEG compression artifacts (Indian city CCTV / RTSP-to-HLS streams)
      - Night darkening, monsoon rain streaks, and oncoming headlight/sun glare
    """
    try:
        import albumentations as A
    except ImportError:
        print("⚠️  albumentations not installed; falling back to built-in YOLO augmentations.")
        return None

    if preset == "india":
        return [
            A.MotionBlur(blur_limit=(5, 15), p=0.45),
            A.GaussianBlur(blur_limit=(3, 7), p=0.35),
            A.Downscale(scale_range=(0.28, 0.72), p=0.40),
            A.ImageCompression(quality_range=(28, 75), p=0.35),
            A.RandomBrightnessContrast(brightness_limit=(-0.50, 0.25), contrast_limit=(-0.30, 0.30), p=0.45),
            A.RandomRain(slant_range=(-12, 12), drop_length=18, blur_value=4, p=0.22),
            A.RandomSunFlare(flare_roi=(0, 0, 1, 0.45), src_radius=130, p=0.18),
            A.GaussNoise(p=0.25),
        ]

    return [
        A.MotionBlur(blur_limit=(3, 9), p=0.35),
        A.ImageCompression(quality_range=(35, 80), p=0.30),
        A.Downscale(scale_range=(0.45, 0.85), p=0.25),
        A.RandomBrightnessContrast(brightness_limit=(-0.45, 0.25), contrast_limit=(-0.25, 0.25), p=0.45),
        A.RandomRain(slant_range=(-10, 10), drop_length=15, blur_value=3, p=0.20),
        A.RandomSunFlare(flare_roi=(0, 0, 1, 0.45), src_radius=120, p=0.15),
        A.GaussNoise(p=0.20),
    ]


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Train IntelliCross Indian emergency-vehicle detector (ambulance, fire_truck, police, disaster_rescue)"
    )
    parser.add_argument("--data", type=str, required=True, help="Path to data.yaml exported from Data Studio")
    parser.add_argument("--weights", type=str, default="yolov8s.pt", help="Base checkpoint (yolov8n.pt / yolov8s.pt / yolo11s.pt)")
    parser.add_argument("--imgsz", type=int, default=640, choices=[416, 640, 960, 1280], help="Training image size (416 fast edge, 640/960 balanced, 1280 ultra-far)")
    parser.add_argument("--preset", type=str, default="india", choices=["india", "standard"], help="Augmentation preset (default: india blur + distance resilience)")
    parser.add_argument("--epochs", type=int, default=80, help="Number of epochs")
    parser.add_argument("--batch", type=int, default=8, help="Batch size (lower for 960/1280 on 12GB GPU)")
    parser.add_argument("--project", type=str, default="ml/runs", help="Output runs folder")
    parser.add_argument("--name", type=str, default="intellicross_india_v1", help="Run name")
    parser.add_argument("--device", type=str, default="0", help="CUDA device id or 'cpu'")
    args = parser.parse_args()

    data_yaml = Path(args.data).resolve()
    if not data_yaml.exists():
        print(f"❌ data.yaml not found at: {data_yaml}")
        sys.exit(1)

    check_frozen_test_leakage(data_yaml.parent)

    print("ℹ️  Licence Reminder: Ultralytics YOLO is AGPL-3.0. Ensure dataset licences are documented.")
    print(f"🇮🇳 Using augmentation preset='{args.preset}' (Indian 108 Ambulance / Tata-AL Fire / Dial 100-112 Police / NDRF Rescue).")
    try:
        from ultralytics import YOLO
    except ImportError:
        print("❌ ultralytics is not installed. Run: pip install -r ml/requirements.txt")
        sys.exit(1)

    model = YOLO(args.weights)
    aug_transforms = build_road_augmentations(preset=args.preset)

    train_kwargs = dict(
        data=str(data_yaml),
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        device=args.device,
        project=args.project,
        name=args.name,
        patience=20,
        hsv_h=0.015,
        hsv_s=0.65,
        hsv_v=0.45,
        degrees=5.0,
        scale=0.6,
        fliplr=0.5,
        mosaic=0.8,
        mixup=0.1,
        exist_ok=True,
    )
    if aug_transforms is not None:
        train_kwargs["augmentations"] = aug_transforms

    results = model.train(**train_kwargs)
    best_pt = Path(args.project) / args.name / "weights" / "best.pt"
    print(f"✅ Training finished. Best weights: {best_pt}")
    print(f"➡️  Next: run python ml/evaluate.py --weights {best_pt} --data {data_yaml}")
    _ = results


if __name__ == "__main__":
    main()
