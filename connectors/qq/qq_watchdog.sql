-- Writers run in their own thread. Readers briefly sharing a page never stall a reply.
PRAGMA busy_timeout=150;
PRAGMA auto_vacuum=INCREMENTAL;
PRAGMA secure_delete=ON;
CREATE TABLE IF NOT EXISTS events (
 id TEXT PRIMARY KEY, kind TEXT NOT NULL, at INTEGER NOT NULL, grp TEXT, body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS event_time ON events(at);
CREATE INDEX IF NOT EXISTS event_kind ON events(kind,at);
