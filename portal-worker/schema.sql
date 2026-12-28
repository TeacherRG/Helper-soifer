-- База общего портала изделий (Cloudflare D1). Повторный запуск ничего не ломает.
CREATE TABLE IF NOT EXISTS sofers (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  slug       TEXT NOT NULL UNIQUE,          -- адрес страницы софера: ?sofer=slug
  name       TEXT NOT NULL,                 -- имя, которое видят покупатели
  key_hash   TEXT NOT NULL UNIQUE,          -- SHA-256 ключа софера; сам ключ не хранится
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id            TEXT PRIMARY KEY,
  sofer_id      INTEGER NOT NULL REFERENCES sofers(id),
  title         TEXT NOT NULL,
  type          TEXT NOT NULL,
  status        TEXT NOT NULL,
  klaf_batch_id TEXT NOT NULL DEFAULT '',
  dio_batch_id  TEXT NOT NULL DEFAULT '',
  magia_summary TEXT NOT NULL DEFAULT '',
  price         TEXT NOT NULL DEFAULT '',
  photo_data    TEXT NOT NULL DEFAULT '',
  updated_at    TEXT NOT NULL,
  updated_ts    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS items_by_sofer ON items(sofer_id, updated_ts DESC);
CREATE INDEX IF NOT EXISTS items_by_time ON items(updated_ts DESC);

CREATE TABLE IF NOT EXISTS requests (
  id         TEXT PRIMARY KEY,
  sofer_id   INTEGER NOT NULL REFERENCES sofers(id),
  item_id    TEXT NOT NULL,
  item_title TEXT NOT NULL,
  buyer_name TEXT NOT NULL,
  contact    TEXT NOT NULL,
  comment    TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,                 -- ISO-время UTC
  created_ts INTEGER NOT NULL,
  ip_hash    TEXT NOT NULL DEFAULT ''        -- только для ограничения частоты заявок
);
CREATE INDEX IF NOT EXISTS requests_by_sofer ON requests(sofer_id, created_ts DESC);
CREATE INDEX IF NOT EXISTS requests_by_ip ON requests(ip_hash, created_ts);

-- Заявки соферов на регистрацию: софер оставляет имя и контакт, администратор одобряет и выдаёт ключ.
CREATE TABLE IF NOT EXISTS applications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  contact    TEXT NOT NULL,
  about      TEXT NOT NULL DEFAULT '',
  lang       TEXT NOT NULL DEFAULT '',
  status     TEXT NOT NULL DEFAULT 'new',   -- new | approved | rejected
  slug       TEXT NOT NULL DEFAULT '',      -- страница софера после одобрения
  created_at TEXT NOT NULL,
  created_ts INTEGER NOT NULL,
  ip_hash    TEXT NOT NULL DEFAULT ''        -- только для ограничения частоты заявок
);
CREATE INDEX IF NOT EXISTS applications_by_status ON applications(status, created_ts DESC);
CREATE INDEX IF NOT EXISTS applications_by_ip ON applications(ip_hash, created_ts);

-- Общая база почерков: снимки настроечных мезуз из приложения «Кабинет софера» (сами файлы — в R2, привязка KTAV).
-- Без имён и контактов: ктав, метка набора (случайная, одна на установку приложения), номер мезузы в наборе.
CREATE TABLE IF NOT EXISTS ktav_photos (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ktav       TEXT NOT NULL,                 -- ari | beit-yosef | chabad | velish
  r2_key     TEXT NOT NULL,
  size       INTEGER NOT NULL,
  set_id     TEXT NOT NULL,
  n          INTEGER NOT NULL,
  hash       TEXT NOT NULL UNIQUE,          -- тот же снимок второй раз не хранится
  created_at TEXT NOT NULL,
  created_ts INTEGER NOT NULL,
  ip_hash    TEXT NOT NULL DEFAULT ''        -- только для ограничения частоты
);
CREATE INDEX IF NOT EXISTS ktav_photos_by_ktav ON ktav_photos(ktav, created_ts DESC);
CREATE INDEX IF NOT EXISTS ktav_photos_by_ip ON ktav_photos(ip_hash, created_ts);
