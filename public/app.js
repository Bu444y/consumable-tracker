const api = {
  get: (p) => fetch(p).then(handle),
  post: (p, b) =>
    fetch(p, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(b ?? {}),
    }).then(handle),
  patch: (p, b) =>
    fetch(p, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(b),
    }).then(handle),
  del: (p) => fetch(p, { method: 'DELETE' }).then(handle),
};
async function handle(r) {
  if (!r.ok) {
    let msg = `Request failed (${r.status})`;
    try {
      const j = await r.json();
      if (j.error) msg = j.error;
    } catch {}
    throw new Error(msg);
  }
  return r.status === 204 ? null : r.json();
}

const state = {
  categories: [],
  consumables: [],
  tasks: [],
  view: { kind: 'all-consumables' }, // or { kind: 'all-tasks' } or { kind: 'category', id }
  sort: 'name-asc',
};

const $ = (sel) => document.querySelector(sel);
const el = (tag, attrs = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') node.className = v;
    else if (k === 'dataset') Object.assign(node.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function')
      node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c.nodeType ? c : document.createTextNode(String(c)));
  }
  return node;
};

const fmtQty = (n, unit) => {
  const rounded = Math.round(n * 100) / 100;
  const s = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2);
  return unit === 'count' || unit === 'percent' ? s : `${s} ${unit}`;
};

const todayIso = () => new Date().toISOString().slice(0, 10);
const daysFromNow = (iso) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const target = new Date(iso);
  target.setHours(0, 0, 0, 0);
  return Math.round((target - today) / 86_400_000);
};
const fmtDueLabel = (iso) => {
  const d = daysFromNow(iso);
  if (d < 0) return `Overdue by ${-d}d`;
  if (d === 0) return 'Due today';
  if (d === 1) return 'Due tomorrow';
  return `Due in ${d}d`;
};

function showToast(msg, kind = 'info') {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 2400);
}

async function refresh() {
  try {
    const [cats, cons, tasks] = await Promise.all([
      api.get('/api/categories'),
      api.get('/api/consumables'),
      api.get('/api/tasks'),
    ]);
    state.categories = cats;
    state.consumables = cons;
    state.tasks = tasks;
    render();
  } catch (e) {
    showToast(e.message);
  }
}

function categoriesOfType(type) {
  return state.categories.filter((c) => c.type === type);
}
function activeKind() {
  if (state.view.kind === 'category') {
    const cat = state.categories.find((c) => c.id === state.view.id);
    return cat?.type || 'consumable';
  }
  return state.view.kind === 'all-tasks' ? 'task' : 'consumable';
}

function renderSidebar() {
  const consList = $('#consumable-categories');
  const taskList = $('#task-categories');
  consList.replaceChildren();
  taskList.replaceChildren();

  const makeItem = (label, dot, count, view, extras = []) => {
    const isActive =
      (state.view.kind === view.kind &&
        (view.kind !== 'category' || state.view.id === view.id));
    const item = el(
      'li',
      {
        class: 'category-item' + (isActive ? ' active' : ''),
        onclick: () => {
          state.view = view;
          if (window.innerWidth <= 720) $('#sidebar').classList.remove('open');
          render();
        },
      },
      el('span', { class: 'category-dot', style: `background:${dot}` }),
      el('span', { class: 'category-name' }, label),
      el('span', { class: 'category-count' }, String(count)),
      ...extras
    );
    return item;
  };

  consList.append(
    makeItem(
      'All',
      '#94a3b8',
      state.consumables.length,
      { kind: 'all-consumables' }
    )
  );
  for (const cat of categoriesOfType('consumable')) {
    const count = state.consumables.filter((c) => c.category_id === cat.id).length;
    const actions = el(
      'div',
      { class: 'category-actions' },
      el('button', {
        class: 'icon-btn small',
        title: 'Edit',
        onclick: (e) => {
          e.stopPropagation();
          openCategoryModal(cat);
        },
      }, '✎')
    );
    consList.append(makeItem(cat.name, cat.color, count, { kind: 'category', id: cat.id }, [actions]));
  }

  taskList.append(
    makeItem('All', '#94a3b8', state.tasks.length, { kind: 'all-tasks' })
  );
  for (const cat of categoriesOfType('task')) {
    const count = state.tasks.filter((t) => t.category_id === cat.id).length;
    const actions = el(
      'div',
      { class: 'category-actions' },
      el('button', {
        class: 'icon-btn small',
        title: 'Edit',
        onclick: (e) => {
          e.stopPropagation();
          openCategoryModal(cat);
        },
      }, '✎')
    );
    taskList.append(makeItem(cat.name, cat.color, count, { kind: 'category', id: cat.id }, [actions]));
  }
}

