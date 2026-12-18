// LifeDashboard — виджет для Scriptable (iPhone).
// Два виджета из одного скрипта: в настройках виджета «Parameter» пусто или «дела» — дела на сегодня,
// «деньги» — последние операции по счетам.
// Ссылку из LifeDashboard (Настройки → Виджеты на телефоне) скрипт спросит один раз, когда вы
// запустите его в самом Scriptable, и сохранит в Связке ключей iPhone. Сменить ссылку — запустить снова.
// Только чтение: по ссылке ничего не изменить.

const KEY = 'lifedashboard_widget_url';
const SITE = 'https://media-watch.ru/task';
const CACHE = 'lifedashboard-widget.json';

// Цвета приложения («Итог · Б», гамма «Яркая»): фон страницы, белые карточки, цвет раздела у шапки.
const C = {
  ground: Color.dynamic(new Color('#ECEEF2'), new Color('#0E1615')),
  surface: Color.dynamic(new Color('#FFFFFF'), new Color('#16211F')),
  ink: Color.dynamic(new Color('#14161B'), new Color('#E4EEEC')),
  muted: Color.dynamic(new Color('#5A5F6B'), new Color('#9BB0AC')),
  line: Color.dynamic(new Color('#E3E5EA'), new Color('#2A3B39')),
  tasks: new Color('#2F6BD8'),
  money: new Color('#0E7C7B'),
  tasksInk: Color.dynamic(new Color('#2459B8'), new Color('#8DB0F5')),
  moneyInk: Color.dynamic(new Color('#0B6564'), new Color('#6CCFCB')),
  red: Color.dynamic(new Color('#B42318'), new Color('#FF8F82')),
  white: new Color('#FFFFFF'),
  white70: new Color('#FFFFFF', 0.78),
};
const CUR = { RUB: '₽', USD: '$', EUR: '€', GBP: '£', CNY: '¥', JPY: '¥', KZT: '₸', TRY: '₺', GEL: '₾', AMD: '֏' };

function money(minor, currency, sign) {
  const v = Math.abs(minor) / 100;
  const s = v.toLocaleString('ru-RU', { maximumFractionDigits: v >= 1000 ? 0 : 2 });
  return `${sign}${s} ${CUR[currency] || currency}`;
}

function dayWord(day, today) {
  if (day === today) return 'сегодня';
  const t = new Date(`${today}T12:00:00`);
  const d = new Date(`${day}T12:00:00`);
  const diff = Math.round((t - d) / 86400000);
  if (diff === 1) return 'вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
}

async function askUrl() {
  const a = new Alert();
  a.title = 'Ссылка LifeDashboard';
  a.message = 'Вставьте ссылку из LifeDashboard: Настройки → Виджеты на телефоне. Она сохранится в Связке ключей.';
  a.addTextField('https://media-watch.ru/task/api/widget-feed/…', Keychain.contains(KEY) ? Keychain.get(KEY) : '');
  a.addAction('Сохранить');
  if (Keychain.contains(KEY)) a.addDestructiveAction('Удалить ссылку');
  a.addCancelAction('Отмена');
  const i = await a.presentAlert();
  if (i === 0) {
    const url = a.textFieldValue(0).trim();
    if (/^https:\/\/[^/]+\/task\/api\/widget-feed\/wg_[\w-]+\.json$/.test(url)) Keychain.set(KEY, url);
    else {
      const e = new Alert();
      e.title = 'Это не та ссылка';
      e.message = 'Нужна ссылка вида https://media-watch.ru/task/api/widget-feed/wg_….json';
      e.addAction('Понятно');
      await e.presentAlert();
    }
  } else if (i === 1 && Keychain.contains(KEY)) {
    Keychain.remove(KEY);
  }
}

