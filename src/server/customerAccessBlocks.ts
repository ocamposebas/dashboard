import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { QueryResultRow } from "pg";
import type { Database } from "./database.js";

interface BlockRow extends QueryResultRow {
  id: string;
  kind: "account" | "ip";
  target: string;
  customer_id: string | null;
  reason: string;
  created_at: Date;
  created_by: string;
  revoked_at: Date | null;
  revoked_by: string | null;
}

function normalizeIp(raw: string): string {
  if (raw.includes("%")) return "";
  if (isIP(raw) === 4) return raw;
  if (isIP(raw) !== 6) return "";
  const canonical = new URL(`http://[${raw}]/`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (!mapped) return canonical;
  const first = Number.parseInt(mapped[1]!, 16);
  const last = Number.parseInt(mapped[2]!, 16);
  return [first >> 8, first & 255, last >> 8, last & 255].join(".");
}

export function parseCustomerAccessBlock(input: Record<string, unknown>) {
  const kind = input.kind;
  if (kind !== "account" && kind !== "ip") throw new Error("Choose an account or an IP address.");
  const raw = typeof input.target === "string" ? input.target.trim() : "";
  const target = kind === "ip" ? normalizeIp(raw) : raw.toLowerCase();
  if (!target || (kind === "account" && (target.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)))) {
    throw new Error(kind === "ip" ? "Enter one valid IPv4 or IPv6 address." : "Enter a valid customer email.");
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < 3 || reason.length > 500 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(reason)) {
    throw new Error("Enter a reason between 3 and 500 characters.");
  }
  const customerId = kind === "account" && typeof input.customerId === "number" &&
    Number.isSafeInteger(input.customerId) && input.customerId > 0 ? input.customerId : null;
  return { kind, target, reason, customerId };
}

export class CustomerAccessBlocks {
  constructor(private readonly database: Database) {}

  async list() {
    const { rows } = await this.database.query<BlockRow>(`
      SELECT * FROM customer_access_blocks WHERE revoked_at IS NULL
      UNION ALL
      (SELECT * FROM customer_access_blocks WHERE revoked_at IS NOT NULL ORDER BY revoked_at DESC LIMIT 100)
      ORDER BY revoked_at NULLS FIRST, created_at DESC
    `);
    return rows.map((row) => ({
      id: row.id, kind: row.kind, target: row.target, reason: row.reason,
      createdAt: row.created_at.toISOString(), createdBy: row.created_by,
      revokedAt: row.revoked_at?.toISOString() ?? null, revokedBy: row.revoked_by,
    }));
  }

  async add(block: ReturnType<typeof parseCustomerAccessBlock>, actor: string): Promise<boolean> {
    const result = await this.database.query(`
      INSERT INTO customer_access_blocks (id, kind, target, customer_id, reason, created_by)
      VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING
    `, [randomUUID(), block.kind, block.target, block.customerId, block.reason, actor]);
    return result.rowCount === 1;
  }

  async revoke(id: string, actor: string): Promise<boolean> {
    const result = await this.database.query(`
      UPDATE customer_access_blocks SET revoked_at = now(), revoked_by = $2
      WHERE id = $1 AND revoked_at IS NULL
    `, [id, actor]);
    return result.rowCount === 1;
  }

  async enforcementSnapshot(secret: string) {
    const { rows } = await this.database.query<Pick<BlockRow, "kind" | "target" | "customer_id">>(`
      SELECT kind, target, customer_id FROM customer_access_blocks WHERE revoked_at IS NULL
    `);
    const emails: string[] = [];
    const ips: string[] = [];
    const customerIds: string[] = [];
    for (const row of rows) {
      const hash = createHmac("sha256", secret).update(`customer-access|${row.kind}|${row.target}`).digest("hex");
      if (row.kind === "ip") ips.push(hash);
      else {
        emails.push(hash);
        if (row.customer_id) customerIds.push(String(row.customer_id));
      }
    }
    return { emails, ips, customerIds };
  }
}
