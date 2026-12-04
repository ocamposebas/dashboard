import { createHmac, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import type { QueryResultRow } from "pg";
import type { Database } from "./database.js";

interface BlockRow extends QueryResultRow {
  id: string;
  kind: "account" | "ip";
  target: string;
  customer_id: string | null;
  customer_name: string | null;
  linked_ip: string | null;
  reason: string;
  created_at: Date;
  created_by: string;
  revoked_at: Date | null;
  revoked_by: string | null;
}

export function normalizeAccessIp(raw: string): string {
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

export function customerAccessEmail(value: unknown): string {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

export function parseCustomerAccessBlock(input: Record<string, unknown>) {
  const kind = input.kind;
  if (kind !== "account" && kind !== "ip") throw new Error("Choose an account or an IP address.");
  const raw = typeof input.target === "string" ? input.target.trim() : "";
  const target = kind === "ip" ? normalizeAccessIp(raw) : customerAccessEmail(raw);
  if (!target) {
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
  private nextIpCleanup = 0;

  constructor(private readonly database: Database) {}

  async rememberVerifiedIp(customerId: number, ip: string): Promise<void> {
    await this.database.query(`
      INSERT INTO customer_verified_access (customer_id, ip) VALUES ($1, $2)
      ON CONFLICT (customer_id) DO UPDATE SET ip = EXCLUDED.ip, last_seen_at = now()
      WHERE customer_verified_access.ip <> EXCLUDED.ip
        OR customer_verified_access.last_seen_at < now() - interval '10 minutes'
    `, [customerId, ip]);
    if (Date.now() >= this.nextIpCleanup) {
      this.nextIpCleanup = Date.now() + 86_400_000;
      try {
        await this.database.query("DELETE FROM customer_verified_access WHERE last_seen_at < now() - interval '30 days'");
      } catch {
        this.nextIpCleanup = Date.now() + 3_600_000;
      }
    }
  }

  async verifiedIp(customerId: number): Promise<{ ip: string; lastSeenAt: string } | null> {
    const { rows } = await this.database.query<{ ip: string; last_seen_at: Date }>(`
      SELECT ip, last_seen_at FROM customer_verified_access
      WHERE customer_id = $1 AND last_seen_at >= now() - interval '30 days'
    `, [customerId]);
    return rows[0] ? { ip: rows[0].ip, lastSeenAt: rows[0].last_seen_at.toISOString() } : null;
  }

  async list() {
    const { rows } = await this.database.query<BlockRow>(`
      SELECT * FROM customer_access_blocks WHERE revoked_at IS NULL
      UNION ALL
      (SELECT * FROM customer_access_blocks WHERE revoked_at IS NOT NULL ORDER BY revoked_at DESC LIMIT 100)
      ORDER BY revoked_at NULLS FIRST, created_at DESC
    `);
    return rows.map((row) => ({
      id: row.id, kind: row.kind, target: row.target, reason: row.reason,
      customerId: row.customer_id ? Number(row.customer_id) : null,
      customerName: row.customer_name,
      linkedIp: row.linked_ip,
      createdAt: row.created_at.toISOString(), createdBy: row.created_by,
      revokedAt: row.revoked_at?.toISOString() ?? null, revokedBy: row.revoked_by,
    }));
  }

  async add(block: ReturnType<typeof parseCustomerAccessBlock>, actor: string, customerName: string | null = null): Promise<boolean> {
    const result = await this.database.query(`
      INSERT INTO customer_access_blocks (id, kind, target, customer_id, reason, created_by, customer_name, linked_ip)
      VALUES ($1, $2, $3, $4, $5, $6, $7, (
        SELECT ip FROM customer_verified_access
        WHERE customer_id = $4 AND last_seen_at >= now() - interval '30 days'
      )) ON CONFLICT DO NOTHING
    `, [randomUUID(), block.kind, block.target, block.customerId, block.reason, actor, customerName]);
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
    const { rows } = await this.database.query<Pick<BlockRow, "kind" | "target" | "customer_id" | "linked_ip">>(`
      SELECT kind, target, customer_id, linked_ip FROM customer_access_blocks WHERE revoked_at IS NULL
    `);
    const emails: string[] = [];
    const ips = new Set<string>();
    const customerIds: string[] = [];
    for (const row of rows) {
      const hash = createHmac("sha256", secret).update(`customer-access|${row.kind}|${row.target}`).digest("hex");
      if (row.kind === "ip") ips.add(hash);
      else {
        emails.push(hash);
        if (row.customer_id) customerIds.push(String(row.customer_id));
        if (row.linked_ip) ips.add(createHmac("sha256", secret).update(`customer-access|ip|${row.linked_ip}`).digest("hex"));
      }
    }
    return { emails, ips: [...ips], customerIds };
  }
}
