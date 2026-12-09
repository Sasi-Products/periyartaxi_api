# Periyar Taxi — Depot-to-Depot Outstation Upgrade

This is a **changed-files-only update** to the current backend that already contains
Operations 2026, Trip Timing, Fleet, Customers, and Driver Onboarding updates.
No full-project files, lockfile, `node_modules`, or secrets are included.

## 1. New Outstation distance rule (both bands)

`billableKm = emptyPickupKm + verifiedPassengerKm + emptyReturnKm`

- **Empty pickup:** Google Routes road distance from the branch's *explicitly set depot* to pickup.
- **Passenger journey:** planned routed distance when quoting; after completion, full pickup-to-drop GPS distance or approved odometer reading including passenger detours. For round trip, it includes outward AND passenger return legs.
- **Empty return:** Google Routes road distance from final passenger drop back to the same depot. If the actual drop differs from the booked location, the operator must use **Trip Details → Depot-to-Depot → Choose actual drop on map**.
- **Below 100 km:** the existing short-band minimum fare and extra-km/time rules, determined by **total billable KM**.
- **100 km and above:** the existing long-band per-km and extra-time rules, determined by **total billable KM**.
- **No multiplier:** new trips never multiply their complete route distance. Existing pre-upgrade ride pricing snapshots keep their legacy calculation.

Example: passenger 140 km including a Sankagiri detour, 0 empty pickup, 100 km mapped empty return → 240 billable km; at ₹13/km → ₹3,120 before other charges.

For a passenger getting down 10 km before Erode Bus Stand, the final 10 km is still included as mapped empty return.

**Time charges:** passenger trip elapsed time continues to govern hourly overages; this update changes distance billing, not the approved-waiting workflow.

## 2. Apply DB migration once

Back up the database first. Choose **one** method (both are idempotent):

A. Terminal, from your *complete existing backend root*:

```bash
node scripts/migrateDepotDistance.js
```

B. phpMyAdmin: select `periyar_taxi` and import `sql/depot_to_depot_migration.sql` (also supplied as a standalone download).

This adds three nullable branch fields and six nullable ride fields. It does not migrate/reprice historical rides or overwrite pricing JSON.

## 3. Configure depot per branch (mandatory)

Super Admin → **Branches & Service Boundaries** → select the branch → **Pick Outstation depot** on map → enter depot name/address → **Save branch**. Example name: `Erode Bus Stand`. **Do not assume the local service boundary center is the operating depot.** Without an explicitly selected depot, the new Outstation quote rejects with HTTP 422.

## 4. End-of-trip process

- Driver/passenger OTP and GPS lifecycle stay unchanged.
- GPS/odometer passenger kilometres must cover **pickup to actual passenger drop**, not depot-to-depot (to avoid double charging).
- Where GPS coverage is insufficient, operator verifies passenger distance via the existing odometer review with a reason.
- If the passenger gets down at a different place, operator picks the **actual drop** on the Trip Details map and enters an audit reason. New route from that location to depot is calculated.
- If Google can't calculate the changed return route, status becomes `REQUIRES_RETURN_ROUTE_REVIEW` and new cash/Razorpay settlement is blocked until routing succeeds. This is deliberate to avoid charging a speculative return distance.
- Planned empty legs remain Google Routes estimates; fleet odometer history should record the vehicle's real depot journey separately. No guarantee of metered GPS distance without sufficient tracking.

## 5. Changes / endpoints

- `GET/POST/PATCH /api/branches` adds `depotLat`, `depotLng`, `depotAddress`.
- `POST /api/trips/quote` includes `estimate.depotDistance` and top-level `billableKm` for Outstation.
- `POST /api/trips` stores distance components in the Ride row and the immutable quote snapshot.
- `PATCH /api/trips/:id/actual-dropoff` requires admin `trips.override` and a 12+ character reason.
- `POST /api/trips/:id/distance/verify` continues to verify **passenger-only** distance.
- On completion, `ride.metadata.timing.depotDistance` and `rides.depot_*` contain final figures and their verification status.

## 6. Test

```bash
npm run check
node --test tests/depotDistance.test.js
npm test
npm run dev
```

Test one booking below 100 **total depot km**, another above, a detour, and an early drop. Use the current Google Routes server key; do not store it in React.

**Note:** Changing the actual final drop recalculates fare. Review payment records if a customer has already paid; this update does not automatically create refunds or extra payment captures.
