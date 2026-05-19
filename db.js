const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'tracker.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('consumable','task')),
    color TEXT NOT NULL DEFAULT '#3498db',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS consumables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    quantity REAL NOT NULL DEFAULT 0,
    unit TEXT NOT NULL DEFAULT 'count',
    decrease_rate REAL NOT NULL DEFAULT 0,
    decrease_interval TEXT NOT NULL DEFAULT 'day'
      CHECK(decrease_interval IN ('day','week','month')),
    alert_threshold REAL NOT NULL DEFAULT 0,
    notes TEXT,
    last_auto_decreased_at TEXT NOT NULL DEFAULT (datetime('now')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT,
    due_date TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'medium'
      CHECK(priority IN ('low','medium','high')),
    recurring_frequency TEXT
      CHECK(recurring_frequency IN ('daily','weekly','monthly')),
    recurring_interval INTEGER NOT NULL DEFAULT 1,
    completed INTEGER NOT NULL DEFAULT 0,
    last_completed_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_consumables_category ON consumables(category_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_category ON tasks(category_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
`);

const seedDefaults = () => {
  const count = db.prepare('SELECT COUNT(*) AS n FROM categories').get().n;
  if (count > 0) return;
  const insert = db.prepare(
    'INSERT INTO categories (name, type, color, sort_order) VALUES (?, ?, ?, ?)'
  );
  const defaults = [
    ['Kitchen', 'consumable', '#10b981', 1],
    ['Bathroom', 'consumable', '#3b82f6', 2],
    ['Cleaning', 'consumable', '#8b5cf6', 3],
    ['Home', 'task', '#f59e0b', 1],
    ['Yard', 'task', '#22c55e', 2],
    ['Maintenance', 'task', '#64748b', 3],
  ];
  const tx = db.transaction(() => defaults.forEach((row) => insert.run(...row)));
  tx();
};
seedDefaults();

const intervalToDays = (interval) =>
  interval === 'week' ? 7 : interval === 'month' ? 30 : 1;

const applyAutoDecrease = () => {
  const items = db
    .prepare('SELECT * FROM consumables WHERE decrease_rate > 0 AND quantity > 0')
    .all();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const update = db.prepare(
    'UPDATE consumables SET quantity = ?, last_auto_decreased_at = ?, updated_at = ? WHERE id = ?'
  );
  const tx = db.transaction(() => {
    for (const item of items) {
      const lastMs = new Date(item.last_auto_decreased_at).getTime();
      const elapsedMs = nowMs - lastMs;
      if (elapsedMs <= 0) continue;
      const ratePerDay = item.decrease_rate / intervalToDays(item.decrease_interval);
      const decrease = ratePerDay * (elapsedMs / 86_400_000);
      if (decrease <= 0) continue;
      const newQty = Math.max(0, item.quantity - decrease);
      update.run(newQty, nowIso, nowIso, item.id);
    }
  });
  tx();
};

const advanceDueDate = (currentDueIso, frequency, interval) => {
  const base = new Date(currentDueIso);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  if (base < today) base.setTime(today.getTime());
  switch (frequency) {
    case 'daily':
      base.setDate(base.getDate() + interval);
      break;
    case 'weekly':
      base.setDate(base.getDate() + 7 * interval);
      break;
    case 'monthly':
      base.setMonth(base.getMonth() + interval);
      break;
  }
  return base.toISOString().slice(0, 10);
};

module.exports = { db, applyAutoDecrease, advanceDueDate, intervalToDays };
