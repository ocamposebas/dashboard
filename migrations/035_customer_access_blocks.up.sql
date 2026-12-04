CREATE TABLE customer_access_blocks (
  id uuid PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('account', 'ip')),
  target text NOT NULL,
  customer_id bigint,
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL,
  revoked_at timestamptz,
  revoked_by text,
  CHECK (kind = 'account' OR customer_id IS NULL)
);

CREATE UNIQUE INDEX customer_access_blocks_active_target
  ON customer_access_blocks (kind, target) WHERE revoked_at IS NULL;
CREATE UNIQUE INDEX customer_access_blocks_active_customer
  ON customer_access_blocks (customer_id) WHERE revoked_at IS NULL AND customer_id IS NOT NULL;
