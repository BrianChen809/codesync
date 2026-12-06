CREATE TABLE IF NOT EXISTS documents (
  id text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS document_updates (
  id bigserial PRIMARY KEY,
  document_id text NOT NULL REFERENCES documents(id),
  update_hash text NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, update_hash)
);
CREATE INDEX IF NOT EXISTS document_updates_replay ON document_updates(document_id, id);
