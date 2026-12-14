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
CREATE TABLE IF NOT EXISTS download_pages(
 app INTEGER PRIMARY KEY REFERENCES apps, revision INTEGER NOT NULL, draft TEXT NOT NULL,
 draftPack TEXT REFERENCES deliveries(token) ON DELETE SET NULL,
 token TEXT UNIQUE, live TEXT, livePack TEXT REFERENCES deliveries(token) ON DELETE SET NULL,
 liveRevision INTEGER, publishedAt INTEGER
);
CREATE TABLE IF NOT EXISTS rules(
 id INTEGER PRIMARY KEY, app INTEGER REFERENCES apps, kind TEXT, value TEXT, note TEXT, created INTEGER, expires INTEGER, ipKey TEXT,
 UNIQUE(app,kind,value)
);
CREATE TABLE IF NOT EXISTS trial_codes(
 id INTEGER PRIMARY KEY, app INTEGER NOT NULL REFERENCES apps, issuer TEXT NOT NULL,
 digest TEXT NOT NULL UNIQUE, sealed BLOB, name TEXT NOT NULL, note TEXT NOT NULL,
 starts INTEGER NOT NULL, ends INTEGER, minutes INTEGER NOT NULL, quota INTEGER NOT NULL,
 used INTEGER NOT NULL DEFAULT 0, perDevice INTEGER NOT NULL, gap INTEGER NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1, deleted INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS trial_by_app ON trial_codes(app,id);
CREATE INDEX IF NOT EXISTS trial_by_issuer ON trial_codes(app,issuer,id);
CREATE TABLE IF NOT EXISTS trial_claims(
 id INTEGER PRIMARY KEY, code INTEGER NOT NULL REFERENCES trial_codes, device TEXT NOT NULL,
 proof TEXT NOT NULL, started INTEGER NOT NULL, expires INTEGER NOT NULL, terminated INTEGER
);
CREATE INDEX IF NOT EXISTS claim_by_code ON trial_claims(code,id);
CREATE INDEX IF NOT EXISTS claim_by_device ON trial_claims(code,device,id);
CREATE TABLE IF NOT EXISTS trials(app INTEGER,device TEXT,started INTEGER,until INTEGER,PRIMARY KEY(app,device));
CREATE TABLE IF NOT EXISTS instances(
 token TEXT PRIMARY KEY, card INTEGER REFERENCES cards, device TEXT, instance TEXT, seen INTEGER,
 UNIQUE(card,device,instance)
);
CREATE INDEX IF NOT EXISTS instances_recent ON instances(seen,card,device);
CREATE INDEX IF NOT EXISTS plans_app ON plans(app,id);
CREATE TABLE IF NOT EXISTS usage_start(id INTEGER PRIMARY KEY CHECK(id=1),started INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS usage_daily(
 app INTEGER NOT NULL REFERENCES apps, day INTEGER NOT NULL, issuer TEXT NOT NULL,
 kind TEXT NOT NULL, subject TEXT NOT NULL, region TEXT NOT NULL,
 PRIMARY KEY(app,day,kind,subject,issuer,region)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS usage_agent ON usage_daily(app,issuer,day,kind,subject);
CREATE INDEX IF NOT EXISTS usage_region ON usage_daily(app,day,region,subject) WHERE kind='devices';
CREATE INDEX IF NOT EXISTS usage_agent_region ON usage_daily(app,issuer,day,region,subject) WHERE kind='devices';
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
CREATE TABLE IF NOT EXISTS backup_settings(
 id INTEGER PRIMARY KEY CHECK(id=1),
 frequency TEXT NOT NULL DEFAULT 'daily' CHECK(frequency IN ('off','hourly','daily','weekly')),
 hour INTEGER NOT NULL DEFAULT 3 CHECK(hour BETWEEN 0 AND 23),
 minute INTEGER NOT NULL DEFAULT 0 CHECK(minute BETWEEN 0 AND 59),
 weekday INTEGER NOT NULL DEFAULT 1 CHECK(weekday BETWEEN 1 AND 7),
 keep INTEGER NOT NULL DEFAULT 14 CHECK(keep BETWEEN 1 AND 365),
 maxDays INTEGER NOT NULL DEFAULT 0 CHECK(maxDays BETWEEN 0 AND 3650),
 remote INTEGER NOT NULL DEFAULT 0 CHECK(remote IN (0,1)),
 due INTEGER, keyHash TEXT
);
CREATE TABLE IF NOT EXISTS backup_jobs(
 id INTEGER PRIMARY KEY, started INTEGER NOT NULL, finished INTEGER,
 source TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
 file TEXT UNIQUE, bytes INTEGER, checksum TEXT, remote INTEGER NOT NULL,
 removed INTEGER, scratch TEXT
);
CREATE INDEX IF NOT EXISTS backup_retained ON backup_jobs(id DESC) WHERE file IS NOT NULL AND removed IS NULL;
CREATE TABLE IF NOT EXISTS admin_security(
 admin INTEGER PRIMARY KEY REFERENCES admins ON DELETE CASCADE,
 identity TEXT UNIQUE NOT NULL DEFAULT (lower(hex(randomblob(16)))),
 secret BLOB, last_step INTEGER, emergency TEXT, last_ip TEXT,
 required INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0
);
CREATE TRIGGER IF NOT EXISTS new_admin_security AFTER INSERT ON admins BEGIN
 INSERT INTO admin_security(admin) VALUES(NEW.id);
END;
CREATE TABLE IF NOT EXISTS recovery_codes(
 admin INTEGER REFERENCES admins ON DELETE CASCADE, digest TEXT NOT NULL, PRIMARY KEY(admin,digest)
);
CREATE TABLE IF NOT EXISTS audit_events(
 id INTEGER PRIMARY KEY, time INTEGER NOT NULL, actor TEXT NOT NULL, identity TEXT NOT NULL,
 app INTEGER, operation TEXT NOT NULL, target INTEGER, count INTEGER NOT NULL,
 result TEXT NOT NULL, address TEXT NOT NULL, detail TEXT NOT NULL, alert INTEGER NOT NULL,
 mac TEXT NOT NULL, region TEXT, geoSource TEXT
);
CREATE INDEX IF NOT EXISTS audit_time ON audit_events(time DESC,id DESC);
CREATE INDEX IF NOT EXISTS audit_owner ON audit_events(identity,time DESC,id DESC);
CREATE INDEX IF NOT EXISTS audit_app ON audit_events(app,time DESC,id DESC);
CREATE INDEX IF NOT EXISTS audit_action ON audit_events(operation,time DESC,id DESC);
CREATE INDEX IF NOT EXISTS audit_actor ON audit_events(actor,time DESC,id DESC);
CREATE INDEX IF NOT EXISTS audit_target ON audit_events(target,time DESC,id DESC);
CREATE INDEX IF NOT EXISTS audit_result ON audit_events(result,time DESC,id DESC);
CREATE INDEX IF NOT EXISTS audit_alert ON audit_events(id DESC) WHERE alert=1;
CREATE TABLE IF NOT EXISTS audit_head(id INTEGER PRIMARY KEY CHECK(id=1),seq INTEGER NOT NULL,mac TEXT NOT NULL);
