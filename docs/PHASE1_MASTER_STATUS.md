# Actual delivery status — partial implementation

Date: 26 December 2026 (Asia/Kolkata). This package is NOT the completed Phase 1 master system and is not approved for production activation. Financial flags default off. The work extends the submitted projects; it does not replace them.

| Requirement | Status and exact remaining scope |
|---|---|
| 1 Driver classifications | Existing COMPANY/ATTACHED/ACTING/REVIEW_REQUIRED preserved. Existing classification/owner screens and hooks retained; new display-label mapping and company-only work/payroll endpoints. Full end-to-end app classification management not validated. |
| 2 Working hours | Implemented individually effective work versions, shift start/end, breaks, weekly holiday, employment and minute rate; CRM forms and company Android view. Work schedules are information/payroll snapshots; shift rota planning is not complete. |
| 3 Attendance/payroll | Implemented transactional overnight clocking, correction audit, approval, historical schedule snapshots, server overtime, monthly draft fingerprint, payment transitions, duplicate constraints, JSON salary slip and Android view. Salary advance ledger, itemized allowance/deduction approvals, PDF slips and historical proration remain unfinished. |
| 4 Acting service | Existing DRIVER_RENT booking/dispatch and hourly fare engine retained; payment screens integrate the new UPI flow. Full acting extension/waiting/cancellation remuneration workflow not completed. |
| 5 Ownership | Existing owners, assignments, trip owner snapshots retained. Complete vehicle ownership transfer history and owner reporting not added. |
| 6 Wallet | Existing wallet and trip obligation modules retained. No complete immutable wallet ledger upgrade, previous/new-balance ledger metadata, configurable negative balance policy or administrative compensating-posting workflow was implemented here. |
| 7 Commission/platform fee | Existing effective settings and integer-paise engine retained. Mobile route now establishes booking source on the backend. Existing per-trip obligation deduction retained. Full ledger component separation and approved settlement-base reconciliation remain unfinished. |
| 8 GST | Existing effective fare policy and CA activation guard retained. No new separate GST ledger, statutory report, refund tax memo or CA approval workflow was completed. Do not treat proposed 5% as activated tax. |
| 9 Fare engine | Existing centralized paise engine and snapshots retained. Boundary component survives final recomputation. Full component refund/configuration UI remains incomplete. |
| 10 Payment recipient | Implemented versioned independently verified company/driver destinations and frozen attempt recipient; missing destination blocks payment. Live recipient validation by bank is not available. |
| 11 UPI QR | Implemented exact backend outstanding amount, unique attempts, URI, protected SVG, expiry enforcement, retry and Android QR/intents. A URI cannot guarantee payment or zero MDR. |
| 12 OCR/evidence | Implemented authenticated PNG/JPEG uploads, file hash, UTR registry, amount/recipient OCR consistency, protected download and status history; Android ML Kit code added. Native iOS OCR/UI and structured transaction-date extraction are unfinished. Client OCR remains untrusted. |
| 13 Bank reconciliation | Disabled official-feed endpoint plus independent manual reconciliation. No official Canara feed credentials or signed feed contract supplied; no SMS/email ingestion was implemented. |
| 14 Exception queue | Implemented DB-backed due processing, restart recovery, unique exception keys, assignment/review audit and CRM queue. No automatic verification or operational paid-pending closure. Unmatched external bank credits cannot be queued until a bank ingestion adapter exists. |
| 15 Settlements | NOT implemented beyond inherited settlement configuration. Ten-day generation/approval/collections/statements and reconciliation against per-trip wallet deductions remain unfinished. No settlement deduction is posted by this update. |
| 16 Boundary pickup | Implemented feature-gated road-boundary intersection and last outbound crossing, edge containment, explicit branch policy, Google road-tail distance, quote/final-fare component integration. Synthetic tests pass; live Google Routes, overlapping real polygons, road snapping and regression fare approval remain unvalidated. Existing empty return pricing is preserved. |
| 17 Database/API | Additive canonical migration, pre/postflight, history, foreign keys, duplicate checks, existing RBAC/JWT, atomic payment services and protected uploads implemented. Live migration/concurrent MySQL behavior not tested. Existing wallet immutability gaps remain. |
| 18 CRM | Existing React/Vite architecture retained. Added real financial-control payments, UPI, evidence review, exceptions, company schedule/attendance controls. All requested wallet/owner/settlement/tax/report screens were not completed. |
| 19 Customer KMP | Shared UPI DTO/client, dedicated mobile route, Android QR/UPI/evidence/ML Kit/UTR/refund status integrated into existing trip detail. Android compilation blocked; native iOS payment UI not implemented. |
| 20 Driver KMP | Shared payment APIs, Android trip-completion/history QR/evidence/driver confirmation and company work/payroll panel. Company Finance avoids attached wallet UI. Full owner settlements/acting extensions/iOS screens unfinished. |
| 21 Cross-project | New routes/DTOs/role gates and existing IDs checked statically and with backend HTTP smoke tests. Full four-project authenticated device/database integration not executed. |
| 22 Validation | See TEST_REPORT.md. No Android, iOS, live bank, live Google route, DB migration or real DB race-condition success is claimed. |
| 23 Database delivery | Complete incremental package for the delivered features only; uploaded production dump excluded. Pre-existing ambiguous records remain unmodified. |
| 24–26 Packaging/commands | Four delta project ZIPs plus migration and documentation ZIPs, Python zipfile, path/hash verification, individual macOS apply commands and exact module/APK metadata discovery. |
| 27 Backup/rollback | Per-file originals and config backups, source receipts, new-file removal and post-install-edit protection. Schema rollback retains financial data. |
| 28 Environment | New additions file only; existing .env, DB identity, ports, JWT, keys and release URLs preserved. Driver debug API override added, defaults unchanged. |
| 29 Deployment | Database-first controlled rollout, source backups and validations, features kept off until acceptance. |
| 30 Production safety | No fabricated bank credit or tax activation. Remaining ledger/settlement/GST gaps mean full production readiness is NOT established. |

## External access and configuration

No verified company Canara UPI ID, recipient verification evidence, official banking API contract/credentials or CA approval was supplied. No live Google Routes configuration was available to the execution environment. New payment initiation requires completed existing financial snapshots, which in turn require approved configured fare rules and the existing finance flag. Acting commission/rate/minimum duration remain explicit business settings; no arbitrary 10% acting commission is introduced.

Unknown existing driver employment/ownership is not classified. Existing attendance is not approved retroactively or assigned invented schedules. For new company payroll, configure salary/work versions before the payroll month starts. Mixed salary changes within a month and old rows without a work snapshot are blocked rather than silently prorated.

Android additions require com.google.mlkit:text-recognition:16.0.1 and com.google.zxing:core:3.5.3. Backend adds qrcode 1.5.4 and its generated lockfile. Other package/framework versions are preserved. The Android and iOS dependency graph could not be resolved in this environment.
