ALTER TABLE customer_access_blocks
  ADD COLUMN customer_name text,
  ADD COLUMN linked_ip text CHECK (kind = 'account' OR linked_ip IS NULL);

CREATE TABLE customer_verified_access (
  customer_id bigint PRIMARY KEY CHECK (customer_id > 0),
  ip text NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customer_verified_access_last_seen ON customer_verified_access (last_seen_at);
