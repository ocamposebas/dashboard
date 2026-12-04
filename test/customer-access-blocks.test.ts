import assert from "node:assert/strict";
import test from "node:test";
import { CustomerAccessBlocks, parseCustomerAccessBlock } from "../src/server/customerAccessBlocks.js";
import type { Database } from "../src/server/database.js";

test("normalizes exact account and IP blocks and requires a reason", () => {
  assert.deepEqual(parseCustomerAccessBlock({ kind: "account", target: " Shopper@Example.com ", reason: " Chargeback review ", customerId: 42 }), {
    kind: "account", target: "shopper@example.com", reason: "Chargeback review", customerId: 42,
  });
  assert.equal(parseCustomerAccessBlock({ kind: "ip", target: "::FFFF:203.0.113.24", reason: "Chargeback review" }).target, "203.0.113.24");
  assert.equal(parseCustomerAccessBlock({ kind: "ip", target: "2001:0db8:0000::1", reason: "Chargeback review" }).target, "2001:db8::1");
  assert.throws(() => parseCustomerAccessBlock({ kind: "ip", target: "203.0.113.0/24", reason: "Chargeback review" }), /one valid IPv4/);
  assert.throws(() => parseCustomerAccessBlock({ kind: "account", target: "shopper@example.com", reason: "  " }), /Enter a reason/);
});

test("storefront enforcement snapshot keeps reasons and original targets private", async () => {
  const database = { query: async (sql: string) => {
    assert.match(sql, /WHERE revoked_at IS NULL/);
    return { rows: [
      { kind: "account", target: "shopper@example.com", customer_id: "42", linked_ip: "203.0.113.24" },
      { kind: "ip", target: "203.0.113.24", customer_id: null },
    ] };
  } } as unknown as Database;
  const snapshot = await new CustomerAccessBlocks(database).enforcementSnapshot("test-secret");
  assert.deepEqual(snapshot.customerIds, ["42"]);
  assert.equal(snapshot.ips.length, 1);
  assert.match(snapshot.emails[0]!, /^[0-9a-f]{64}$/);
  assert.match(snapshot.ips[0]!, /^[0-9a-f]{64}$/);
  assert.doesNotMatch(JSON.stringify(snapshot), /shopper@example.com|203\.0\.113\.24|reason/);
});