function currentItems() {
  if (state.view.kind === 'all-consumables') return [...state.consumables];
  if (state.view.kind === 'all-tasks') return [...state.tasks];
  const cat = state.categories.find((c) => c.id === state.view.id);
  if (!cat) return [];
  if (cat.type === 'consumable')
    return state.consumables.filter((c) => c.category_id === cat.id);
  return state.tasks.filter((t) => t.category_id === cat.id);
}

function sortItems(items, kind) {
  const arr = [...items];
  if (kind === 'consumable') {
    switch (state.sort) {
      case 'name-asc':
        arr.sort((a, b) => a.name.localeCompare(b.name));
        break;
      case 'qty-asc':
        arr.sort((a, b) => a.quantity - b.quantity);
        break;
      case 'qty-desc':
        arr.sort((a, b) => b.quantity - a.quantity);
        break;
      case 'empty-soonest':
        arr.sort((a, b) => {
          const av = a.empty_date || '9999-12-31';
          const bv = b.empty_date || '9999-12-31';
          return av.localeCompare(bv);
        });
        break;
    }
  } else {
    switch (state.sort) {
      case 'name-asc':
        arr.sort((a, b) => a.title.localeCompare(b.title));
        break;
      case 'due-asc':
        arr.sort((a, b) => a.due_date.localeCompare(b.due_date));
        break;
      case 'priority':
        const order = { high: 0, medium: 1, low: 2 };
        arr.sort((a, b) => order[a.priority] - order[b.priority]);
        break;
    }
    arr.sort((a, b) => a.completed - b.completed); // incomplete first
  }
  return arr;
}

function updateSortOptions(kind) {
  const sel = $('#sort-select');
  const opts =
    kind === 'consumable'
      ? [
          ['name-asc', 'Name (A→Z)'],
          ['qty-asc', 'Quantity (low→high)'],
          ['qty-desc', 'Quantity (high→low)'],
          ['empty-soonest', 'Empty soonest'],
        ]
      : [
          ['due-asc', 'Due date'],
          ['name-asc', 'Title (A→Z)'],
          ['priority', 'Priority'],
        ];
  if (!opts.find((o) => o[0] === state.sort)) state.sort = opts[0][0];
  sel.replaceChildren(
    ...opts.map(([v, l]) => {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = l;
      if (v === state.sort) o.selected = true;
      return o;
    })
  );
}

