CREATE TABLE users (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT        NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  email      TEXT        NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_uq ON users (lower(email));

CREATE TABLE chats (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type       TEXT        NOT NULL CHECK (type IN ('direct', 'group')),
  name       TEXT,                       -- group chats only
  -- "<smaller-uuid>:<larger-uuid>" for 1:1 chats. UNIQUE => exactly one chat per pair,
  -- even under concurrent "create" calls and regardless of (A,B) vs (B,A) order.
  direct_key TEXT UNIQUE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chats_shape CHECK (
    (type = 'direct' AND direct_key IS NOT NULL AND name IS NULL) OR
    (type = 'group'  AND direct_key IS NULL     AND name IS NOT NULL)
  )
);

CREATE TABLE chat_members (
  chat_id   UUID        NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id   UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role      TEXT        NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id)
);
-- "List my chats" starts from user_id, the PK only covers chat_id-first lookups.
CREATE INDEX chat_members_user_idx ON chat_members (user_id);
