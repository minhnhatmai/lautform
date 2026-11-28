-- Cloudflare D1 migration for Lautform Community Example Vocabularies
-- Apply locally/remotely with:
--   npx wrangler d1 execute lautform-community --remote --file=migrations/0001_community_words.sql

CREATE TABLE IF NOT EXISTS community_words (
  id TEXT PRIMARY KEY,
  phoneme_id TEXT NOT NULL,
  word TEXT NOT NULL,
  ipa TEXT NOT NULL DEFAULT '',
  meaning_vi TEXT NOT NULL DEFAULT '',
  meaning_de TEXT NOT NULL DEFAULT '',
  meaning_en TEXT NOT NULL DEFAULT '',
  highlighted_grapheme TEXT NOT NULL DEFAULT '',
  contributor_name TEXT NOT NULL DEFAULT 'Community',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_community_words_phoneme_status
  ON community_words (phoneme_id, status);
