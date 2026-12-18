// LifeDashboard — виджет для Scriptable (iPhone).
// Два виджета из одного скрипта: в настройках виджета «Parameter» пусто или «дела» — дела на сегодня,
// «деньги» — последние операции по счетам.
// Ссылку из LifeDashboard (Настройки → Виджеты на телефоне) скрипт спросит один раз, когда вы
// запустите его в самом Scriptable, и сохранит в Связке ключей iPhone. Сменить ссылку — запустить снова.
// Только чтение: по ссылке ничего не изменить.

const KEY = 'lifedashboard_widget_url';
const SITE = 'https://media-watch.ru/task';
const CACHE = 'lifedashboard-widget.json';

const C = {
  bg: Color.dynamic(new Color('#F4F5F8'), new Color('#16181D')),
  ink: Color.dynamic(new Color('#14161A'), new Color('#F1F2F5')),
  muted: Color.dynamic(new Color('#5E6573'), new Color('#9AA1AE')),
  tasks: Color.dynamic(new Color('#2F5BD3'), new Color('#7FA2FF')),
  money: Color.dynamic(new Color('#1E7B34'), new Color('#5FD07A')),
  red: Color.dynamic(new Color('#C02D2D'), new Color('#FF7A7A')),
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

function text(stack, s, size, color, weight) {
  const t = stack.addText(s);
  t.font = weight === 'bold' ? Font.boldSystemFont(size) : weight === 'semibold' ? Font.semiboldSystemFont(size) : Font.systemFont(size);
  t.textColor = color;
  t.lineLimit = 1;
  return t;
}

function header(w, title, color, right) {
  const h = w.addStack();
  h.centerAlignContent();
  text(h, title, 15, color, 'bold');
  h.addSpacer();
  if (right) text(h, right, 13, C.muted);
  w.addSpacer(6);
}

function row(w, left, title, right, opts = {}) {
  const r = w.addStack();
  r.centerAlignContent();
  r.spacing = 6;
  if (left !== null) {
    const l = text(r, left, 13, opts.leftColor || C.muted, 'semibold');
    l.font = Font.semiboldMonospacedSystemFont(13);
  }
  const t = text(r, title, 13, opts.dim ? C.muted : C.ink);
  t.lineLimit = 1;
  r.addSpacer();
  if (right) {
    const x = text(r, right, 13, opts.rightColor || C.ink, 'semibold');
    x.font = Font.semiboldMonospacedSystemFont(13);
  }
  w.addSpacer(3);
}

function rowsFor(family) {
  if (family.startsWith('accessory')) return 2;
  return family === 'small' ? 4 : family === 'medium' ? 5 : family === 'extraLarge' ? 14 : 12;
}

function tasksWidget(w, d, family) {
  w.url = `${SITE}/tasks`;
  const t = d.tasks;
  const left = t.agenda.filter((a) => !a.done).length;
  header(w, 'Дела', C.tasks, family === 'small' ? `${left + t.open}` : `сегодня ${left} · дел ${t.open}`);
  if (t.overdue) {
    text(w, `Просрочено: ${t.overdue}`, 13, C.red, 'semibold');
    w.addSpacer(3);
  }
  let n = rowsFor(family) - (t.overdue ? 1 : 0);
  // Сначала то, что ещё впереди сегодня, потом сделанное — бледным.
  const agenda = [...t.agenda.filter((a) => !a.done), ...t.agenda.filter((a) => a.done)];
  for (const a of agenda) {
    if (n-- <= 0) break;
    row(w, a.time, a.done ? `✓ ${a.title}` : a.title, null, { dim: a.done, leftColor: a.done ? C.muted : C.tasks });
  }
  for (const x of t.todo) {
    if (n-- <= 0) break;
    row(w, family === 'small' ? null : x.planned ? '☀︎' : '○', x.title, x.priority >= 2 ? '!'.repeat(x.priority - 1) : null, { rightColor: C.red });
  }
  if (!t.agenda.length && !t.todo.length) text(w, 'На сегодня ничего — свободный день', 13, C.muted);
}

function moneyWidget(w, d, family) {
  w.url = `${SITE}/money`;
  const m = d.money;
  if (!m) {
    header(w, 'Операции', C.money);
    text(w, 'Раздел «Деньги» не открыт', 13, C.muted);
    return;
  }
  const main = m.accounts[0];
  header(w, 'Операции', C.money, main && family !== 'small' ? `${main.name}: ${money(main.balance_minor, main.currency, main.balance_minor < 0 ? '−' : '')}` : null);
  if (family === 'small' && main) {
    text(w, money(main.balance_minor, main.currency, main.balance_minor < 0 ? '−' : ''), 17, C.ink, 'bold');
    w.addSpacer(4);
  }
  let n = rowsFor(family) - (family === 'small' ? 2 : 0);
  for (const o of m.ops) {
    if (n-- <= 0) break;
    const sign = o.kind === 'expense' ? '−' : o.kind === 'income' ? '+' : '';
    const title = o.title || (o.kind === 'transfer' || o.kind === 'exchange' ? `${o.account} → ${o.to_account || ''}` : o.account);
    row(w, family === 'small' ? null : dayWord(o.day, d.today), title, money(o.amount_minor, o.currency, sign), {
      rightColor: o.kind === 'income' ? C.money : C.ink,
    });
  }
  if (!m.ops.length) text(w, 'Операций пока нет', 13, C.muted);
}

async function build(mode, family) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.setPadding(14, 16, 14, 16);
  w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);
  const r = await load();
  if (r.error) {
    header(w, mode === 'money' ? 'Операции' : 'Дела', mode === 'money' ? C.money : C.tasks);
    text(w, r.error, 13, C.muted).lineLimit = 3;
    w.url = `${SITE}/settings`;
    return w;
  }
  if (mode === 'money') moneyWidget(w, r.data, family);
  else tasksWidget(w, r.data, family);
  w.addSpacer();
  if (r.stale) text(w, `нет связи · данные ${new Date(r.data.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}`, 11, C.muted);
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
