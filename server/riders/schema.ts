// Rider operations: additive database objects only (CREATE ... IF NOT EXISTS).
// Nothing here alters or drops an existing table, column or row.
import type Database from "better-sqlite3";

const NOW = `strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`;

export const RIDER_SCHEMA_SQL = `
  -- Application + profile. A rider applicant is first created with role 'customer'
  -- (no rider powers). Approval flips users.role to 'rider'.
  CREATE TABLE IF NOT EXISTS rider_profiles (
    user_id            TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    email              TEXT,
    city               TEXT NOT NULL DEFAULT '',
    vehicle_type       TEXT NOT NULL DEFAULT '',
    vehicle_model      TEXT NOT NULL DEFAULT '',
    vehicle_number     TEXT NOT NULL DEFAULT '',
    license_number     TEXT NOT NULL DEFAULT '',
    zones              TEXT NOT NULL DEFAULT '[]',
    per_delivery_paise INTEGER NOT NULL DEFAULT 0 CHECK (per_delivery_paise >= 0),
    reject_reason      TEXT,
    reviewed_by        TEXT REFERENCES users(id),
    reviewed_at        TEXT,
    applied_at         TEXT NOT NULL DEFAULT (${NOW})
  );

  -- Admin -> rider order offers. History is kept (declined / expired rows stay).
  CREATE TABLE IF NOT EXISTS order_assignments (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id           TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    rider_id           TEXT NOT NULL REFERENCES users(id),
    assigned_by        TEXT REFERENCES users(id),
    status             TEXT NOT NULL DEFAULT 'offered'
                       CHECK (status IN ('offered','accepted','declined','expired','cancelled','completed')),
    rider_amount_paise INTEGER NOT NULL DEFAULT 0 CHECK (rider_amount_paise >= 0),
    decline_reason     TEXT,
    offered_at         TEXT NOT NULL DEFAULT (${NOW}),
    expires_at         TEXT NOT NULL,
    responded_at       TEXT,
    picked_up_at       TEXT,
    delivered_at       TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS one_live_assignment_per_order
    ON order_assignments (order_id) WHERE status IN ('offered','accepted');
  CREATE INDEX IF NOT EXISTS assignments_rider ON order_assignments (rider_id, status);

  -- One row per delivered order: what the rider earned and the cash they collected.
  CREATE TABLE IF NOT EXISTS rider_earnings (
    order_id            TEXT PRIMARY KEY REFERENCES orders(id),
    rider_id            TEXT NOT NULL REFERENCES users(id),
    amount_paise        INTEGER NOT NULL DEFAULT 0,
    cod_collected_paise INTEGER NOT NULL DEFAULT 0,
    delivered_at        TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS earnings_rider ON rider_earnings (rider_id, delivered_at);

  -- Online / offline history (fed by triggers on the existing heartbeat update).
  CREATE TABLE IF NOT EXISTS rider_sessions (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    rider_id     TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    started_at   TEXT NOT NULL,
    last_ping_at TEXT NOT NULL,
    ended_at     TEXT
  );
  CREATE INDEX IF NOT EXISTS sessions_rider ON rider_sessions (rider_id, started_at);

  -- Money the owner pays to the rider, and cash the rider hands back to the owner.
  CREATE TABLE IF NOT EXISTS rider_payouts (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    rider_id     TEXT NOT NULL REFERENCES users(id),
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    note         TEXT NOT NULL DEFAULT '',
    paid_by      TEXT REFERENCES users(id),
    paid_at      TEXT NOT NULL DEFAULT (${NOW})
  );
  CREATE TABLE IF NOT EXISTS rider_cash_deposits (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    rider_id     TEXT NOT NULL REFERENCES users(id),
    amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
    note         TEXT NOT NULL DEFAULT '',
    received_by  TEXT REFERENCES users(id),
    received_at  TEXT NOT NULL DEFAULT (${NOW})
  );
  CREATE INDEX IF NOT EXISTS payouts_rider ON rider_payouts (rider_id, paid_at);
  CREATE INDEX IF NOT EXISTS deposits_rider ON rider_cash_deposits (rider_id, received_at);

  -- Where the rider wants to be paid (value is encrypted like phone numbers).
  CREATE TABLE IF NOT EXISTS rider_payment_methods (
    id          TEXT PRIMARY KEY,
    rider_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type        TEXT NOT NULL CHECK (type IN ('upi','bank')),
    value_enc   TEXT NOT NULL,
    ifsc        TEXT,
    holder_name TEXT,
    label       TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (${NOW})
  );

  -- "Report an issue" from the rider app.
  CREATE TABLE IF NOT EXISTS rider_issues (
    id              TEXT PRIMARY KEY,
    rider_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category        TEXT NOT NULL,
    description     TEXT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved')),
    resolution_note TEXT,
    resolved_by     TEXT REFERENCES users(id),
    resolved_at     TEXT,
    created_at      TEXT NOT NULL DEFAULT (${NOW})
  );

  -- Riders that staff already created (Staff page) count as approved.
  INSERT OR IGNORE INTO rider_profiles (user_id, status)
    SELECT id, 'approved' FROM users WHERE role = 'rider';

  CREATE TRIGGER IF NOT EXISTS trg_rider_profile_on_create
  AFTER INSERT ON users WHEN NEW.role = 'rider'
  BEGIN
    INSERT OR IGNORE INTO rider_profiles (user_id, status) VALUES (NEW.id, 'approved');
  END;

  -- Delivered -> record earnings + cash collected, and close the assignment.
  CREATE TRIGGER IF NOT EXISTS trg_rider_delivered
  AFTER UPDATE OF status ON orders
  WHEN NEW.status = 'delivered' AND OLD.status <> 'delivered' AND NEW.rider_id IS NOT NULL
  BEGIN
    INSERT OR IGNORE INTO rider_earnings (order_id, rider_id, amount_paise, cod_collected_paise, delivered_at)
    VALUES (
      NEW.id,
      NEW.rider_id,
      COALESCE(
        (SELECT NULLIF(rider_amount_paise, 0) FROM order_assignments
          WHERE order_id = NEW.id AND rider_id = NEW.rider_id AND status = 'accepted'
          ORDER BY id DESC LIMIT 1),
        (SELECT NULLIF(per_delivery_paise, 0) FROM rider_profiles WHERE user_id = NEW.rider_id),
        (SELECT CAST(value AS INTEGER) FROM settings WHERE key = 'riderDefaultPaise'),
        0
      ),
      CASE WHEN NEW.payment_method = 'cod' THEN NEW.total_paise ELSE 0 END,
      ${NOW}
    );
    UPDATE order_assignments SET status = 'completed', delivered_at = ${NOW}
      WHERE order_id = NEW.id AND status = 'accepted';
  END;

  CREATE TRIGGER IF NOT EXISTS trg_rider_pickup
  AFTER UPDATE OF status ON orders
  WHEN NEW.status = 'out_for_delivery' AND OLD.status <> 'out_for_delivery'
  BEGIN
    UPDATE order_assignments
      SET status = 'accepted', picked_up_at = ${NOW}, responded_at = COALESCE(responded_at, ${NOW})
      WHERE order_id = NEW.id AND rider_id = NEW.rider_id AND status IN ('offered','accepted');
  END;

  CREATE TRIGGER IF NOT EXISTS trg_rider_order_cancelled
  AFTER UPDATE OF status ON orders
  WHEN NEW.status IN ('cancelled','failed')
  BEGIN
    UPDATE order_assignments SET status = 'cancelled'
      WHERE order_id = NEW.id AND status IN ('offered','accepted');
  END;

  -- Online / offline history, driven by the existing heartbeat UPDATE on users.
  CREATE TRIGGER IF NOT EXISTS trg_rider_presence
  AFTER UPDATE OF is_online, last_seen_at ON users
  WHEN NEW.role = 'rider'
  BEGIN
    UPDATE rider_sessions SET ended_at = last_ping_at
      WHERE rider_id = NEW.id AND ended_at IS NULL
        AND last_ping_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-5 minutes');
    UPDATE rider_sessions SET ended_at = ${NOW}
      WHERE rider_id = NEW.id AND ended_at IS NULL AND NEW.is_online = 0;
    INSERT INTO rider_sessions (rider_id, started_at, last_ping_at)
      SELECT NEW.id, ${NOW}, ${NOW}
      WHERE NEW.is_online = 1
        AND NOT EXISTS (SELECT 1 FROM rider_sessions WHERE rider_id = NEW.id AND ended_at IS NULL);
    UPDATE rider_sessions SET last_ping_at = ${NOW}
      WHERE rider_id = NEW.id AND ended_at IS NULL AND NEW.is_online = 1;
  END;
`;

export function initRiderSchema(db: Database.Database) {
  db.exec(RIDER_SCHEMA_SQL);
}
