import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import { migrate } from '@/lib/migrations';
import { arrange } from '@/lib/nav';
import { applySetup, defaultSetup, setupFrom } from '@/lib/setup';
import { arrangeTiles, DEFAULT_HUB } from '@/lib/hub';
import type { Ctx } from '../http';

let current: Database.Database;
vi.mock('@/lib/db', () => ({ db: () => current }));

const { focusQuestions, focusSessions, focusTopics } = await import('../api/focus');
const { focusBrief, readFocus } = await import('../focusStore');
const { weekLines, weekSummary } = await import('../weekSummary');

const T0 = Date.parse('2026-12-18T07:00:00Z'); // 10:00 по Москве
const min = (n: number) => n * 60_000;

function setup() {
  const d = new Database(':memory:');
  d.pragma('foreign_keys = ON');
  migrate(d);
  const user = d.prepare("insert into users (id, login, password_hash) values (?, ?, 'x')");
  user.run('me', 'me@example.com');
  user.run('other', 'other@example.com');
  d.prepare("insert into user_settings (user_id, tz) values ('me', 'Europe/Moscow')").run();
  current = d;
  return d;
}
const ctx = (d: Database.Database, method: string, body: Record<string, unknown> = {}, id?: string, userId = 'me') =>
  ({ d, userId, method, body, id, req: { nextUrl: new URL('http://x/') } }) as unknown as Ctx;