function renderConsumableCard(item) {
  const max = Math.max(item.quantity, item.alert_threshold * 5, 1);
  const pct = Math.max(0, Math.min(100, (item.quantity / max) * 100));
  const fillClass =
    item.quantity <= 0 ? 'empty' : item.is_low_stock ? 'low' : '';

  const tags = [];
  if (item.quantity <= 0) tags.push(el('span', { class: 'tag empty' }, 'Empty'));
  else if (item.is_low_stock) tags.push(el('span', { class: 'tag low' }, 'Low'));
  if (state.view.kind === 'all-consumables')
    tags.push(
      el(
        'span',
        { class: 'tag', style: `color:${item.category_color}` },
        item.category_name
      )
    );

  const meta = [];
  if (item.decrease_rate > 0)
    meta.push(`-${item.decrease_rate} ${item.unit}/${item.decrease_interval}`);
  if (item.empty_date) meta.push(`Empty ~${item.empty_date}`);

  return el(
    'div',
    { class: 'card' },
    el(
      'div',
      { class: 'card-header' },
      el(
        'div',
        {},
        el('div', { class: 'card-title' }, item.name),
        el(
          'div',
          { class: 'card-meta' },
          el('span', {}, fmtQty(item.quantity, item.unit)),
          ...meta.map((m) => el('span', {}, '· ' + m))
        )
      ),
      el('div', {}, ...tags)
    ),
    el('div', { class: 'quantity-bar' }, el('div', { class: 'quantity-bar-fill ' + fillClass, style: `width:${pct}%` })),
    item.notes ? el('div', { class: 'muted', style: 'margin:0; font-size:13px' }, item.notes) : null,
    el(
      'div',
      { class: 'card-actions' },
      el('button', { class: 'btn small', onclick: () => useConsumable(item) }, '− Use 1'),
      el('button', { class: 'btn small', onclick: () => promptRefill(item) }, '⟳ Refill'),
      el('button', { class: 'btn small', onclick: () => openConsumableModal(item) }, 'Edit'),
      el('button', { class: 'btn small danger', onclick: () => deleteConsumable(item) }, 'Delete')
    )
  );
}

function renderTaskCard(task) {
  const cls = 'card task-card' + (task.completed ? ' completed' : '');
  const tags = [];
  tags.push(el('span', { class: `tag priority-${task.priority}` }, task.priority));
  if (!task.completed) {
    const d = daysFromNow(task.due_date);
    if (d < 0) tags.push(el('span', { class: 'tag overdue' }, fmtDueLabel(task.due_date)));
    else if (d === 0) tags.push(el('span', { class: 'tag due-today' }, fmtDueLabel(task.due_date)));
    else tags.push(el('span', { class: 'tag' }, fmtDueLabel(task.due_date)));
  }
  if (task.recurring_frequency)
    tags.push(
      el('span', { class: 'tag' }, `⟳ every ${task.recurring_interval > 1 ? task.recurring_interval + ' ' : ''}${task.recurring_frequency.replace(/ly$/, '')}${task.recurring_interval > 1 ? 's' : ''}`)
    );
  if (state.view.kind === 'all-tasks')
    tags.push(
      el(
        'span',
        { class: 'tag', style: `color:${task.category_color}` },
        task.category_name
      )
    );

  return el(
    'div',
    { class: cls },
    el(
      'div',
      { class: 'task-row' },
      el('input', {
        type: 'checkbox',
        checked: task.completed ? '' : null,
        onchange: () => toggleTask(task),
      }),
      el(
        'div',
        { style: 'flex:1' },
        el('div', { class: 'card-title' }, task.title),
        task.description
          ? el('div', { class: 'muted', style: 'font-size:13px' }, task.description)
          : null,
        el('div', { class: 'card-meta', style: 'margin-top:4px' }, ...tags)
      )
    ),
    el(
      'div',
      { class: 'card-actions' },
      el('button', { class: 'btn small', onclick: () => openTaskModal(task) }, 'Edit'),
      el('button', { class: 'btn small danger', onclick: () => deleteTask(task) }, 'Delete')
    )
  );
}

function render() {
  renderSidebar();
  const kind = activeKind();
  updateSortOptions(kind);

  let title, subtitle;
  if (state.view.kind === 'all-consumables') {
    title = 'All Consumables';
    const low = state.consumables.filter((c) => c.is_low_stock).length;
    subtitle = `${state.consumables.length} item${state.consumables.length === 1 ? '' : 's'}${low ? ` · ${low} low` : ''}`;
  } else if (state.view.kind === 'all-tasks') {
    title = 'All Tasks';
    const overdue = state.tasks.filter(
      (t) => !t.completed && daysFromNow(t.due_date) < 0
    ).length;
    subtitle = `${state.tasks.length} task${state.tasks.length === 1 ? '' : 's'}${overdue ? ` · ${overdue} overdue` : ''}`;
  } else {
    const cat = state.categories.find((c) => c.id === state.view.id);
    title = cat ? cat.name : 'Unknown';
    subtitle = cat ? `${cat.type === 'consumable' ? 'Consumables' : 'Tasks'}` : '';
  }
  $('#view-title').textContent = title;
  $('#view-subtitle').textContent = subtitle;
  $('#add-item').textContent = kind === 'consumable' ? 'Add item' : 'Add task';

  const items = sortItems(currentItems(), kind);
  const container = $('#items');
  container.replaceChildren();
  if (items.length === 0) {
    container.classList.add('hidden');
    $('#empty-state').classList.remove('hidden');
  } else {
    container.classList.remove('hidden');
    $('#empty-state').classList.add('hidden');
    for (const item of items) {
      container.append(
        kind === 'consumable' ? renderConsumableCard(item) : renderTaskCard(item)
      );
    }
  }
}

