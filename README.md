# IntelliCross — Emergency Vehicle Identification, Siren Detection & Hospital Routing

> **Prototype, not for real traffic control.**
> All traffic signal timings and green waves shown in IntelliCross are **simulated** for demonstration and planning only. Never connect this prototype to real traffic signal controllers. In any real emergency in India, call **108** (Ambulance) or **112** (Emergency).

IntelliCross is a full-stack, beginner-friendly web application built with **React + TypeScript + Tailwind CSS + Firebase (Cloud Firestore + silent Anonymous Auth)**, **ONNX Runtime Web** for in-browser emergency vehicle detection, **Web Audio FFT (+ optional YAMNet ONNX)** for on-device siren detection, **OSRM real travel-time hospital routing**, and an offline **GPU/Colab YOLO training pipeline** (`/ml`).

---

## Core Pages & Features

1. **Dashboard (Operator & Admin)**
   - Interactive Leaflet map showing all active emergency vehicles (numbered by priority), real hospital routes, simulated traffic signals, congestion heatmap, and nearby hospitals.
   - Priority-sorted list of multiple simultaneous emergency vehicles (type + severity + nearest ETA; never cancels another EV; never greens conflicting lanes).
   - Open alerts with plain-language reasons and Operator Confirm / Dismiss actions.
   - Hospital emergency bed overview (`Verified` vs `Unverified` badges) and live Incident Timeline.
   - **Admin-Only Multi-Vehicle Simulator**: spawn 3–5 moving emergency vehicles simultaneously with atomic bed reservation and automatic hospital re-routing when beds hit 0.
