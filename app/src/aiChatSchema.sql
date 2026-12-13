-- AI chat conversations saved for the administrator to review. Personal state
-- kept on this installation only: excluded from portable backups.
CREATE TABLE IF NOT EXISTS ai_chat_conversations (
  id          TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mode_id     TEXT,
  mode_name   TEXT NOT NULL DEFAULT '',
  started_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_chat_conversations_updated
  ON ai_chat_conversations(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_chat_conversations_user
  ON ai_chat_conversations(user_id, updated_at DESC);

-- One row per message, in order. Photos are the data URLs the browser sent.
CREATE TABLE IF NOT EXISTS ai_chat_messages (
  conversation_id TEXT NOT NULL REFERENCES ai_chat_conversations(id) ON DELETE CASCADE,
  position        INTEGER NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content         TEXT NOT NULL DEFAULT '',
  images_json     TEXT NOT NULL DEFAULT '[]',
  model           TEXT,
  created_at      TEXT NOT NULL,
  PRIMARY KEY (conversation_id, position)
);
