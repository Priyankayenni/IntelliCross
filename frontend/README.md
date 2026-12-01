# IntelliCross Frontend

React + Vite static web app. Built-in ONNX vision models and ONNX Runtime WebAssembly assets are served from this app's own origin. Firebase is optional at build time; without its `VITE_FIREBASE_*` configuration, the app uses local demo data.

## Local Development

```bash
npm ci
npm run dev
```

Configure Firebase or optional service endpoints in an untracked `.env.local`, using `.env.example` as the placeholder template. No local backend is required for the static app.

## Routes and Model Assets

URL-backed pages include `/detect`, `/sound`, `/driver`, `/hospital`, `/data-studio`, and `/model-manager`. Static-host rewrites are provided in the repository's Firebase/Vercel configs and `public/_redirects`.

The built-in models live in `public/models/`. The Vite build emits ONNX Runtime's WASM binary as a same-origin asset. See the repository-root [README](../README.md) for deployment instructions, environment variables, model sizes, browser support status, and limitations.

## Checks

```bash
npm run test:run
npm run typecheck
npm run lint
npm run build
npm run preview
```
