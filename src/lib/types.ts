import type { Rule } from './recur';

export type IconName = 'bag' | 'wave' | 'house' | 'list' | 'suitcase';

export interface Checklist {
  id: string;
  title: string;
  icon: IconName;
  position: number;
  /** Общий для семьи — или null, личный. */
  household_id: string | null;
  /** 'shopping' — список покупок кухни, иначе 'list'. */
  kind: 'list' | 'shopping';
  /** Кто завёл — для общих, если не я. */
  author: string | null;
}

export interface ChecklistItem {
  id: string;
  checklist_id: string;
  title: string;
  group_name: string | null;
  note: string | null;
  done: boolean;
  position: number;
  /** Кто отметил — у общих списков, если не я. */
  done_by?: string | null;
  /** У покупок: продукт (купил — попадает в «что есть дома»), количество, для какого рецепта. */
  product_id?: string | null;
  qty?: number | null;
  unit?: string | null;
  recipe_title?: string | null;
}

export interface Reminder {
  id: string;
  title: string;
  /** Время в течение дня, 'ЧЧ:ММ', по возрастанию; у «после выполнения» — одно. */
  times: string[];
  rule: Rule;
  checklist_id: string | null;
  /** Последний день, когда отметили сделанным (для «после выполнения»). */
  last_done: string | null;
  /** Как напоминать: один раз, повторять до «Сделано», ещё и будильником. */
  alert: Alert;
  /** Повторять push через столько минут (alert ≠ 'once'); null — через 15. */
  nag: number | null;
  /** Метки: «дом», «работа»… */
  tags: string[];
  /** Важность: 0 — нет, 1 — низкая, 2 — средняя, 3 — высокая. */
  priority: Priority;
  note: string | null;
  /** Общее для семьи — или null, личное. */
  household_id: string | null;
  /** Кто делает (логин) — у общих; null — все. */
  assignee: string | null;
  /** Кто завёл — для общих, если не я. */
  author: string | null;
  /** Выключенное не звонит, не шлёт push и не просрочивается — лежит в «Напоминаниях» серым. */
  enabled: boolean;
}

export type Priority = 0 | 1 | 2 | 3;

/** once — один push; repeat — повторять, пока не отметят; alarm — ещё и будильник в «Часах». */
export type Alert = 'once' | 'repeat' | 'alarm';
export const ALERTS: Alert[] = ['once', 'repeat', 'alarm'];

/** Отложенное время дела на сегодня: напомнить ещё раз в at. */
export interface Snooze {
  reminder_id: string;
  slot: string;
  at: string;
}

/** Заметка (src/server/noteStore.ts). */
export interface Note {
  id: string;
  title: string;
  body: string;
  tags: string[];
  pinned: boolean;
  /** Общая для семьи — или null, личная. */
  household_id: string | null;
  checklist_id: string | null;
  /** Кто написал — для общих заметок, если не я. */
  author: string | null;
  updated_at: string;
}
