# Service Workspace
GET /api/trips/service-workspace requires existing trips.view permission and an admin session. Branch admins are always scoped to their branch. Super admins can select a branch.
Query: from, to (YYYY-MM-DD inclusive IST booking creation dates, max 366 days), service (LOCAL, LOCAL_PACKAGE, OUTSTATION, VALET, DRIVER_RENT, OTHER or empty), status (existing ride statuses or ACTIVE), payment (UNPAID/PARTIAL/PAID), q (trip ID, route, customer/primary driver name), sort (newest/oldest/fare/scheduled), page and limit (1-100), branchId (super admin only).
Summary counts are period/branch totals across services, independent of table filters. Completed gross fare is the sum of recorded final fares, not revenue or bank receipts. Driver shown is primary recorded driver, required driver count is demand not actual assigned driver count. Full historical driver and ride details are accessible via existing details.
No schema change. Run the read-only SQL verification separately if desired.
Test: node --test tests/serviceWorkspacePolicy.test.js
Full MySQL integration not executed. Existing car intelligence controller/routes also included for compatibility.
