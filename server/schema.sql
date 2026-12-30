CREATE TABLE IF NOT EXISTS members (
 id text PRIMARY KEY, phone text NOT NULL UNIQUE, password_hash text,
 active boolean NOT NULL DEFAULT false,
 balance integer NOT NULL DEFAULT 5 CHECK(balance>=0),
 held integer NOT NULL DEFAULT 0 CHECK(held BETWEEN 0 AND balance),
 created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS codes (
 phone text PRIMARY KEY, digest text NOT NULL, attempts integer NOT NULL DEFAULT 0,
 issued timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
 digest text PRIMARY KEY, owner text NOT NULL REFERENCES members, expires timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
CREATE INDEX IF NOT EXISTS session_owner ON sessions(owner);
CREATE INDEX IF NOT EXISTS codes_expiry ON codes(expires);
CREATE TABLE IF NOT EXISTS invites (
 code text PRIMARY KEY, issuer text NOT NULL REFERENCES members,
 claimant text UNIQUE REFERENCES members, used timestamptz, created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS brands (
 id text PRIMARY KEY, owner text NOT NULL REFERENCES members,
 name text NOT NULL, industry text NOT NULL, kind text NOT NULL,
 audience text NOT NULL, samples text NOT NULL, voice text NOT NULL,
 modified timestamptz NOT NULL DEFAULT now(), UNIQUE(owner,id)
);
ALTER TABLE brands ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS jobs (
 id text PRIMARY KEY, owner text NOT NULL REFERENCES members, brand text NOT NULL,
 request_id text NOT NULL, parent text REFERENCES jobs,
 payload jsonb NOT NULL, status text NOT NULL CHECK(status IN ('queued','running','done','failed')),
 result text, error text, created timestamptz NOT NULL DEFAULT now(), started timestamptz,
 FOREIGN KEY(owner,brand) REFERENCES brands(owner,id), UNIQUE(owner,request_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS rewrite_once ON jobs(parent) WHERE status<>'failed';
CREATE INDEX IF NOT EXISTS queue ON jobs(status,created);
CREATE INDEX IF NOT EXISTS history ON jobs(owner,brand,created DESC);
-- Only pre-upgrade snapshots contain these duplicate fields. Keep originals in jobs.result.
CREATE INDEX IF NOT EXISTS jobs_legacy_references ON jobs(id)
 WHERE payload ?| ARRAY['samples','voice','original'];
CREATE TABLE IF NOT EXISTS orders (
 id text PRIMARY KEY, owner text NOT NULL REFERENCES members,
 channel text NOT NULL, units int NOT NULL CHECK(units BETWEEN 1 AND 1000),
 request_id text NOT NULL, receipt text, status text NOT NULL DEFAULT 'pending', checkout jsonb,
 created timestamptz NOT NULL DEFAULT now(), paid timestamptz, checked timestamptz,
 UNIQUE(owner,request_id), UNIQUE(channel,receipt)
);
-- Existing orders remain queryable. Completing a payment always wins over a lease.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS next_check_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS lease text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS checkout_at timestamptz;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS method text;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS payer_ip text;
CREATE INDEX IF NOT EXISTS orders_due ON orders(next_check_at,id)
 WHERE status IN ('checking','pending','creating','retryable');
CREATE INDEX IF NOT EXISTS order_history ON orders(owner,created DESC);
UPDATE orders SET next_check_at=coalesce(checked,created) + interval '15 seconds',
 checkout_at=CASE WHEN checkout IS NOT NULL THEN created END,
 method=CASE WHEN channel='wechat' AND checkout ? 'url' THEN 'h5'
             WHEN channel='wechat' THEN 'native' ELSE 'page' END,
 status=CASE WHEN checkout IS NULL THEN 'checking' ELSE 'pending' END
 WHERE status='pending' AND next_check_at IS NULL;
CREATE TABLE IF NOT EXISTS ledger (
 ref text PRIMARY KEY, owner text NOT NULL REFERENCES members, delta integer NOT NULL,
 reason text NOT NULL, created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS receipts ON ledger(owner,created DESC);
