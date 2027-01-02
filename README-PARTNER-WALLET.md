# Periyar Taxi — Partner wallet and KMP app

## Integration
These are incremental patches for the existing projects, not replacements for a fresh clone. The partner ZIP is a new standalone KMP project. The backend patch retains the latest supplied Reporting Schedule changes in tripsController. Apply the SQL migration FIRST. Back up the database and source directories. The migration uses CREATE TABLE IF NOT EXISTS and SHOW, not information_schema/PREPARE. The supplied previous dump lacks partner_details, so run the included ensurePartnerProfileColumn script after npm dependencies are available. The script uses SHOW COLUMNS and adds only the missing nullable field.

Set backend .env:
- PARTNER_WALLET_ENABLED=true (only after migration and staging tests)
- PARTNER_JWT_SECRET=<a new independent random secret, at least 32 characters; never reuse JWT_SECRET>
- Existing DB_NAME=periyar_taxi_updated and existing database, payment and Phase 1/2 settings remain unchanged.
To generate a secret: openssl rand -hex 32
Configure verified company UPI through existing Phase 1 finance settings. Without a company UPI destination, online top-up is disabled.

At present, partner access is office-provisioned by partner number and password; no public registration or SMS login. CRM > Partners > Wallet & app > App access. A partner can have many attached vehicles and drivers using your existing owner relationships. To approve top-ups the admin must have payments.manage and branch access; owner directory requires owners.manage. Admin checks actual bank/office receipt, not simply the screenshot.

## Accounting decisions
- Every NEW eligible attached-vehicle ride completed after enablement posts the frozen commission once to its recorded owner. The partner wallet can go below zero (outstanding commission); no new dispatch block is imposed. Existing completed rides and old driver ledger entries are not backfilled or modified.
- Phase 2 uses the frozen Periyar commission; only commission is moved to the partner. Other existing driver wallet obligations (GST/platform fee, if configured) stay with the driver. Legacy tariff path uses the already frozen attached commission rate. No new tax/commission rate is imposed.
- Owner is validated against recorded ride and vehicle; the baseline's existing assignment/business classification restrictions are not changed. Cross-class and multi-driver assignment approval/payment routing must be reviewed separately before extending owner commission to those modes.
- No customer surcharge, earning payout, or automatic bank confirmation. A wallet top-up is prepaid commission credit, NOT a withdrawable earnings balance. Existing driver cash/UPI collection is unchanged.
- Legacy and Phase 2 commission retries do not debit twice. Owner credits and debits are transactional append-only integer-paise entries, with unique reference keys. UPI receipt reference is checked against ride claim records. Approve only after bank reconciliation. Cash receipt references should be unique across branches (include branch/receipt prefix).
- Existing Phase 2 financial adjustments remain PENDING_RECONCILIATION. Deltas distinguish partner commission and driver residual; wallet correction/refund is not automatically posted by this patch. Reconcile before any correction.
- Vehicle applications are pending requests with RC/policy references, dates and details; the CRM checks that the vehicle is already registered and verified in Fleet before application approval. Full KYC uploads, bank verification, agreement signing, inspection management, payouts and native iOS UI are not included. Shared KMP network code targets Android/iOS, Android Compose screens implemented.
- Partner app lists only its own fleet, drivers, completed trips, ledger and applications; passenger contact is not shared. Trip routes are restricted to owner-linked rides. The period aggregates are actual successful collections and recorded commission, NOT net payout. Older historical rides may have no partner ledger entry.

## Suggested staging acceptance checks
1. Import migration twice; tables remain intact. Verify partner_details.
2. Provision two owners; log in as each and verify isolation. Disable/reset the account; old partner token fails.
3. Submit cash top-up ₹1,000; verify balance stays zero until CRM approval; repeat approval and see only one ledger entry.
4. Submit UPI with valid UTR and PNG/JPEG proof; attempt duplicate reference; confirm received once. Verify proof only visible to authorised payment staff.
5. Complete attached car trip with ₹500 fare and configured 10% eligible commission; verify owner wallet -₹50 and no driver commission double charge. Test cash and UPI; actual amount depends on frozen policy and exclusions.
6. Complete company and acting trips; existing accounting is unchanged. Verify old completed trips are never charged retroactively.
7. Submit an application, verify CRM approval blocked before actual vehicle verification; link verified car and approve.
8. Test negative balance, invalid amounts, changing partner, retries, app loss of connection, and branch permissions.
9. Run npm build on CRM and Android Gradle debug build; inspect actual devices. No MySQL instance, Android SDK or project node_modules were available in the execution workspace, so no live schema import, REST E2E or compiled APK validation was performed.

## Local Android build
Use adb reverse tcp:8081 tcp:8081 and Gradle :androidApp:assembleDebug with -PPERIYAR_API_BASE_URL=http://127.0.0.1:8081/api/. The partner debug variant permits cleartext for local development; release uses HTTPS. No password or production secrets are bundled.
