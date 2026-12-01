# Frontend Dependency Audit

Audit performed on 2026-12-01 with Node.js 24.19.0 and npm 11.17.0 in `frontend/`.

`npm audit fix` (without `--force`) made no changes. The lockfile remains unchanged. The current report contains 10 findings: 3 moderate, 5 high, and 2 critical. `npm audit --omit=dev` reports four high findings in the Firebase dependency graph.

| Package | Severity | Exposure | Finding and available fix |
| --- | --- | --- | --- |
| `firebase` | High | Production dependency; aggregate finding through Firestore | Inherits the Firestore/gRPC advisories below. npm offers `firebase@9.14.0`, a major downgrade from 11.10.0; do not apply without API and data-path review. |
| `@firebase/firestore` | High | Production dependency graph; the app imports the modular browser SDK | Depends on vulnerable `@grpc/grpc-js`. The cited TLS certificate authorization issue is in the Node gRPC implementation and is not expected to execute in this static browser client, but remains in the production dependency audit. Updating Firebase across a major version is the offered remediation. |
| `@firebase/firestore-compat` | High | Transitive production dependency; no compat API is explicitly imported by the app | Same Firestore/gRPC chain. Review package/tree-shaking before treating it as reachable browser code. npm's proposed Firebase downgrade is major. |
| `@grpc/grpc-js` | High | Transitive dependency; Node/server transport, not used as the browser's Firestore transport | `GHSA-m9gg-hp2v-232j` and `GHSA-f596-whhp-79r4`; affected versions are `<=1.13.5`. Firebase currently resolves 1.9.16 under its `~1.9.0` range. Updating Firebase or applying a reviewed transitive override is required; no override was applied. |
| `vite` | High | Development server/build-time only; not shipped as a runtime server | Multiple advisories including Windows `launch-editor` issues and dev-server path/middleware issues. npm offers Vite 8.4.0, a major upgrade from 5.4.21. The dev server was changed to bind locally with default host checks, reducing network exposure but not removing the advisories. |
| `esbuild` | Moderate | Build/dev-server tooling only | `GHSA-67mh-4wv8-2f99`; a website can send requests to an exposed dev server and read responses. npm offers Vite 8.4.0, a major upgrade. Local-only Vite binding mitigates remote exposure from this setup. |
| `@vitest/mocker` | Moderate | Test tooling only | `GHSA-82fw-gwwq-j7x9` and `GHSA-qxg6-89mg-rqv8` cover mock path traversal/file access and code injection. npm offers Vitest 5.1.2, a major upgrade. |
| `vite-node` | Moderate | Test tooling only | Inherits Vite advisories through Vitest. npm offers Vitest 5.1.2, a major upgrade. |
| `vitest` | Critical | Test tooling only; no Vitest UI server is configured in the project scripts | Includes `GHSA-5xrq-8626-4rwp` and the mocker/tinypool chain. npm offers Vitest 5.1.2, a major upgrade; review Vitest/Vite compatibility and rerun the suite before adopting. |
| `tinypool` | Critical | Test worker tooling only | `GHSA-5gmw-xhrv-c9v3` and `GHSA-85c8-ppgw-ccpr` describe prototype-pollution-to-RCE paths in worker options. npm offers Vitest 5.1.2, a major upgrade. |

No major upgrades or forced audit fixes have been applied. A production-only static deployment does not run Vite or Vitest, but build and test environments still install those packages. The Firebase dependency graph remains in the production audit; npm's suggested Firebase downgrade needs explicit approval and compatibility testing.