// ---------- Mutations ----------

async function useConsumable(item) {
  try {
    await api.post(`/api/consumables/${item.id}/use`, { amount: 1 });
    await refresh();
  } catch (e) { showToast(e.message); }
}
async function promptRefill(item) {
  const v = prompt(`Refill "${item.name}" to (current: ${fmtQty(item.quantity, item.unit)}):`, '100');
  if (v == null) return;
  const amount = Number(v);
  if (!Number.isFinite(amount) || amount < 0) return showToast('Invalid amount');
  try {
    await api.post(`/api/consumables/${item.id}/refill`, { amount });
    await refresh();
  } catch (e) { showToast(e.message); }
}
async function deleteConsumable(item) {
  if (!confirm(`Delete "${item.name}"?`)) return;
  try {
    await api.del(`/api/consumables/${item.id}`);
    await refresh();
  } catch (e) { showToast(e.message); }
}
async function toggleTask(task) {
  try {
    if (task.completed) await api.post(`/api/tasks/${task.id}/uncomplete`);
    else await api.post(`/api/tasks/${task.id}/complete`);
    await refresh();
  } catch (e) { showToast(e.message); }
}
async function deleteTask(task) {
  if (!confirm(`Delete "${task.title}"?`)) return;
  try {
    await api.del(`/api/tasks/${task.id}`);
    await refresh();
  } catch (e) { showToast(e.message); }
}

// ---------- Modals ----------

function closeModal() {
  $('#modal-root').replaceChildren();
}
function openModal(title, body, footerButtons) {
  const root = $('#modal-root');
  const backdrop = el(
    'div',
    {
      class: 'modal-backdrop',
      onclick: (e) => { if (e.target === backdrop) closeModal(); },
    },
    el(
      'div',
      { class: 'modal' },
      el(
        'div',
        { class: 'modal-header' },
        el('h3', {}, title),
        el('button', { class: 'icon-btn', onclick: closeModal, 'aria-label': 'Close' }, '✕')
      ),
      el('div', { class: 'modal-body' }, body),
      el('div', { class: 'modal-footer' }, ...footerButtons)
    )
  );
  root.replaceChildren(backdrop);
}

function field(label, input) {
  return el('div', { class: 'field' }, el('label', {}, label), input);
}