async function load() {
  const fm = FileManager.local();
  const path = fm.joinPath(fm.cacheDirectory(), CACHE);
  if (!Keychain.contains(KEY)) return { error: 'Откройте скрипт в Scriptable и вставьте ссылку' };
  try {
    const r = new Request(Keychain.get(KEY));
    r.timeoutInterval = 10;
    const data = await r.loadJSON();
    if (r.response && r.response.statusCode === 404) {
      if (fm.fileExists(path)) fm.remove(path);
      return { error: 'Ссылка отключена — создайте новую в Настройках' };
    }
    if (!data || !data.tasks) throw new Error('bad');
    fm.writeString(path, JSON.stringify(data));
    return { data };
  } catch (e) {
    // Нет сети — покажем последнее, что было.
    if (fm.fileExists(path)) return { data: JSON.parse(fm.readString(path)), stale: true };
    return { error: 'Нет связи с LifeDashboard' };
  }
}

function text(stack, s, size, color, weight, mono) {
  const t = stack.addText(String(s));
  const f = { bold: 'bold', heavy: 'heavy', semibold: 'semibold' }[weight] || 'regular';
  if (mono) t.font = f === 'regular' ? Font.regularMonospacedSystemFont(size) : Font.semiboldMonospacedSystemFont(size);
  else t.font = f === 'heavy' ? Font.heavySystemFont(size) : f === 'bold' ? Font.boldSystemFont(size) : f === 'semibold' ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  return t;
}

const SIZES = {
  small: { rows: 3, big: 24 },
  medium: { rows: 3, big: 24 },
  large: { rows: 10, big: 30 },
  extraLarge: { rows: 14, big: 30 },
};
// Копия: строки урезаются под «нет связи», общий SIZES не трогаем.
const sizeOf = (family) => ({ ...(family.startsWith('accessory') ? { rows: 1, big: 15 } : SIZES[family] || SIZES.medium) });

/** Цветная шапка раздела, как полоса в приложении: название слева, главное число справа. */
function band(w, color, title, big, under, family) {
  const sz = sizeOf(family);
  const b = w.addStack();
  b.layoutHorizontally();
  b.bottomAlignContent();
  b.backgroundColor = color;
  b.cornerRadius = 16;
  b.setPadding(8, 12, 8, 12);
  const l = b.addStack();
  l.layoutVertically();
  text(l, title, 15, C.white, 'bold');
  if (under) text(l, under, 12, C.white70, 'semibold');
  b.addSpacer();
  if (big !== null && big !== undefined) {
    const n = text(b, big, sz.big, C.white, 'heavy');
    n.minimumScaleFactor = 0.5;
  }
  w.addSpacer(6);
}

/** Белая карточка со строками; растягивается до низа виджета. */
function card(w) {
  const c = w.addStack();
  c.layoutVertically();
  c.backgroundColor = C.surface;
  c.cornerRadius = 16;
  c.setPadding(8, 12, 8, 12);
  return c;
}

function row(c, lead, title, right, opts = {}) {
  const r = c.addStack();
  r.layoutHorizontally();
  r.centerAlignContent();
  r.spacing = 8;
  if (lead !== null) {
    text(r, lead, 13, opts.leadColor || C.muted, 'semibold', true);
  }
  const t = text(r, title, 13, opts.dim ? C.muted : C.ink, opts.dim ? 'regular' : 'semibold');
  t.lineLimit = 1;
  r.addSpacer();
  if (right) text(r, right, 13, opts.rightColor || C.ink, 'semibold', true);
  c.addSpacer(3);
}

function empty(c, s) {
  text(c, s, 13, C.muted).lineLimit = 2;
}

