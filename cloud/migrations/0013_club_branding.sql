-- OKKIE. Club op maat. Alleen nieuwe, optionele thema-instellingen; bestaande clubs en resultaten behouden.
-- Licentie wordt uitsluitend door de exploitant beheerd (geen openbare PATCH-route voor licensed_until).
-- Op staging kan CLUB_BRANDING_DEMO=true een voorbeeld tonen; nooit in productieconfig zetten.
CREATE TABLE IF NOT EXISTS club_branding (
  club_id TEXT PRIMARY KEY NOT NULL REFERENCES clubs(id) ON DELETE CASCADE,
  primary_color TEXT NOT NULL DEFAULT '#16374B',
  accent_color TEXT NOT NULL DEFAULT '#CAFA50',
  mode TEXT NOT NULL DEFAULT 'system' CHECK (mode IN ('system', 'dark', 'light')),
  licensed_until TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_by TEXT REFERENCES members(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_club_branding_license ON club_branding(licensed_until);