describe('Фокус', () => {
  it('дни за всё время: старше 8 недель, по местной полуночи, без пауз, без идущей и чужих', () => {
    const d = setup();
    const ins = d.prepare('insert into focus_sessions (id, user_id, started_at, ended_at, paused_sec) values (?, ?, ?, ?, ?)');
    ins.run('old', 'me', '2026-03-01T10:00:00.000Z', '2026-03-01T11:00:00.000Z', 600);
    ins.run('night', 'me', '2026-12-16T21:30:00.000Z', '2026-12-16T22:00:00.000Z', 0); // 00:30 17-го по Москве
    ins.run('day', 'me', '2026-12-17T09:00:00.000Z', '2026-12-17T09:10:00.000Z', 0);
    ins.run('alien', 'other', '2026-12-17T09:00:00.000Z', '2026-12-17T10:00:00.000Z', 0);
    ins.run('run', 'me', new Date(T0).toISOString(), null, 0);
    const f = readFocus(d, 'me', T0 + min(5));
    expect(f.days).toEqual([
      { day: '2026-03-01', sec: 3000 },
      { day: '2026-12-17', sec: 2400 },
    ]);
    expect(f.sessions.some((s) => s.id === 'old')).toBe(false);
  });

  it('таймер: пауза не идёт в чистое время, вторая сессия не начинается, итог — заметка и вопросы', () => {
    const d = setup();
    const { id: topic } = focusTopics(ctx(d, 'POST', { title: 'Японский', unit: 'Слова' })) as { id: string };
    const { id } = focusSessions(ctx(d, 'POST', { topic_id: topic }), T0) as { id: string };
    expect(() => focusSessions(ctx(d, 'POST', {}), T0 + min(1))).toThrow('уже идёт');
    focusSessions(ctx(d, 'PATCH', { act: 'pause' }, id), T0 + min(20));
    expect(readFocus(d, 'me', T0 + min(50)).running!.clean_sec).toBe(20 * 60);
    focusSessions(ctx(d, 'PATCH', { act: 'resume' }, id), T0 + min(30));
    expect(focusBrief(d, 'me', T0 + min(40)).running).toMatchObject({ topic: 'Японский', paused_sec: 600 });
    focusSessions(ctx(d, 'PATCH', { act: 'stop', result: '12,5', understood: 'は отмечает тему', questions: ['が или は?', '  ', 'кандзи'] }, id), T0 + min(60));

    const f = readFocus(d, 'me', T0 + min(61));
    expect(f.running).toBeNull();
    expect(f.topics[0].unit).toBe('слова');
    expect(f.sessions[0]).toMatchObject({ clean_sec: 50 * 60, distractions: 1, result: 12.5, day: '2026-12-18', auto_closed: false });
    const note = d.prepare('select title, body, tags from notes where id = ?').get(f.sessions[0].note_id) as { title: string; body: string; tags: string };
    expect(note.title).toBe('Что понял · Японский');
    expect(note.body).toContain('Результат: 12,5 слова');
    expect(JSON.parse(note.tags)).toEqual(['фокус', 'японский']);
    expect(f.questions.map((q) => q.text).sort()).toEqual(['が или は?', 'кандзи'].sort());
    expect(focusBrief(d, 'me', T0 + min(61))).toMatchObject({ running: null, today_sec: 3000, open_questions: 2 });
  });

  it('стоп на паузе — конец там, где отвлёкся', () => {
    const d = setup();
    const { id } = focusSessions(ctx(d, 'POST', {}), T0) as { id: string };
    focusSessions(ctx(d, 'PATCH', { act: 'pause' }, id), T0 + min(15));
    focusSessions(ctx(d, 'PATCH', { act: 'stop' }, id), T0 + min(90));
    expect(readFocus(d, 'me', T0 + min(91)).sessions[0].clean_sec).toBe(15 * 60);
  });

  it('забытая сессия закрывается сама через 3 часа и правится', () => {
    const d = setup();
    const { id } = focusSessions(ctx(d, 'POST', {}), T0) as { id: string };
    const f = readFocus(d, 'me', T0 + min(5 * 60));
    expect(f.running).toBeNull();
    expect(f.sessions[0]).toMatchObject({ auto_closed: true, clean_sec: 3 * 3600 });
    focusSessions(ctx(d, 'PATCH', { minutes: 70 }, id), T0 + min(301));
    expect(readFocus(d, 'me', T0 + min(302)).sessions[0]).toMatchObject({ auto_closed: false, clean_sec: 70 * 60 });
    // На паузе 3 часа — закрыта на моменте паузы; новая начинается.
    const { id: b } = focusSessions(ctx(d, 'POST', {}), T0 + min(400)) as { id: string };
    focusSessions(ctx(d, 'PATCH', { act: 'pause' }, b), T0 + min(410));
    expect(() => focusSessions(ctx(d, 'POST', {}), T0 + min(410 + 181))).not.toThrow();
    expect(readFocus(d, 'me', T0 + min(600)).sessions.find((s) => s.id === b)).toMatchObject({ clean_sec: 600, auto_closed: true });
  });

  it('задним числом, чужое не трогаем, вопрос закрывается только объяснением', () => {
    const d = setup();
    focusSessions(ctx(d, 'POST', { day: '2026-12-16', minutes: 45, understood: 'замыкания держат переменные' }), T0);
    const s = readFocus(d, 'me', T0).sessions[0];
    expect(s).toMatchObject({ day: '2026-12-16', clean_sec: 2700 });
    expect(() => focusSessions(ctx(d, 'DELETE', {}, s.id, 'other'), T0)).toThrow('не найдена');
    expect(() => focusSessions(ctx(d, 'POST', { day: '2026-12-16', minutes: 0 }), T0)).toThrow();

    const { id: q } = focusQuestions(ctx(d, 'POST', { text: 'Что такое монада' }), T0) as { id: string };
    expect(() => focusQuestions(ctx(d, 'PATCH', { explanation: ' ' }, q), T0)).toThrow();
    focusQuestions(ctx(d, 'PATCH', { explanation: 'Обёртка с bind' }, q), T0);
    const closed = readFocus(d, 'me', T0).questions[0];
    expect(closed.closed_at).not.toBeNull();
    expect((d.prepare('select title, body from notes where id = ?').get(closed.note_id) as { title: string }).title).toBe('Понял: Что такое монада');
    focusQuestions(ctx(d, 'PATCH', { reopen: true }, q), T0);
    expect(readFocus(d, 'me', T0).questions[0].closed_at).toBeNull();
  });

  it('удалили направление — часы остались; итог недели', () => {
    const d = setup();
    const { id: topic } = focusTopics(ctx(d, 'POST', { title: 'Алгоритмы', unit: 'задачи' })) as { id: string };
    focusSessions(ctx(d, 'POST', { topic_id: topic, day: '2026-12-15', minutes: 90, result: 4 }), T0);
    focusSessions(ctx(d, 'POST', { day: '2026-12-10', minutes: 30 }), T0);
    const w = weekSummary(d, 'me', '2026-12-18');
    expect(w.focus).toMatchObject({ sec: 5400, prev: 1800, sessions: 1, results: [{ title: 'Алгоритмы', unit: 'задачи', sum: 4 }] });
    expect(weekLines(w).find((l) => l.startsWith('Фокус'))).toBe('Фокус: 1 ч 30 мин чистого времени (на прошлой — 30 мин); Алгоритмы — 4 задачи.');
    focusTopics(ctx(d, 'DELETE', {}, topic));
    expect(readFocus(d, 'me', T0).sessions.length).toBe(2);
  });
});

