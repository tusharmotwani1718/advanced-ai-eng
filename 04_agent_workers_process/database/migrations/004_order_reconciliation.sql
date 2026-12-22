ALTER TABLE shop.orders
    ADD COLUMN IF NOT EXISTS reconciliation_key text;

CREATE UNIQUE INDEX IF NOT EXISTS orders_reconciliation_key_idx
    ON shop.orders (reconciliation_key);

ALTER TABLE "agent-worker".tool_calls
    ADD COLUMN IF NOT EXISTS reconciliation_key text;
