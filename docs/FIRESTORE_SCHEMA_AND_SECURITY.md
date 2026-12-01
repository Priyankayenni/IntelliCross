# IntelliCross Firestore Data Model & Honest Security Notes

## Collections (17 Total)
1. `hospitals` — Emergency department capability, specialty tags, real-time `availableEmergencyBeds`, `verified` flag.
2. `signals` — Simulated intersection signal states (`simulatedOnly: true` enforced in rules).
3. `corridors` — Ordered list of intersection nodes and active emergency vehicles.
4. `vehicles` — Multi-vehicle live state, priority score, severity, assigned hospital, route coordinates, ETA, next turn, and re-route reason.
5. `alerts` — Multi-modal alerts with `confidenceTier` and plain-language `plainReason`.
6. `detections` — Vision detection records with box coordinates, tracking ID, multi-frame confirmation count, clues, and model version.
7. `incidents` — Chronological incident timelines per dispatch.
8. `contactLogs` — Audit logs for Call 108, Call 112, and hospital notifications.
9. `users` — Anonymous Auth UID keyed role + accessibility settings (`language`, `textSize`, `simpleMode`, `reduceMotion`, `darkMode`).
10. `datasets` — Dataset versions, source-group split rules, frozen test group IDs, and licence summaries.
11. `images` — Training frame metadata, pHash near-duplicate hash, consent/licence, face/plate blur flags, and external media URL (Cloudinary or local IndexedDB — never requiring Firebase Blaze Storage).
12. `labels` — Normalized YOLO bounding boxes, pre-label provenance, condition tags (`far`, `blurry`, `night`, `rain`, `hidden`), hard-negative flags, and labeller/reviewer audit fields.
13. `audioClips` — Siren analysis clips (`clipUrl` is enforced to be empty/null in Firestore rules unless `consentGranted == true`).
14. `models` — Registered ONNX model versions (`candidate`, `active`, `previous`, `archived`).
15. `modelEvaluations` — Frozen test-set precision, recall, mAP50, mAP50-95, per-condition recall, confusion matrix, and false alarms/hour.
16. `feedback` — Operator/user "Was this correct? Yes/No" feedback queued for Data Studio review.
17. `classRegistry` — Dynamic vehicle class definitions (enables adding new emergency classes without code changes).

## What Firestore Rules CAN and CANNOT Protect Without Real Login

### What the rules protect:
- Every read/write requires a valid Firebase Anonymous Auth session (`request.auth != null`).
- Strict field types, enum membership, coordinate bounds, and string/list size limits prevent malformed writes and spam payloads.
- Signals must always have `simulatedOnly == true`.
- Raw audio URLs cannot be stored in `audioClips` unless `consentGranted == true`.
- Role-scoped write checks prevent accidental edits across Operator, Driver, Hospital, and Admin collections during normal app use.

### What the rules CANNOT protect without real authentication:
- Because there is **no password login**, any user with browser Developer Tools can write their own `users/{uid}` document and set `role: "admin"`, gaining write access to Admin collections.
- **Mitigation implemented in IntelliCross**:
  1. Set `VITE_ENABLE_ADMIN=false` on public Vercel builds so Admin routes, Data Studio, Model Manager, and the Simulator are completely omitted from public access.
  2. When `VITE_ENABLE_ADMIN=true` on a private Admin build, gate Admin access behind `VITE_ADMIN_PASSCODE`.
  3. Before storing real patient/field operational data in production, upgrade Admin and Hospital Staff accounts to Firebase Email/Password or Google Auth with server-set Custom Claims.
