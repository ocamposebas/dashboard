-- Replay the recent window affected by WooCommerce's modified timestamp filter.
UPDATE pep_review_connection
SET cursor_at = GREATEST(enabled_at, LEAST(cursor_at, now() - interval '24 hours'))
WHERE id = 1;
