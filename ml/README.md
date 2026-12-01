# IntelliCross Offline ML Pipeline (`/ml`)

Training runs outside Firebase (on a GPU machine or in Google Colab via `IntelliCross_Training_Colab.ipynb`).

## Workflow
1. Export your leak-free dataset ZIP (including `data.yaml`, `images/{train,val,test}`, `labels/{train,val,test}`, and `metadata_audit.json`) from **Data Studio** in the web app.
2. Train:
   ```bash
   pip install -r ml/requirements.txt
   python ml/train.py --data ./dataset/data.yaml --imgsz 960 --epochs 80
   ```
3. Evaluate strictly on your **Frozen Test Set** (never trained on):
   ```bash
   python ml/evaluate.py \
     --weights ml/runs/intellicross_ev_v1/weights/best.pt \
     --data ./dataset/data.yaml \
     --neg-video ./path/to/non_emergency_road.mp4 \
     --out ml/runs/evaluation_report.json
   ```
4. Export to browser-ready ONNX:
   ```bash
   python ml/export_onnx.py \
     --weights ml/runs/intellicross_ev_v1/weights/best.pt \
     --imgsz 960 \
     --out ml/weights/intellicross_v1.onnx
   ```
5. Host the `.onnx` file (e.g., GitHub Releases / Cloudinary raw / Hugging Face Hub) and register it together with `evaluation_report.json` in **Model Manager**.

## Starting Recall Targets (Adjust After Your First Real Frozen Test)
| Condition | Starting Target | Note |
|---|---|---|
| Close | 97% | Clear unobstructed vehicle |
| Medium distance | 93% | Standard urban intersection |
| Far | 80% | Use `imgsz=960/1280` + sliced inference; no promise for very far vehicles |
| Light blur | 90% | Motion / focus blur |
| Heavy blur | 75% | Fast moving camera/vehicle |
| Night | 85% | Low light + headlight glare |
| Rain or fog | 85% | Reduced contrast |
| Partly hidden | 85% | Occluded by buses/trucks/auto-rickshaws |

## Licence & Privacy Checklist
- **Ultralytics YOLO**: Licensed under **AGPL-3.0** (requires AGPL compliance or a commercial Ultralytics licence if distributed as a closed-source service).
- **Dataset Licences**: Check and record the licence/consent of every imported dataset (e.g., IDD, Roboflow Universe CC-BY-4.0, Open Images, self-recorded footage) in Data Studio.
- **Privacy**: Enable face and number-plate blurring in Data Studio before storing images.
