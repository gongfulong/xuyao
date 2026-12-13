PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS admins(
 id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, password TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS apps(
 id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, code TEXT UNIQUE NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1, ttl INTEGER NOT NULL DEFAULT 180,
 version TEXT DEFAULT '', minimum TEXT DEFAULT '', url TEXT DEFAULT '', notice TEXT DEFAULT ''
);
-- No rows means all software, never additional administrative privileges.
CREATE TABLE IF NOT EXISTS admin_apps(
 admin INTEGER NOT NULL REFERENCES admins ON DELETE CASCADE,
 app INTEGER NOT NULL REFERENCES apps,
 PRIMARY KEY(admin,app)
);
CREATE TABLE IF NOT EXISTS plans(
 id INTEGER PRIMARY KEY, app INTEGER REFERENCES apps NOT NULL, name TEXT NOT NULL,
 days INTEGER NOT NULL, devices INTEGER NOT NULL, price INTEGER NOT NULL, UNIQUE(app,name)
);
CREATE TABLE IF NOT EXISTS cards(
 id INTEGER PRIMARY KEY, plan INTEGER REFERENCES plans NOT NULL,
 digest TEXT UNIQUE NOT NULL, label TEXT NOT NULL, note TEXT NOT NULL,
 created INTEGER NOT NULL, activated INTEGER, expires INTEGER,
 frozen INTEGER DEFAULT 0, deleted INTEGER, sold INTEGER
);
CREATE INDEX IF NOT EXISTS by_plan ON cards(plan);
CREATE TABLE IF NOT EXISTS card_activity(
 card INTEGER PRIMARY KEY REFERENCES cards ON DELETE CASCADE, issuer TEXT, last_login INTEGER
);
-- Removing an agent detaches ownership. A reused login name or ID cannot inherit cards.
CREATE TABLE IF NOT EXISTS agent_cards(
 card INTEGER PRIMARY KEY REFERENCES cards ON DELETE CASCADE,
 agent INTEGER NOT NULL REFERENCES admins ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS cards_by_agent ON agent_cards(agent);
CREATE TABLE IF NOT EXISTS bindings(
 card INTEGER REFERENCES cards NOT NULL, device TEXT NOT NULL, token TEXT UNIQUE,
 seen INTEGER, PRIMARY KEY(card,device)
);
CREATE TABLE IF NOT EXISTS blocked(
 id INTEGER PRIMARY KEY, app INTEGER REFERENCES apps NOT NULL, device TEXT NOT NULL,
 note TEXT NOT NULL, UNIQUE(app,device)
);
CREATE TABLE IF NOT EXISTS logs(
 id INTEGER PRIMARY KEY, app INTEGER REFERENCES apps, time INTEGER NOT NULL, actor TEXT NOT NULL, event TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS app_logs ON logs(app,id);
CREATE TABLE IF NOT EXISTS wallets(
 id INTEGER PRIMARY KEY REFERENCES admins ON DELETE CASCADE,
 balance INTEGER NOT NULL DEFAULT 0 CHECK(balance>=0), spent INTEGER DEFAULT 0,
 rate INTEGER DEFAULT 10000, note TEXT DEFAULT '', disabled INTEGER DEFAULT 0,
 rights TEXT DEFAULT '[]', selection TEXT DEFAULT 'all'
);
INSERT OR IGNORE INTO wallets(id) SELECT id FROM admins;
CREATE TABLE IF NOT EXISTS ledger(
 id INTEGER PRIMARY KEY, agent INTEGER REFERENCES admins ON DELETE SET NULL, name TEXT,
 time INTEGER, delta INTEGER, balance INTEGER, note TEXT, app INTEGER
);
CREATE TABLE IF NOT EXISTS vouchers(
 id INTEGER PRIMARY KEY, digest TEXT UNIQUE, label TEXT, amount INTEGER, note TEXT,
 created INTEGER, redeemed INTEGER, who TEXT, revoked INTEGER
);
CREATE TABLE IF NOT EXISTS versions(
 id INTEGER PRIMARY KEY, app INTEGER REFERENCES apps, number TEXT, enabled INTEGER, notice TEXT,
 expires INTEGER, seen INTEGER, UNIQUE(app,number)
);
CREATE TABLE IF NOT EXISTS deliveries(
 id INTEGER PRIMARY KEY, app INTEGER REFERENCES apps, title TEXT, created INTEGER, token TEXT UNIQUE,
 files TEXT, payload BLOB
);
CREATE TABLE IF NOT EXISTS rules(
 id INTEGER PRIMARY KEY, app INTEGER REFERENCES apps, kind TEXT, value TEXT, note TEXT, created INTEGER, expires INTEGER,
 UNIQUE(app,kind,value)
);
CREATE TABLE IF NOT EXISTS trials(app INTEGER,device TEXT,started INTEGER,until INTEGER,PRIMARY KEY(app,device));
CREATE TABLE IF NOT EXISTS instances(
 token TEXT PRIMARY KEY, card INTEGER REFERENCES cards, device TEXT, instance TEXT, seen INTEGER,
 UNIQUE(card,device,instance)
);
CREATE TABLE IF NOT EXISTS removal(id INTEGER PRIMARY KEY, app INTEGER, actor TEXT, time INTEGER);
CREATE TRIGGER IF NOT EXISTS end_sessions AFTER UPDATE OF token ON bindings
WHEN NEW.token IS NULL AND OLD.token IS NOT NULL BEGIN
 DELETE FROM instances WHERE card=OLD.card AND device=OLD.device AND token=OLD.token;
END;
CREATE TRIGGER IF NOT EXISTS clear_sessions AFTER DELETE ON bindings BEGIN
 DELETE FROM instances WHERE card=OLD.card AND device=OLD.device;
END;
CREATE TABLE IF NOT EXISTS customers(
 app INTEGER NOT NULL REFERENCES apps, name TEXT NOT NULL, password TEXT NOT NULL,
 card INTEGER UNIQUE NOT NULL REFERENCES cards ON DELETE CASCADE,
 PRIMARY KEY(app,name)
);
CREATE INDEX IF NOT EXISTS ledger_agent ON ledger(agent,id);
CREATE TABLE IF NOT EXISTS export_key(id INTEGER PRIMARY KEY CHECK(id=1),fingerprint TEXT NOT NULL);
-- v2 binds a signing identity to each activation, removed on unbind.
CREATE TABLE IF NOT EXISTS signing_identity(
 id INTEGER PRIMARY KEY CHECK(id=1), pin TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS request_nonces(
 nonce TEXT PRIMARY KEY, expires INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS nonce_expiry ON request_nonces(expires);
CREATE TABLE IF NOT EXISTS device_proofs(
 card INTEGER NOT NULL, device TEXT NOT NULL, pin TEXT NOT NULL,
 PRIMARY KEY(card,device),
 FOREIGN KEY(card,device) REFERENCES bindings(card,device) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS logs_by_app_time ON logs(app,time);
