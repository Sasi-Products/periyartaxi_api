# Canonical database migration

Submitted baseline database: `periyar_taxi_updated`. The runner refuses another selected database. It never changes DB_NAME or credentials. The uploaded dump is excluded from all deliverables.

Canonical command, from the verified existing backend root:

```bash
node scripts/master/database.js backup
node scripts/master/database.js preflight
node scripts/master/database.js migrate
node scripts/master/database.js postflight
```

Use one runner. `sql/master/001_master.sql` is its generated reference SQL; do not run it independently. `steps.json` is the sole statement source consumed by the runner. There is no Sequelize sync or independent duplicate migration. The runner uses the project's existing Sequelize/mysql2 connection, an advisory lock, checksummed per-step journal, and the existing periyar_schema_migrations history. This is a custom Sequelize-backed migration, not a sequelize-cli migration.

Preflight checks the exact selected database, baseline tables, signed key types, duplicate payroll employee/period keys, duplicate attendance employee/day keys, and orphan attendance users. Incompatible existing records stop migration; no deletion or invented correction occurs. Records in original tables are counted before and after DDL; stop other writers for the maintenance window. Historical finance, ownership, employment and UPI data are not fabricated or backfilled.

DDL implicitly commits on MySQL/MariaDB. Each completed step is journaled. A crash between DDL and its journal receipt deliberately stops on an unreceipted schema object; investigate the actual schema and backup before resuming. No automatic destructive recovery is used.

New tables:

| Table | Purpose / important constraints |
|---|---|
| phase1_upi_destinations | Append-only verified company/driver UPI versions; sequential ID provides deterministic latest version |
| phase1_payment_attempts | Frozen recipient and expected outstanding; unique request key and verified UTR; ride/user/recipient/payment foreign keys |
| phase1_utr_claims | Global normalized UTR primary key shared by uploads and reconciliation |
| phase1_payment_evidence | Protected file hash, UTR, amount/OCR result; unique file SHA-256 and UTR; attempt/claim/user foreign keys |
| phase1_payment_events | Append-only workflow history |
| phase1_payment_exceptions | Unique attempt/kind, assignee, status and audited resolution |
| phase1_work_versions | Append-only individually effective driver work hours, break, shift, holiday, employment, salary and overtime; unique driver/effective time |
| phase1_master_migration_steps | DDL receipt/checksum history |

Existing attendance gains approval_status=PENDING, approved_break_minutes=0, approved_by, approved_at, schedule_snapshot. Existing payroll gains calculation_snapshot. Both tables gain business-key uniqueness after conflict detection. Payment method ENUM gains UPI without removing existing values. No existing driver/business enum or ID is renamed. New API display labels map COMPANY→COMPANY_DRIVER, ATTACHED→ATTACHED_VEHICLE_DRIVER, ACTING→ACTING_DRIVER while legacy businessModel values remain compatible.

Postflight checks all step receipts/checksums, expected schema objects, and payment relationships. Live DDL, locking and rollback have NOT been executed in the delivery environment: there is no MySQL/MariaDB server. Validate on a protected copy of the actual database before production.

## Backups and rollback

`backup` runs installed mysqldump with --single-transaction --routines --triggers --hex-blob and the current DB connection. Password is passed in the child process environment, never a terminal argument. The timestamped SQL backup remains on your Mac, mode 600, with a SHA-256 sidecar. A dump completion footer and nonempty content are checked; a full restore drill is still required. Stop writes and use InnoDB for consistent backups.

```bash
node scripts/master/database.js rollback
```

This is a data-preserving rollback decision: keep the additive schema and every new financial record, disable the two new feature flags, and restore previous application source via the deployment receipt. It intentionally does not DROP new tables. There is no irreversible deletion in this migration. A full database restore is destructive to post-backup writes and requires an explicitly approved outage/recovery plan, verified backup checksum, and reconciliation/export of all new transactions. Do not run a full restore as an automatic rollback. The update does not include an unattended destructive restore command.