2. **Detect Page (Camera, Video, Image & Stream)**
   - Upload road images/videos, open phone/laptop camera, or paste an **HLS (`.m3u8`) / MJPEG** stream URL (where CORS permits).
   - Runs **ONNX Runtime Web** directly in the browser with selectable **640 / 960 / 1280** input size, optional **2x2 sliced inference** for distant/small vehicles, HSV flashing strobe clues, AMBULANCE text clues, minimum-pixel guard, and **5-of-8 multi-frame confirmation**.
   - Shows bounding boxes, vehicle type, confidence, timestamp, plain-language reason, and **"Was this correct? Yes / No"** feedback buttons (wrong detections are sent directly to Data Studio's review queue).
   - **No silent mock fallback**: displays an unmistakable **"Demo mode, not real detection"** banner whenever a real trained `.onnx` model is not loaded.
3. **Sound Detector Page (On-Device Siren Detection)**
   - Live microphone spectrogram + configurable siren frequency band (default **500–1800 Hz**, to be verified on real Indian sirens) + pitch-modulation analysis + optional **YAMNet ONNX** sound model.
   - Big green/red status circle (**Listening / Siren detected / No siren**), confidence bar, sensitivity slider, **"Test with a sample siren"** button, rising/falling pitch hint (Doppler trend), and **"Record and label"** (saved to Data Studio only with explicit consent).
   - **Safety rule**: sound alone raises a warning only (*"Siren heard, vehicle not seen"*), never an automatic route override.
4. **Driver View & Hospital View**
   - **Driver View**: sees **only their own vehicle** — assigned hospital, travel-time ETA, huge Next Turn display, simulated signals ahead, automatic re-route explanation banner, and a **"Road Blocked? Find Alternate Hospital Route"** button.
   - **Hospital View**: select your hospital, see incoming emergency vehicles sorted by ETA, update available emergency beds with big `+` / `-` touch buttons, toggle the `Verified` badge, and tap **Confirm Arrival**.
5. **Data Studio (Admin Only)**
   - Upload photos, videos (browser frame extraction with near-duplicate dHash removal), and audio with source/place/time/weather/camera/licence/consent metadata.
   - Pre-label frames with the current model, draw/edit bounding boxes, tag hard conditions (`far`, `blurry`, `night`, `rain`, `hidden`) and hard negatives, and blur faces & number plates before saving.
   - Review queue for low-confidence and user-flagged ("No") detections, dataset gap charts + **"What to add next"** card, leak-free train/val/test splitting grouped strictly by `sourceGroupId` (never single frames!), Frozen Test Set protection, YOLO ZIP export with `data.yaml`, and add-class-without-code-changes via `classRegistry`.
6. **Model Manager (Admin Only)**
   - Compare candidate ONNX models against the current active model on the Frozen Test Set (**Better / Worse** verdict).
   - **Safety Gate**: blocks **Promote** if *any* emergency class recall drops or false alarms/hour rise sharply.
   - One-tap **Roll back** to the previously active model.
7. **Help & Settings (All Roles)**
   - **Simple View** enabled by default (switchable to Detailed View for full telemetry panels).
   - Languages: **English, Telugu (తెలుగు), Hindi (हिन्दी)**.
   - Text size (`Normal`, `Large`, `Extra Large`), **Voice Help** (`speechSynthesis`), Dark/Light theme (WCAG 2.2 AA), Reduce Motion, Role Switcher, always-visible **Call 108** & **Call 112** buttons, and a **Help** button on every screen.

---

## Architecture & Firebase Setup (`intellicross-56608`)

- **Firebase Free Spark Plan Compliance**: Uses **Cloud Firestore** (real-time `onSnapshot` listeners, no polling) and silent **Anonymous Auth**. Because Firebase Cloud Storage requires the Blaze plan as of Feb 2026, training images, audio clips, and `.onnx` model URLs use **Cloudinary Free Tier** (unsigned upload preset via `VITE_CLOUDINARY_*`) with an automatic browser **IndexedDB** fallback when unconfigured.
- **No Login / Passwords (Honest Security Note)**: Users pick a role on first visit (Operator, Driver, Hospital Staff, or Admin gated by `VITE_ENABLE_ADMIN` + `VITE_ADMIN_PASSCODE`). See [`docs/FIRESTORE_SCHEMA_AND_SECURITY.md`](docs/FIRESTORE_SCHEMA_AND_SECURITY.md) for all 17 collections and an honest explanation of what `firestore.rules` can and cannot protect without real accounts.
- **Reverting to Legacy FastAPI Backend**: The original `backend/` folder is kept intact as a backup. Set `VITE_USE_FIREBASE=false` in `frontend/.env` to reconnect to the legacy FastAPI WebSocket server.

### Quick Start (Local Development)

```bash
cd frontend
cp .env.example .env
# Fill in VITE_FIREBASE_* values from your Firebase Console (project: intellicross-56608)
# Never commit .env or any service account key!
npm install
npm run dev
```

If `VITE_FIREBASE_*` is left empty, the app runs seamlessly in **Offline Local Mode** (reactive `localStorage` + starter Connaught Place / 5 Delhi hospital seeds marked `verified: false`).

### One-Time Firestore Seed

```bash
cd frontend
npm run seed:firestore
```

### Deploy Frontend to Vercel (Recommended)

1. Import this repository in Vercel with **Root Directory** set to `frontend`.
2. Add your `VITE_FIREBASE_*` (and optional `VITE_CLOUDINARY_*`, `VITE_ENABLE_ADMIN`, `VITE_ADMIN_PASSCODE`) environment variables in Vercel Project Settings.
3. Keep `VITE_ENABLE_ADMIN=false` on public production builds if you want Admin pages completely excluded from public visitors.

*(Firebase Hosting fallback is also configured in `firebase.json` + `.firebaserc` for `intellicross-56608`.)*

---

## Offline Model Training (`/ml`)

Training runs offline on Google Colab or a local GPU (never inside Firebase):

- [`ml/train.py`](ml/train.py) — High-resolution (640/960/1280) training with motion blur, JPEG compression, downscale, night, rain, and glare augmentations + leak check against the Frozen Test Set.
- [`ml/evaluate.py`](ml/evaluate.py) — Evaluates on the Frozen Test Set and outputs `evaluation_report.json` (per-class & per-condition metrics, confusion matrix, false alarms/hour) ready to upload in **Model Manager**.
- [`ml/export_onnx.py`](ml/export_onnx.py) — Exports `.pt` to browser-ready `.onnx` and verifies output tensors.
- [`ml/IntelliCross_Training_Colab.ipynb`](ml/IntelliCross_Training_Colab.ipynb) — Step-by-step Colab notebook.

See [`ml/README.md`](ml/README.md) for starting recall targets and full instructions.

---

## Camera, Microphone, Stream & Licence Notices

- **Privacy & Permissions**: Camera video and microphone audio are processed **on-device** inside your browser. Raw photos/audio are only stored when you explicitly click Upload or Record & Label with consent. Face and number-plate blurring is provided in Data Studio.
- **Live Video Stream Limits**: Browsers natively support camera capture, uploaded video files, **HLS (`.m3u8`)**, and **MJPEG** URLs when the stream server sends permissive **CORS** headers. **RTSP** streams from CCTV cameras cannot be played directly in a web browser and require an external relay/transcoder (e.g., MediaMTX / FFmpeg -> HLS with CORS).
- **Licences**:
  - Offline YOLO training scripts use **Ultralytics YOLO (AGPL-3.0)**. Review AGPL-3.0 obligations before commercial deployment.
  - Always record and verify licences and consent metadata for every dataset uploaded in Data Studio.
  - Seed hospital entries are starter reference data (`verified: false`) — verify before any field pilot.

---

## Running Tests & Checks

```bash
cd frontend
npm run test:run     # Vitest unit tests (routing, green wave, combiner, hospital routing, promotion gate, splits)
npm run typecheck    # TypeScript strict check
npm run lint         # ESLint
npm run build        # Production Vite bundle
```
