-- Enable Row Level Security on all tables.
-- The app connects as the `postgres` superuser via Supabase pooler,
-- which bypasses RLS. These policies are defense-in-depth: they block
-- access via Supabase anon/authenticated roles, Dashboard SQL editor
-- with non-superuser roles, or any direct connection that isn't the
-- service role.

-- ── Enable RLS ──
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE boards ENABLE ROW LEVEL SECURITY;
ALTER TABLE assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_billing ENABLE ROW LEVEL SECURITY;

-- ── Policies: owner can read/write their own rows ──
-- Uses current_setting('app.user_id') which must be set per-request
-- if accessed through a non-superuser role in the future.

DROP POLICY IF EXISTS "Users can access own workspaces" ON workspaces;
CREATE POLICY "Users can access own workspaces"
  ON workspaces FOR ALL
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

DROP POLICY IF EXISTS "Users can access own projects" ON projects;
CREATE POLICY "Users can access own projects"
  ON projects FOR ALL
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

DROP POLICY IF EXISTS "Users can access own boards" ON boards;
CREATE POLICY "Users can access own boards"
  ON boards FOR ALL
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

DROP POLICY IF EXISTS "Users can access own assets" ON assets;
CREATE POLICY "Users can access own assets"
  ON assets FOR ALL
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

DROP POLICY IF EXISTS "Users can access own articles" ON articles;
CREATE POLICY "Users can access own articles"
  ON articles FOR ALL
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

-- Public articles: anyone can read published articles
DROP POLICY IF EXISTS "Anyone can read published articles" ON articles;
CREATE POLICY "Anyone can read published articles"
  ON articles FOR SELECT
  USING (public_share_id IS NOT NULL AND published_at IS NOT NULL);

DROP POLICY IF EXISTS "Users can access own agents" ON agents;
CREATE POLICY "Users can access own agents"
  ON agents FOR ALL
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));

DROP POLICY IF EXISTS "Users can access own billing" ON user_billing;
CREATE POLICY "Users can access own billing"
  ON user_billing FOR ALL
  USING (user_id = current_setting('app.user_id', true))
  WITH CHECK (user_id = current_setting('app.user_id', true));
