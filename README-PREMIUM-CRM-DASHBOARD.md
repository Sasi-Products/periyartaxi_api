# Dashboard API update
Merge into the existing backend project root. Keep existing .env, settings, and database. No new database tables or columns: the supplied 30 Dec 2026 08:47:36 export contains all columns used by the read-only queries. Do not import the full SQL dump or run a reset.
 
GET /api/analytics/workspace?from=YYYY-MM-DD&to=YYYY-MM-DD&branchId=... 
Requires dashboard.view. ADMIN always scoped to own branch (no override by query); SUPER_ADMIN may select branch or leave it empty for central statistics. Date range inclusive, 1–366 days. Compares equally long previous period. The period is defined by ride creation date, which is distinct from trip completion date, collection date and company revenue. Gross fare sums completed rides' final fares only, excluding missing fares. Pickup addresses and recent booking details require trips.view. Named driver rankings require drivers.manage, hr.view or analytics.view.
 
GET /api/analytics/workspace/live?branchId=...
Requires dashboard.view AND locations.view. Uses valid confirmed manual driver positions preferentially, otherwise fresh GPS, with approved, enabled, active and available drivers only. Limited to 1000 markers. 
API responses are private/no-store. All DB queries are SELECT statements and no mutation endpoints were changed.
 
Verification: npm test (298 passed, including 4 new dashboard-specific tests). SQL column names were checked against the supplied dump, not executed against a live database. Deploy backend before frontend. Existing Node requirement >=22.16.0. No migration needed.
