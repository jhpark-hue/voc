-- Run explicitly against the intended database before enabling remote model storage.
-- No data is deleted. Existing tables are NOT altered automatically.
BEGIN;
CREATE TABLE IF NOT EXISTS language_models (
  id varchar PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text NOT NULL,
  type text NOT NULL,
  model_path text NOT NULL,
  is_active text NOT NULL DEFAULT 'true',
  priority text NOT NULL DEFAULT 'primary',
  "order" text DEFAULT '0',
  config jsonb,
  description text,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
-- Fail before enabling the feature if an existing schema is incompatible.
SELECT id, name, type, model_path, is_active, priority, "order",
       config->>'provider', description, created_at, updated_at
FROM language_models LIMIT 0;
COMMIT;
