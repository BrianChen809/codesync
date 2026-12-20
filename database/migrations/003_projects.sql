CREATE TABLE projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE members (
  project uuid REFERENCES projects(id) ON DELETE CASCADE,
  account uuid REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK(role IN ('editor','viewer')),
  PRIMARY KEY(project,account)
);
CREATE INDEX member_projects ON members(account);
ALTER TABLE documents ADD COLUMN project uuid REFERENCES projects(id) ON DELETE CASCADE,
  ADD COLUMN path text NOT NULL DEFAULT 'main.ts',
  ADD COLUMN archived boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX project_path ON documents(project,lower(path)) WHERE NOT archived;
