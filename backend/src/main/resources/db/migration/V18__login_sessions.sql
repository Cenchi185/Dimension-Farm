CREATE TABLE login_sessions (
    id uuid PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    refresh_hash char(64) NOT NULL UNIQUE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX login_sessions_expiry ON login_sessions(expires_at);
CREATE UNIQUE INDEX users_nickname_lower ON users(lower(nickname));
