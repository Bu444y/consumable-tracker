const express = require('express');
const path = require('path');
const { db, applyAutoDecrease, advanceDueDate } = require('./db');

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT) || 3000;
const VALID_UNITS = ['count', 'lbs', 'oz', 'kg', 'g', 'ml', 'l', 'percent'];
const VALID_INTERVALS = ['day', 'week', 'month'];
const VALID_FREQUENCIES = ['daily', 'weekly', 'monthly'];
const VALID_PRIORITIES = ['low', 'medium', 'high'];

const asyncRoute = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

const bad = (res, msg) => res.status(400).json({ error: msg });
const notFound = (res) => res.status(404).json({ error: 'Not found' });

// ---------- Categories ----------

app.get('/api/categories', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM categories ORDER BY type, sort_order, id')
    .all();
  res.json(rows);
});

app.post('/api/categories', (req, res) => {
  const { name, type, color = '#3498db', sort_order = 0 } = req.body || {};
  if (!name || !name.trim()) return bad(res, 'name required');
  if (!['consumable', 'task'].includes(type))
    return bad(res, 'type must be consumable or task');
  const info = db
    .prepare(
      'INSERT INTO categories (name, type, color, sort_order) VALUES (?, ?, ?, ?)'
    )
    .run(name.trim(), type, color, sort_order);
  const row = db.prepare('SELECT * FROM categories WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json(row);
});

app.patch('/api/categories/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM categories WHERE id = ?').get(id);
  if (!existing) return notFound(res);
  const { name, color, sort_order } = req.body || {};
  const next = {
    name: name?.trim() || existing.name,
    color: color || existing.color,
    sort_order: sort_order ?? existing.sort_order,
  };
  db.prepare(
    'UPDATE categories SET name = ?, color = ?, sort_order = ? WHERE id = ?'
  ).run(next.name, next.color, next.sort_order, id);
  res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(id));
});

app.delete('/api/categories/:id', (req, res) => {
  const id = Number(req.params.id);
  const info = db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  if (info.changes === 0) return notFound(res);
  res.json({ ok: true });
});

// ---------- Consumables ----------

const consumableProjection = (row) => {
  if (!row) return row;
  const intervalDays =
    row.decrease_interval === 'week'
      ? 7
      : row.decrease_interval === 'month'
      ? 30
      : 1;
  let empty_date = null;
  if (row.decrease_rate > 0 && row.quantity > 0) {
    const ratePerDay = row.decrease_rate / intervalDays;
    const daysLeft = row.quantity / ratePerDay;
    const d = new Date();
    d.setDate(d.getDate() + Math.floor(daysLeft));
    empty_date = d.toISOString().slice(0, 10);
  }
  return {
    ...row,
    is_low_stock:
      row.alert_threshold > 0 && row.quantity <= row.alert_threshold ? 1 : 0,
    empty_date,
  };
};

app.get('/api/consumables', (req, res) => {
  applyAutoDecrease();
  const rows = db
    .prepare(
      `SELECT c.*, cat.name AS category_name, cat.color AS category_color
       FROM consumables c
       JOIN categories cat ON cat.id = c.category_id
       ORDER BY c.name COLLATE NOCASE`
    )
    .all();
  res.json(rows.map(consumableProjection));
});