function openConsumableModal(item) {
  const cats = categoriesOfType('consumable');
  if (cats.length === 0) {
    showToast('Add a consumable category first');
    return;
  }
  const initial = item || {
    name: '',
    category_id: state.view.kind === 'category' ? state.view.id : cats[0].id,
    quantity: 100,
    unit: 'count',
    decrease_rate: 0,
    decrease_interval: 'day',
    alert_threshold: 20,
    notes: '',
  };

  const name = el('input', { type: 'text', value: initial.name, placeholder: 'e.g., Dish soap' });
  const category = el(
    'select',
    {},
    ...cats.map((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      if (c.id === initial.category_id) o.selected = true;
      return o;
    })
  );
  const quantity = el('input', { type: 'number', step: '0.01', min: '0', value: String(initial.quantity) });
  const unit = el(
    'select',
    {},
    ...['count', 'lbs', 'oz', 'kg', 'g', 'ml', 'l', 'percent'].map((u) => {
      const o = document.createElement('option');
      o.value = u;
      o.textContent = u;
      if (u === initial.unit) o.selected = true;
      return o;
    })
  );
  const rate = el('input', { type: 'number', step: '0.01', min: '0', value: String(initial.decrease_rate) });
  const interval = el(
    'select',
    {},
    ...['day', 'week', 'month'].map((i) => {
      const o = document.createElement('option');
      o.value = i;
      o.textContent = `per ${i}`;
      if (i === initial.decrease_interval) o.selected = true;
      return o;
    })
  );
  const threshold = el('input', { type: 'number', step: '0.01', min: '0', value: String(initial.alert_threshold) });
  const notes = el('textarea', { placeholder: 'Optional' }, initial.notes || '');

  const body = el(
    'div',
    {},
    field('Name', name),
    field('Category', category),
    el('div', { class: 'field row' }, field('Quantity', quantity), field('Unit', unit)),
    el('div', { class: 'field row' }, field('Decrease rate', rate), field('Interval', interval)),
    field('Low-stock alert at', threshold),
    field('Notes', notes)
  );

  const save = async () => {
    const payload = {
      name: name.value.trim(),
      category_id: Number(category.value),
      quantity: Number(quantity.value),
      unit: unit.value,
      decrease_rate: Number(rate.value),
      decrease_interval: interval.value,
      alert_threshold: Number(threshold.value),
      notes: notes.value.trim() || null,
    };
    if (!payload.name) return showToast('Name required');
    try {
      if (item) await api.patch(`/api/consumables/${item.id}`, payload);
      else await api.post('/api/consumables', payload);
      closeModal();
      await refresh();
    } catch (e) { showToast(e.message); }
  };

  openModal(
    item ? 'Edit item' : 'Add item',
    body,
    [
      el('button', { class: 'btn', onclick: closeModal }, 'Cancel'),
      el('button', { class: 'btn primary', onclick: save }, 'Save'),
    ]
  );
}

function openTaskModal(task) {
  const cats = categoriesOfType('task');
  if (cats.length === 0) {
    showToast('Add a task category first');
    return;
  }
  const initial = task || {
    title: '',
    category_id: state.view.kind === 'category' ? state.view.id : cats[0].id,
    description: '',
    due_date: todayIso(),
    priority: 'medium',
    recurring_frequency: null,
    recurring_interval: 1,
  };

  const title = el('input', { type: 'text', value: initial.title, placeholder: 'e.g., Replace filter' });
  const category = el(
    'select',
    {},
    ...cats.map((c) => {
      const o = document.createElement('option');
      o.value = c.id;
      o.textContent = c.name;
      if (c.id === initial.category_id) o.selected = true;
      return o;
    })
  );
  const due = el('input', { type: 'date', value: initial.due_date.slice(0, 10) });
  const priority = el(
    'select',
    {},
    ...['low', 'medium', 'high'].map((p) => {
      const o = document.createElement('option');
      o.value = p;
      o.textContent = p;
      if (p === initial.priority) o.selected = true;
      return o;
    })
  );
  const description = el('textarea', { placeholder: 'Optional' }, initial.description || '');
  const recurringEnabled = el('input', {
    type: 'checkbox',
    checked: initial.recurring_frequency ? '' : null,
    onchange: () => updateRecurring(),
  });
  const frequency = el(
    'select',
    {},
    ...['daily', 'weekly', 'monthly'].map((f) => {
      const o = document.createElement('option');
      o.value = f;
      o.textContent = f;
      if (f === initial.recurring_frequency) o.selected = true;
      return o;
    })
  );
  const intervalNum = el('input', {
    type: 'number',
    min: '1',
    value: String(initial.recurring_interval || 1),
  });

  const recurringFields = el(
    'div',
    { class: 'field row' },
    field('Frequency', frequency),
    field('Every', intervalNum)
  );
  const updateRecurring = () => {
    recurringFields.style.display = recurringEnabled.checked ? '' : 'none';
  };
  updateRecurring();

  const body = el(
    'div',
    {},
    field('Title', title),
    field('Category', category),
    el('div', { class: 'field row' }, field('Due date', due), field('Priority', priority)),
    field('Description', description),
    el('div', { class: 'checkbox-row' }, recurringEnabled, el('span', {}, 'Repeats')),
    recurringFields
  );

  const save = async () => {
    const payload = {
      title: title.value.trim(),
      category_id: Number(category.value),
      description: description.value.trim() || null,
      due_date: due.value,
      priority: priority.value,
      recurring_frequency: recurringEnabled.checked ? frequency.value : null,
      recurring_interval: recurringEnabled.checked
        ? Math.max(1, Number(intervalNum.value) || 1)
        : 1,
    };
    if (!payload.title) return showToast('Title required');
    if (!payload.due_date) return showToast('Due date required');
    try {
      if (task) await api.patch(`/api/tasks/${task.id}`, payload);
      else await api.post('/api/tasks', payload);
      closeModal();
      await refresh();
    } catch (e) { showToast(e.message); }
  };

  openModal(
    task ? 'Edit task' : 'Add task',
    body,
    [
      el('button', { class: 'btn', onclick: closeModal }, 'Cancel'),
      el('button', { class: 'btn primary', onclick: save }, 'Save'),
    ]
  );
}

