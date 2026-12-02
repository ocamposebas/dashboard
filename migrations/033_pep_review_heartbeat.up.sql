ALTER TABLE pep_review_connection
  ADD COLUMN last_heartbeat_at timestamptz,
  ADD COLUMN heartbeat_error text;
