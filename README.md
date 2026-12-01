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

## Static Deployment

The frontend is a static Vite app. Firebase Hosting is the primary target; Vercel is the backup. Neither deployment needs the legacy FastAPI backend. SPA rewrites, CSP/security headers, MIME types for ONNX/WASM, cache policy, and `_redirects` are included. The Vite bundle uses a relative base for root and sub-path hosting.

### Firebase Hosting (Primary)

1. In Firebase Console, open project `intellicross-56608`, add a Web App, create/enable Firestore, and enable **Anonymous** sign-in in Authentication.
2. Copy the Web App config into the Firebase Hosting build environment as the `VITE_FIREBASE_*` variables below. These are public client configuration values, not service-account credentials.
3. From the repository root, install/build and deploy Hosting:

```bash
npm --prefix frontend ci
npm --prefix frontend run build
firebase login
firebase deploy --only hosting --project intellicross-56608
```

4. To deploy Firestore rules/indexes separately after reviewing them:

```bash
firebase deploy --only firestore:rules,firestore:indexes --project intellicross-56608
```

The configured project target is in `.firebaserc`. The default live hosts are `https://intellicross-56608.web.app` and `https://intellicross-56608.firebaseapp.com`; the live channel was not changed during deployment work. A Firebase Hosting preview was deployed on 2026-12-01 at [universal-deploy-preview](https://intellicross-56608--universal-deploy-preview-hggbompl.web.app), expiring on 2026-12-08. The root, `/detect` rewrite, and both model asset endpoints returned HTTP 200. Firebase Anonymous Auth returned `auth/configuration-not-found` in the preview, so Firestore-backed sync is not verified until Authentication is configured in the Firebase Console.

To finish preview Firebase connectivity, open **Firebase Console → Authentication → Get started / Sign-in method**, enable the **Anonymous** provider, then under **Authentication → Settings → Authorized domains** add `intellicross-56608--universal-deploy-preview-hggbompl.web.app`. Reload the preview and verify its status changes to Firestore connected. The preview deploy command is `firebase hosting:channel:deploy universal-deploy-preview --project intellicross-56608 --expires 7d`. Do not deploy the live channel until you explicitly approve it.

For a custom domain, use **Firebase Console → Hosting → Add custom domain**, enter the domain, add the exact DNS records Firebase provides, and wait until Hosting reports the domain and TLS certificate as active.

### Vercel (Backup)

1. Import the Git repository and set **Root Directory** to the repository root (`.`), not `frontend`.
2. Use Framework Preset **Vite**. The checked-in `vercel.json` installs with `cd frontend && npm ci`, builds with `cd frontend && npm run build`, and publishes `frontend/dist`.
3. Add the environment variables listed below to **Production**, and also **Preview** if preview deployments should connect to Firebase. Redeploy after changing build-time variables.

### Environment Variables

Start from `frontend/.env.example`; it contains placeholders only. Set Firebase values in the host's build environment or in an untracked `frontend/.env.local` for local work:

| Variable | Required | Notes |
| --- | --- | --- |
| `VITE_FIREBASE_API_KEY` | For Firebase | Firebase Web App config; public client value |
| `VITE_FIREBASE_AUTH_DOMAIN` | For Firebase | Usually `<project-id>.firebaseapp.com` |
| `VITE_FIREBASE_PROJECT_ID` | For Firebase | `intellicross-56608` |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | For Firebase | Firebase Web App config |
| `VITE_FIREBASE_APP_ID` | For Firebase | Firebase Web App config |
| `VITE_FIREBASE_MEASUREMENT_ID` | No | Optional Analytics config |
| `VITE_USE_FIREBASE` | No | Defaults to `true`; set `false` for local-only store |
| `VITE_ENABLE_ADMIN` | Production opt-in | Defaults to hidden in production; requires a passcode to show Admin UI |
| `VITE_ADMIN_PASSCODE` | Only if Admin enabled | Shared client-side gate, **not authentication**; visible in the downloaded bundle |
| `VITE_OSRM_URL` | No | Optional OSRM route endpoint; absent value uses local estimated routes |
| `VITE_CLOUDINARY_CLOUD_NAME` / `VITE_CLOUDINARY_UPLOAD_PRESET` | No | Optional unsigned media uploads |
| `VITE_SOUND_MODEL_URL` | No | Optional external sound ONNX model; not required for built-in vision models |
| `VITE_API_URL` / `VITE_WS_URL` | No | Legacy backend only; no localhost fallback is configured |

Never put service-account keys, private keys, or passwords into `VITE_*` variables. Anything with a `VITE_` prefix is shipped to the browser. Do not commit `.env.local`.

### Model Sizes and Host Limits

| Asset | Size |
| --- | ---: |
| `intellicross_india_v2.onnx` | 12,652,083 bytes (12.07 MiB) |
| `intellicross_india_v3.onnx` | 12,652,096 bytes (12.07 MiB) |
| ONNX Runtime JSEP WASM emitted by the build | 29,520,971 bytes (28.13 MiB) |

Both ONNX files are below Firebase Hosting's 2 GB individual-file limit and Vercel Hobby's 100 MB static upload limit. Firebase Hosting currently includes 10 GB of storage and 10 GB/month of CDN transfer; Vercel Hobby currently includes the first 100 GB/month of Fast Data Transfer. These transfer allowances are shared across the account/project and can be consumed by repeat model downloads. No per-file limit problem is expected; monitor transfer use. Sources: [Firebase Hosting quotas](https://firebase.google.com/docs/hosting/usage-quotas-pricing), [Vercel limits](https://vercel.com/docs/limits), and [Vercel fair-use guidelines](https://vercel.com/docs/limits/fair-use-guidelines).

### Browser Support Status

| Browser/device | Status |
| --- | --- |
| VS Code integrated Chromium, desktop | Production preview and `/detect` deep-link/reload tested; v2 and v3 both loaded through WebGPU; camera capture started once; camera/microphone denied messages exercised with a simulated `NotAllowedError` |
| 375 px Playwright viewport emulation | Not conclusive: the integrated browser reported a 515 px CSS document width despite a 375 px Playwright viewport setting. Narrow-phone layout and touch targets still need physical-device verification. |
| Chrome stable, desktop | Not independently tested |
| Edge, desktop | Not tested |
| Firefox, desktop | Not tested |
| Safari, desktop | Not tested |
| Android Chrome | Not tested |
| iOS Safari | Not tested |

Camera and microphone require HTTPS (except secure localhost development) and a user gesture. Browser support is detected at startup; WebGPU/WebGL are optional and WASM is the fallback. Without cross-origin isolation, ONNX Runtime uses one WASM thread and inference may be slower. This app does not require `SharedArrayBuffer` or cross-origin isolation.

### Limitations

- This is a prototype, not a real traffic-control system. Signal changes are simulated; never connect it to live controllers.
- The Admin passcode is checked in client code and can be extracted or bypassed. It does not protect data. Use real Firebase Authentication plus server-verified custom claims and restrictive Firestore rules before storing sensitive data.
- The Firestore rules in this repository locally match all 17 app collections, but their deployed state has not been verified. Review and deploy them explicitly with the command above.
- Hosting covers the static app only. Firestore, map tiles, optional OSRM routing, Google Fonts, optional Cloudinary uploads, and user-provided streams remain external services subject to their own availability, CORS, quotas, and terms.
- The exact browser matrix above is not fully tested. Test camera/microphone permissions and narrow-screen touch targets on physical Android and iOS devices before relying on them.
- The Firebase CLI was not available during this work; no Firebase preview or live deployment was made.
- npm reports 10 unresolved dependency findings after the non-forced audit fix attempt. See [`DEPENDENCY-AUDIT.md`](DEPENDENCY-AUDIT.md); major-version changes were not applied.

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
npm run preview      # Local production preview (SPA fallback and model assets)
```

Firebase Hosting and Vercel compress supported text assets at their CDN edge; no custom compression step is required. ONNX/WASM binaries are served as binary assets with explicit MIME and cache headers.