describe('Фокус: края', () => {
  it('«Закончить» на вчерашнем экране — 3 часа, а не 6; будущий и кривой день — ошибка', () => {
    const d = setup();
    const { id } = focusSessions(ctx(d, 'POST', {}), T0) as { id: string };
    expect(focusSessions(ctx(d, 'PATCH', { act: 'stop', understood: 'длинный заход' }, id), T0 + min(360))).toMatchObject({ auto_closed: true });
    const s = readFocus(d, 'me', T0 + min(361)).sessions[0];
    expect(s).toMatchObject({ clean_sec: 3 * 3600, auto_closed: true });
    expect(s.note_id).not.toBeNull();
    // Второй раз итог уже есть — это ошибка, а не вторая заметка.
    expect(() => focusSessions(ctx(d, 'PATCH', { act: 'stop', understood: 'ещё' }, id), T0 + min(362))).toThrow('закрылась сама');
    expect(() => focusSessions(ctx(d, 'PATCH', { act: 'resume' }, id), T0 + min(362))).toThrow('закрылась сама');
    // Только вопросы в итоге — повтор не задваивает их.
    const { id: b } = focusSessions(ctx(d, 'POST', {}), T0 + min(400)) as { id: string };
    focusSessions(ctx(d, 'PATCH', { act: 'stop', questions: ['q'] }, b), T0 + min(800));
    expect(() => focusSessions(ctx(d, 'PATCH', { act: 'stop', questions: ['q'] }, b), T0 + min(801))).toThrow('закрылась сама');
    expect(readFocus(d, 'me', T0 + min(802)).questions.filter((q) => q.text === 'q')).toHaveLength(1);
    expect(() => focusSessions(ctx(d, 'PATCH', { minutes: 720 }, id), T0 + min(361))).toThrow('ещё не прошло');
    expect(() => focusSessions(ctx(d, 'POST', { day: '2026-12-19', minutes: 30 }), T0)).toThrow('не наступил');
    // 10:00 по Москве: 12 часов «сегодня» ещё не прошло.
    expect(() => focusSessions(ctx(d, 'POST', { day: '2026-12-18', minutes: 720 }), T0)).toThrow('не прошло');
    expect(() => focusSessions(ctx(d, 'POST', { day: '2026-02-31', minutes: 30 }), T0)).toThrow('Неверная дата');
  });

  it('задним числом ранним утром остаётся в своём дне', async () => {
    const { retroSpan } = await import('../api/focus');
    const { localParts } = await import('@/lib/localTime');
    const now = Date.parse('2026-12-17T21:30:00Z'); // 00:30 18-го по Москве
    const cases = [
      ['Europe/Moscow', '2026-12-18', 20, now],
      ['Asia/Vladivostok', '2026-12-17', 600, now],
      ['America/Los_Angeles', '2026-12-16', 720, now],
      // Весенний перевод часов: полночь — по смещению около неё.
      ['America/Los_Angeles', '2026-03-08', 15, Date.parse('2026-03-08T08:20:00Z')],
    ] as const;
    for (const [tz, day, m, at] of cases) {
      const { start, end } = retroSpan(day, m, tz, at);
      expect(end - start).toBe(m * 60_000);
      expect(localParts(tz, new Date(start)).day).toBe(day);
    }
  });
});

describe('Фокус скрыт, пока не включили', () => {
  it('меню по умолчанию, своё меню, знакомство', () => {
    expect(arrange(null).visible.some((s) => s.href === '/focus')).toBe(false);
    expect(arrange(null).all.find((s) => s.href === '/focus')?.hidden).toBe(true);
    const custom = arrange([{ href: '/notes' }, { href: '/tasks' }]);
    expect(custom.visible.some((s) => s.href === '/focus')).toBe(false);
    expect(arrange([{ href: '/focus', hidden: false }]).visible[0].href).toBe('/focus');
    expect(defaultSetup().find((c) => c.id === '/focus')?.on).toBe(false);
    expect(setupFrom(null, DEFAULT_HUB).find((c) => c.id === '/focus')?.on).toBe(false);
    const { nav } = applySetup(defaultSetup(), DEFAULT_HUB);
    expect(arrange(nav).visible.some((s) => s.href === '/focus')).toBe(false);
    expect(arrangeTiles(DEFAULT_HUB, true).find((t) => t.id === 'focus')?.hidden).toBe(false);
  });
});