function openCategoryModal(category, type) {
  const isNew = !category;
  const t = isNew ? type : category.type;
  const name = el('input', { type: 'text', value: category?.name || '', placeholder: 'e.g., Garage' });
  const color = el('input', { type: 'color', value: category?.color || '#3b82f6' });
  const order = el('input', { type: 'number', value: String(category?.sort_order || 0) });

  const body = el(
    'div',
    {},
    field('Name', name),
    el('div', { class: 'field row' }, field('Color', color), field('Sort order', order))
  );

  const save = async () => {
    const payload = {
      name: name.value.trim(),
      color: color.value,
      sort_order: Number(order.value) || 0,
    };
    if (!payload.name) return showToast('Name required');
    try {
      if (isNew) await api.post('/api/categories', { ...payload, type: t });
      else await api.patch(`/api/categories/${category.id}`, payload);
      closeModal();
      await refresh();
    } catch (e) { showToast(e.message); }
  };

  const remove = async () => {
    if (!confirm(`Delete category "${category.name}"? Items inside will be deleted too.`)) return;
    try {
      await api.del(`/api/categories/${category.id}`);
      if (state.view.kind === 'category' && state.view.id === category.id) {
        state.view = { kind: t === 'task' ? 'all-tasks' : 'all-consumables' };
      }
      closeModal();
      await refresh();
    } catch (e) { showToast(e.message); }
  };

  const buttons = [el('button', { class: 'btn', onclick: closeModal }, 'Cancel')];
  if (!isNew) buttons.push(el('button', { class: 'btn danger', onclick: remove }, 'Delete'));
  buttons.push(el('button', { class: 'btn primary', onclick: save }, 'Save'));

  openModal(isNew ? `New ${t} category` : `Edit category`, body, buttons);
}

// ---------- Wire-up ----------

function setupTheme() {
  const saved = localStorage.getItem('theme') || 'light';
  document.documentElement.dataset.theme = saved;
  $('#theme-toggle').textContent = saved === 'dark' ? '☀️' : '🌙';
  $('#theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('theme', next);
    $('#theme-toggle').textContent = next === 'dark' ? '☀️' : '🌙';
  });
}

function setup() {
  setupTheme();
  $('#menu-toggle').addEventListener('click', () =>
    $('#sidebar').classList.toggle('open')
  );
  $('#sort-select').addEventListener('change', (e) => {
    state.sort = e.target.value;
    render();
  });
  $('#add-item').addEventListener('click', () => {
    if (activeKind() === 'consumable') openConsumableModal();
    else openTaskModal();
  });
  $('#empty-add').addEventListener('click', () => {
    if (activeKind() === 'consumable') openConsumableModal();
    else openTaskModal();
  });
  document.querySelectorAll('[data-add-category]').forEach((btn) => {
    btn.addEventListener('click', () =>
      openCategoryModal(null, btn.dataset.addCategory)
    );
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeModal();
  });
  refresh();
}

setup();