app.post('/api/consumables', (req, res) => {
  const {
    category_id,
    name,
    quantity = 0,
    unit = 'count',
    decrease_rate = 0,
    decrease_interval = 'day',
    alert_threshold = 0,
    notes = null,
  } = req.body || {};
  if (!name || !name.trim()) return bad(res, 'name required');
  if (!category_id) return bad(res, 'category_id required');
  if (!VALID_UNITS.includes(unit)) return bad(res, 'invalid unit');
  if (!VALID_INTERVALS.includes(decrease_interval))
    return bad(res, 'invalid decrease_interval');
  const cat = db.prepare('SELECT id, type FROM categories WHERE id = ?').get(category_id);
  if (!cat || cat.type !== 'consumable')
    return bad(res, 'category_id must refer to a consumable category');
  const info = db
    .prepare(
      `INSERT INTO consumables
       (category_id, name, quantity, unit, decrease_rate, decrease_interval, alert_threshold, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      category_id,
      name.trim(),
      Number(quantity) || 0,
      unit,
      Number(decrease_rate) || 0,
      decrease_interval,
      Number(alert_threshold) || 0,
      notes
    );
  const row = db.prepare('SELECT * FROM consumables WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json(consumableProjection(row));
});

app.patch('/api/consumables/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM consumables WHERE id = ?').get(id);
  if (!existing) return notFound(res);
  const body = req.body || {};
  if (body.unit && !VALID_UNITS.includes(body.unit)) return bad(res, 'invalid unit');
  if (body.decrease_interval && !VALID_INTERVALS.includes(body.decrease_interval))
    return bad(res, 'invalid decrease_interval');
  if (body.category_id) {
    const cat = db
      .prepare('SELECT id, type FROM categories WHERE id = ?')
      .get(body.category_id);
    if (!cat || cat.type !== 'consumable')
      return bad(res, 'category_id must refer to a consumable category');
  }
  const next = {
    category_id: body.category_id ?? existing.category_id,
    name: body.name?.trim() || existing.name,
    quantity:
      body.quantity !== undefined ? Number(body.quantity) : existing.quantity,
    unit: body.unit || existing.unit,
    decrease_rate:
      body.decrease_rate !== undefined
        ? Number(body.decrease_rate)
        : existing.decrease_rate,
    decrease_interval: body.decrease_interval || existing.decrease_interval,
    alert_threshold:
      body.alert_threshold !== undefined
        ? Number(body.alert_threshold)
        : existing.alert_threshold,
    notes: body.notes !== undefined ? body.notes : existing.notes,
  };
  db.prepare(
    `UPDATE consumables SET
       category_id = ?, name = ?, quantity = ?, unit = ?,
       decrease_rate = ?, decrease_interval = ?, alert_threshold = ?,
       notes = ?, last_auto_decreased_at = datetime('now'),
       updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    next.category_id,
    next.name,
    next.quantity,
    next.unit,
    next.decrease_rate,
    next.decrease_interval,
    next.alert_threshold,
    next.notes,
    id
  );
  const row = db.prepare('SELECT * FROM consumables WHERE id = ?').get(id);
  res.json(consumableProjection(row));
});

app.delete('/api/consumables/:id', (req, res) => {
  const info = db.prepare('DELETE FROM consumables WHERE id = ?').run(req.params.id);
  if (info.changes === 0) return notFound(res);
  res.json({ ok: true });
});

app.post('/api/consumables/:id/use', (req, res) => {
  const id = Number(req.params.id);
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount <= 0)
    return bad(res, 'amount must be a positive number');
  const existing = db.prepare('SELECT * FROM consumables WHERE id = ?').get(id);
  if (!existing) return notFound(res);
  const newQty = Math.max(0, existing.quantity - amount);
  db.prepare(
    `UPDATE consumables SET quantity = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(newQty, id);
  res.json(consumableProjection(db.prepare('SELECT * FROM consumables WHERE id = ?').get(id)));
});

app.post('/api/consumables/:id/refill', (req, res) => {
  const id = Number(req.params.id);
  const amount = Number(req.body?.amount);
  if (!Number.isFinite(amount) || amount < 0)
    return bad(res, 'amount must be a non-negative number');
  const existing = db.prepare('SELECT * FROM consumables WHERE id = ?').get(id);
  if (!existing) return notFound(res);
  db.prepare(
    `UPDATE consumables SET quantity = ?, last_auto_decreased_at = datetime('now'),
       updated_at = datetime('now') WHERE id = ?`
  ).run(amount, id);
  res.json(consumableProjection(db.prepare('SELECT * FROM consumables WHERE id = ?').get(id)));
});

// ---------- Tasks ----------

app.get('/api/tasks', (req, res) => {
  const rows = db
    .prepare(
      `SELECT t.*, cat.name AS category_name, cat.color AS category_color
       FROM tasks t JOIN categories cat ON cat.id = t.category_id
       ORDER BY t.completed, t.due_date, t.id`
    )
    .all();
  res.json(rows);
});

app.post('/api/tasks', (req, res) => {
  const {
    category_id,
    title,
    description = null,
    due_date,
    priority = 'medium',
    recurring_frequency = null,
    recurring_interval = 1,
  } = req.body || {};
  if (!title || !title.trim()) return bad(res, 'title required');
  if (!category_id) return bad(res, 'category_id required');
  if (!due_date) return bad(res, 'due_date required');
  if (!VALID_PRIORITIES.includes(priority)) return bad(res, 'invalid priority');
  if (recurring_frequency && !VALID_FREQUENCIES.includes(recurring_frequency))
    return bad(res, 'invalid recurring_frequency');
  const cat = db.prepare('SELECT id, type FROM categories WHERE id = ?').get(category_id);
  if (!cat || cat.type !== 'task')
    return bad(res, 'category_id must refer to a task category');
  const info = db
    .prepare(
      `INSERT INTO tasks
       (category_id, title, description, due_date, priority,
        recurring_frequency, recurring_interval)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      category_id,
      title.trim(),
      description,
      due_date,
      priority,
      recurring_frequency,
      Math.max(1, Number(recurring_interval) || 1)
    );
  res.status(201).json(
    db.prepare('SELECT * FROM tasks WHERE id = ?').get(info.lastInsertRowid)
  );
});

