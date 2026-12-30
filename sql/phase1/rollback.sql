-- Safe rollback retains additive tables, columns and immutable financial/configuration history.
-- Restore the original application files, then retain this schema. No DROP or data rewrite is required.
SELECT 'Phase 1 schema retained to protect audit and financial history' AS rollback_status;
