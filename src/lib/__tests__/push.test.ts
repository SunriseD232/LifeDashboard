import { describe, expect, it, vi } from 'vitest';

// push.ts при импорте тянет базу и web-push — для чистой функции они не нужны.
vi.mock('../db', () => ({ db: () => { throw new Error('нет базы в тесте'); } }));

const { sendsDue } = await import('../push');
import type { Occurrence } from '../occurrences';

const occ = (over: Partial<Occurrence>): Occurrence => ({
  reminder: { id: 'r', title: 'Таблетки', times: ['09:00'], checklist_id: null, last_done: null, alert: 'once', nag: null, tags: [], priority: 0, note: null, household_id: null, assignee: null, author: null, enabled: true, rule: { kind: 'once', date: '2026-10-02' } },
  slot: '09:00', key: 'r@09:00', done: false, snoozedTo: null, ...over,
});
const nagging = (over: Partial<Occurrence>) => { const o = occ(over); return { ...o, reminder: { ...o.reminder, alert: 'repeat' as const, nag: 30 } }; };
const at = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3));

describe('sendsDue', () => {
  it('в окне 10 минут после времени — шлём, раньше и позже — нет', () => {
    expect(sendsDue(occ({}), at('08:59'))).toEqual([]);
    expect(sendsDue(occ({}), at('09:00'))).toEqual([{ mark: '09:00', hm: '09:00' }]);
    expect(sendsDue(occ({}), at('09:10'))).toHaveLength(1);
    expect(sendsDue(occ({}), at('09:11'))).toEqual([]);
  });
  it('сделано — молчим', () => {
    expect(sendsDue(occ({ done: true }), at('09:00'))).toEqual([]);
  });
  it('отложенное шлётся в новое время со своей отметкой', () => {
    expect(sendsDue(occ({ snoozedTo: '10:00' }), at('10:02'))).toEqual([{ mark: '09:00>10:00', hm: '10:00' }]);
  });
  it('«повторять»: не отметили — повтор через nag минут, пока не отметят, но не дольше 4 часов', () => {
    expect(sendsDue(nagging({}), at('09:20'))).toEqual([]);
    expect(sendsDue(nagging({}), at('09:31'))).toEqual([{ mark: '09:00+1', hm: '09:00', repeat: 1 }]);
    expect(sendsDue(nagging({}), at('10:30'))).toEqual([{ mark: '09:00+3', hm: '09:00', repeat: 3 }]);
    expect(sendsDue(nagging({}), at('11:00'))).toEqual([{ mark: '09:00+4', hm: '09:00', repeat: 4 }]);
    expect(sendsDue(nagging({}), at('13:05'))).toEqual([{ mark: '09:00+8', hm: '09:00', repeat: 8 }]);
    expect(sendsDue(nagging({}), at('13:30'))).toEqual([]);
    expect(sendsDue(nagging({ done: true }), at('09:31'))).toEqual([]);
  });
  it('после простоя шлём один, последний повтор из окна, а не все подряд', () => {
    const o = occ({});
    const every15 = { ...o, reminder: { ...o.reminder, alert: 'repeat' as const, nag: null } };
    expect(sendsDue(every15, at('09:15'))).toEqual([{ mark: '09:00+1', hm: '09:00', repeat: 1 }]);
    expect(sendsDue(every15, at('09:38'))).toEqual([{ mark: '09:00+2', hm: '09:00', repeat: 2 }]);
  });
  it('«один раз» не повторяет, даже если интервал остался', () => {
    const o = occ({});
    expect(sendsDue({ ...o, reminder: { ...o.reminder, nag: 30 } }, at('09:31'))).toEqual([]);
  });
  it('«будильник» повторяет push так же, как «повторять»', () => {
    const o = occ({});
    expect(sendsDue({ ...o, reminder: { ...o.reminder, alert: 'alarm', nag: null } }, at('09:16'))).toEqual([{ mark: '09:00+1', hm: '09:00', repeat: 1 }]);
  });
  it('отложили — повторы считаются от нового времени', () => {
    expect(sendsDue(nagging({ snoozedTo: '10:00' }), at('09:31'))).toEqual([]);
    expect(sendsDue(nagging({ snoozedTo: '10:00' }), at('10:30'))).toEqual([{ mark: '10:00+1', hm: '10:00', repeat: 1 }]);
  });
  it('срок пришёлся на тихие часы — в их конце не шлём «напоминаю ещё раз»', () => {
    const o = occ({ slot: '06:30', key: 'r@06:30' });
    const r = { ...o, reminder: { ...o.reminder, times: ['06:30'], alert: 'repeat' as const, nag: 15 } };
    const quiet = { from: '23:00', to: '07:00' };
    expect(sendsDue(r, at('07:00'), quiet)).toEqual([]);
    // Дальше повторы идут как обычно — от конца тихих часов.
    expect(sendsDue(r, at('07:15'), quiet)).toEqual([{ mark: '06:30+q1', hm: '06:30', repeat: 1 }]);
    expect(sendsDue(r, at('10:00'), quiet)).toEqual([{ mark: '06:30+q12', hm: '06:30', repeat: 12 }]);
    expect(sendsDue(r, at('07:00'))).toEqual([{ mark: '06:30+2', hm: '06:30', repeat: 2 }]);
  });
  it('вечерний срок в тихих часах утром не повторяется — он ещё впереди', () => {
    const o = occ({ slot: '23:30', key: 'r@23:30' });
    const r = { ...o, reminder: { ...o.reminder, times: ['23:30'], alert: 'repeat' as const, nag: 15 } };
    const quiet = { from: '23:00', to: '07:00' };
    for (const t of ['07:15', '10:00', '11:00']) expect(sendsDue(r, at(t), quiet), t).toEqual([]);
  });
  it('отложили на позже ещё до срока — по исходному времени не звеним', () => {
    expect(sendsDue(occ({ snoozedTo: '10:00' }), at('09:02'))).toEqual([]);
    expect(sendsDue(occ({ snoozedTo: '10:00' }), at('10:02'))).toEqual([{ mark: '09:00>10:00', hm: '10:00' }]);
  });
});
