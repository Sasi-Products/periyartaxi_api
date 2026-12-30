# Periyar Taxi incremental Phase 1 API

This package is a partial implementation of the master scope. Existing endpoints remain. Authentication is the existing Bearer JWT/session system. New financial administration requires SUPER_ADMIN. Amounts are decimal INR strings, timestamps are ISO 8601 with timezone, IDs retain existing database keys. Screenshot uploads use multipart/form-data. Error responses use the existing `{error,code}` envelope. No client decides the payment amount, recipient, verified status, commission or GST.

## Booking channel

The Customer KMP TaxiApi now uses `/api/mobile/trips` for the existing trips API. That backend mount sets CUSTOMER_MOBILE_APP. The existing `/api/trips` remains CUSTOMER_WEB for customer accounts and ADMIN_CRM for admin roles. Body bookingSource cannot change either channel. Both mounts run the same controllers. This identifies the endpoint/channel; it does not attest the physical device. Configure otherSourcePlatformFees.CUSTOMER_WEB explicitly before enabling the existing financial policy for web bookings. Existing app versions using /api/trips will be classified as web until updated; keep finance off during rollout.

## Payments: /api/phase1/payments

| Method / relative path | Access | Contract |
|---|---|---|
| GET /capabilities | Authenticated | paymentsEnabled, bankFeedEnabled=false |
| GET /destinations?page=1 | Super Admin | Immutable verified destination versions; 100/page |
| POST /destinations | Super Admin | driverId nullable for company, recipient, recipientName, evidenceReference. Verifies by explicit reviewed evidence. Blocks changes during active trips. |
| POST /trips/:id/attempts | Trip customer/assigned driver/Super Admin | requestKey 8–64 characters. Idempotent exact replay for same creator/trip; amount and recipient selected by backend. Requires completed final snapshot and outstanding balance. |
| GET /trips/:id/attempts?page=1 | Same trip access | 50/page, newest first |
| GET /attempts/:id | Same trip access | Attempt plus status history |
| GET /attempts/:id/qr | Same trip access | Authenticated SVG; rejects expired or non-payable workflows |
| POST /attempts/:id/evidence | Same trip access | screenshot file PNG/JPEG <=5 MB, utr, ocrText <=30,000 characters. MIME/signature, hash, duplicate UTR, ownership, amount/recipient consistency checks. Client OCR stays untrusted. |
| GET /attempts/:id/evidence | Same trip access | Latest 50 metadata/OCR records, no storage paths |
| GET /evidence/:id/file | Same trip access | Protected PNG/JPEG, no public URL |
| POST /attempts/:id/driver-confirm | Assigned attached/acting driver | Reports collection; never creates a SUCCESS payment |
| POST /attempts/:id/reconcile | Independent Super Admin | evidenceType=MANUAL_BANK_RECONCILIATION, amount, recipient, utr, reference >=5 characters, notes >=10. Creator/uploader cannot reconcile own attempt. Exact evidence amount and VPA, outstanding and global UTR ownership required. |
| POST /attempts/:id/refund | Same trip access | reason >=5 characters; queues full refund review |
| POST /attempts/:id/refund-reconciled | Independent Super Admin | reference for independently checked full refund. Records existing payment reversal; no automatic bank transfer or wallet/GST reversal. |
| GET /exceptions?page=1&status=OPEN | Super Admin | items,total,page; 50/page |
| POST /exceptions/process | Super Admin | Idempotent due-exception sweep |
| PATCH /exceptions/:id | Super Admin | status OPEN/IN_REVIEW/RESOLVED, assignedTo optional Super Admin ID, resolution >=10 for resolved. Does not mark payment verified. |
| POST /bank-feed | Super Admin | Returns 503: official feed unavailable, disabled. No fabricated bank response. |

Attempt fields: id(UUID), rideId(existing integer), recipient, recipientName, recipientType(COMPANY/DRIVER), amount(decimal string), currency(INR), status, expiresAt, upiUri, createdAt. URI tr identifies the attempt; tn identifies the trip. A payer can alter a UPI-prefilled amount; reconciliation validates actual credit.

Status enum: PAYMENT_INITIATED, QR_GENERATED, AWAITING_PAYMENT, SCREENSHOT_UPLOADED, OCR_PASSED, OCR_FAILED, PAID_PENDING_AUDIT, VERIFIED_PAID, PAYMENT_MISMATCH, PAYMENT_EXPIRED, REFUND_PENDING, REFUNDED, MANUAL_REVIEW_REQUIRED, DRIVER_CONFIRMED. State transitions are checked centrally. No elapsed timeout, screenshot, OCR, or UPI callback establishes credit. PAID_PENDING_AUDIT does not mark the ride PAID or credit a wallet. Operational closure under pending audit is not newly enabled.

The exception worker runs every minute while PHASE1_PAYMENTS_ENABLED=true, uses durable database state, and resumes due items after restart. Global unique attempt/kind constraints prevent duplicate exception rows. The CLI processor is an operational alternative using the same service, not another scheduler or migration.

## Company work: /api/phase1/work

| Method / path | Access | Contract |
|---|---|---|
| GET /drivers/:id | Own company driver/Super Admin | classification, current configuration, historical versions |
| POST /drivers/:id | Super Admin | dailyMinutes(1–1440), shiftStart/shiftEnd(HH:mm), breakMinutes, weeklyHoliday(0=Sunday), hourlyOvertime(default 55.00), monthlySalary(decimal string), employmentStatus ACTIVE/SUSPENDED/TERMINATED, effectiveAt(current/future ISO timestamp) |
| POST /attendance/:id/approve | Super Admin | breakMinutes; completed attendance and historical schedule required |
| GET /payroll/:id/slip | Own company driver/Super Admin | employee, currency, payroll, generatedAt |

Existing /api/attendance/in and /out now serialize per employee; /out finds the open shift across midnight. Existing /mark is audited, invalidates attendance approval and cannot alter attendance covered by approved/paid payroll. Company attendance captures its effective work configuration at check-in. Historical attendance is left PENDING with no invented schedule.

Existing /api/payroll and /auto-draft delegate company drivers to the approved-attendance engine. Super Admin only; calendar month only. Base salary comes from the work version at period start. Mixed mid-month salary rates block automatic calculation until an approved prorating policy is implemented. Input overtime is ignored; server derives overtime separately for each historical shift. Allowances/deductions use existing incentives/deductions fields with audit. No salary advance subledger is implemented. Draft input fingerprints block approval after attendance changes. Unique employee/period constraints prevent duplicates. Existing staff payroll is preserved.