function tasksWidget(w, d, family, stale) {
  w.url = `${SITE}/tasks`;
  const t = d.tasks;
  const sz = sizeOf(family);
  const left = t.agenda.filter((a) => !a.done).length;
  // Без сети внизу строка «нет связи» — на неё нужно место одной строки.
  sz.rows -= stale ? 1 : 0;
  const under = t.overdue ? `просрочено ${t.overdue}` : family === 'small' ? 'на сегодня' : `на сегодня · дел ${t.open}`;
  band(w, C.tasks, 'Дела', left, under, family);
  const c = card(w);
  let n = sz.rows;
  // Сначала то, что ещё впереди сегодня, потом дела без времени, сделанное — в конце бледным.
  const ahead = t.agenda.filter((a) => !a.done);
  const done = t.agenda.filter((a) => a.done);
  for (const a of ahead) {
    if (n-- <= 0) break;
    row(c, a.time, a.title, null, { leadColor: C.tasksInk });
  }
  for (const x of t.todo) {
    if (n-- <= 0) break;
    row(c, x.planned ? '☀︎' : '○', x.title, x.priority >= 2 ? '!'.repeat(x.priority - 1) : null, { leadColor: C.tasksInk, rightColor: C.red });
  }
  for (const a of done) {
    if (n-- <= 0) break;
    row(c, '✓', a.title, null, { dim: true });
  }
  if (!t.agenda.length && !t.todo.length) empty(c, 'На сегодня ничего — свободный день');
  return c;
}

function moneyWidget(w, d, family, stale) {
  w.url = `${SITE}/money`;
  const m = d.money;
  const sz = sizeOf(family);
  if (!m) {
    band(w, C.money, 'Деньги', null, null, family);
    const c = card(w);
    empty(c, 'Раздел «Деньги» скрыт или не открыт');
    return c;
  }
  sz.rows -= stale ? 1 : 0;
  const main = m.accounts[0];
  band(w, C.money, family === 'small' ? 'Деньги' : 'Операции', main ? main.balance_text || money(main.balance_minor, main.currency, main.balance_minor < 0 ? '−' : '') : null, main ? main.name : null, family);
  const c = card(w);
  let n = sz.rows;
  for (const o of m.ops) {
    if (n-- <= 0) break;
    const sign = o.kind === 'expense' ? '−' : o.kind === 'income' ? '+' : '';
    const title = o.title || (o.kind === 'transfer' || o.kind === 'exchange' ? `${o.account} → ${o.to_account || ''}` : o.account);
    row(c, family === 'small' ? null : dayWord(o.day, d.today), title, o.sum || money(o.amount_minor, o.currency, sign), {
      rightColor: o.kind === 'income' ? C.moneyInk : C.ink,
    });
  }
  if (!m.ops.length) empty(c, 'Операций пока нет');
  return c;
}

async function build(mode, family) {
  const w = new ListWidget();
  w.backgroundColor = C.ground;
  w.setPadding(8, 8, 8, 8);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const r = await load();
  if (r.error) {
    band(w, mode === 'money' ? C.money : C.tasks, mode === 'money' ? 'Деньги' : 'Дела', null, null, family);
    const c = card(w);
    text(c, r.error, 13, C.muted).lineLimit = 3;
    c.addSpacer();
    w.url = `${SITE}/settings/widgets`;
    return w;
  }
  const c = mode === 'money' ? moneyWidget(w, r.data, family, r.stale) : tasksWidget(w, r.data, family, r.stale);
  c.addSpacer();
  if (r.stale) text(c, `нет связи · данные ${new Date(r.data.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`, 11, C.muted);
  return w;
}

const param = String(args.widgetParameter || '').toLowerCase();
const mode = /ден|money|опер|счет|счёт/.test(param) ? 'money' : 'tasks';

if (config.runsInWidget) {
  Script.setWidget(await build(mode, config.widgetFamily || 'medium'));
} else {
  if (!Keychain.contains(KEY)) await askUrl();
  else {
    const a = new Alert();
    a.title = 'LifeDashboard';
    a.addAction('Показать «Дела»');
    a.addAction('Показать «Операции»');
    a.addAction('Сменить ссылку');
    a.addCancelAction('Закрыть');
    const i = await a.presentSheet();
    if (i === 0) await (await build('tasks', 'large')).presentLarge();
    if (i === 1) await (await build('money', 'large')).presentLarge();
    if (i === 2) await askUrl();
  }
}
Script.complete();