app.patch('/api/tasks/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!existing) return notFound(res);
  const body = req.body || {};
  if (body.priority && !VALID_PRIORITIES.includes(body.priority))
    return bad(res, 'invalid priority');
  if (
    body.recurring_frequency !== undefined &&
    body.recurring_frequency !== null &&
    !VALID_FREQUENCIES.includes(body.recurring_frequency)
  )
    return bad(res, 'invalid recurring_frequency');
  if (body.category_id) {
    const cat = db
      .prepare('SELECT id, type FROM categories WHERE id = ?')
      .get(body.category_id);
    if (!cat || cat.type !== 'task')
      return bad(res, 'category_id must refer to a task category');
  }
  const next = {
    category_id: body.category_id ?? existing.category_id,
    title: body.title?.trim() || existing.title,
    description: body.description !== undefined ? body.description : existing.description,
    due_date: body.due_date || existing.due_date,
    priority: body.priority || existing.priority,
    recurring_frequency:
      body.recurring_frequency !== undefined
        ? body.recurring_frequency
        : existing.recurring_frequency,
    recurring_interval:
      body.recurring_interval !== undefined
        ? Math.max(1, Number(body.recurring_interval) || 1)
        : existing.recurring_interval,
  };
  db.prepare(
    `UPDATE tasks SET category_id = ?, title = ?, description = ?, due_date = ?,
       priority = ?, recurring_frequency = ?, recurring_interval = ?,
       updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    next.category_id,
    next.title,
    next.description,
    next.due_date,
    next.priority,
    next.recurring_frequency,
    next.recurring_interval,
    id
  );
  res.json(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
});

app.delete('/api/tasks/:id', (req, res) => {
  const info = db.prepare('DELETE FROM tasks WHERE id = ?').run(req.params.id);
  if (info.changes === 0) return notFound(res);
  res.json({ ok: true });
});

app.post('/api/tasks/:id/complete', (req, res) => {
  const id = Number(req.params.id);
  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id);
  if (!task) return notFound(res);
  const nowIso = new Date().toISOString();
  if (task.recurring_frequency) {
    const nextDue = advanceDueDate(
      task.due_date,
      task.recurring_frequency,
      task.recurring_interval
    );
    db.prepare(
      `UPDATE tasks SET due_date = ?, last_completed_at = ?, completed = 0,
         updated_at = datetime('now') WHERE id = ?`
    ).run(nextDue, nowIso, id);
  } else {
    db.prepare(
      `UPDATE tasks SET completed = 1, last_completed_at = ?,
         updated_at = datetime('now') WHERE id = ?`
    ).run(nowIso, id);
  }
  res.json(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
});

app.post('/api/tasks/:id/uncomplete', (req, res) => {
  const id = Number(req.params.id);
  const info = db
    .prepare(
      `UPDATE tasks SET completed = 0, last_completed_at = NULL,
         updated_at = datetime('now') WHERE id = ?`
    )
    .run(id);
  if (info.changes === 0) return notFound(res);
  res.json(db.prepare('SELECT * FROM tasks WHERE id = ?').get(id));
});

// ---------- Static frontend ----------

app.get('/health', (req, res) =>
  res.json({ status: 'ok', time: new Date().toISOString() })
);

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) =>
  res.sendFile(path.join(__dirname, 'public', 'index.html'))
);

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Internal error' });
});

setInterval(applyAutoDecrease, 15 * 60 * 1000).unref();

const server = app.listen(PORT, '0.0.0.0', () =>
  console.log(`consumable-tracker listening on http://0.0.0.0:${PORT}`)
);

const shutdown = () => {
  console.log('Shutting down…');
  server.close(() => {
    db.close();
    process.exit(0);
  });
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
