import { userLogin } from '@/lib/auth';
import { alarmsOn } from '../alarms';
import { readChecklists, readItems } from '../checklistStore';
import { householdInfo, invitesFor } from '../household';
import { readPantry, readProducts, readRecipes, scopeOf, shoppingList } from '../kitchenStore';
import { readFridge } from '../fridge';
import { readNotes } from '../noteStore';
import { aiConfigured } from '../ai';
import { isAdmin } from './support';
import { readExercises, readTemplates, readWorkouts } from '../workoutStore';
import { doneByOthers, doneKeys, readReminders, snoozesOn } from '../reminderStore';
import { readSettings } from '../settings';
import { readTags } from '../tagStore';
import { readTasks } from '../taskStore';
import { readVacations } from '../vacationStore';
import { focusBrief } from '../focusStore';
import { DAY_RE, HttpError, type Ctx } from '../http';

/** Всё сразу: экран открывается одним запросом (GET /api/state?day=). */
export function state({ d, userId, method, req }: Ctx): unknown {
  if (method === 'GET') {
    const day = req.nextUrl.searchParams.get('day') ?? '';
    if (!DAY_RE.test(day)) throw new HttpError(400, 'Неверная дата.');
    const checklists = readChecklists(d, userId);
    const items = readItems(d, userId);
    // Без названия чек-листа — экрану оно приходит из самих чек-листов.
    // Выключенные — отдельно: всё остальное приложение (Главная, календарь,
    // просроченное, счётчики) работает только с включёнными.
    const all = readReminders(d, userId, { all: true }).map(({ checklist_title: _, user_id: _u, assignee_id: _a, ...r }) => r);
    const reminders = all.filter((r) => r.enabled);
    const remindersOff = all.filter((r) => !r.enabled);
    const on = new Set(reminders.map((r) => r.id));
    const done = doneKeys(d, userId, day).filter((k) => on.has(k.slice(0, k.lastIndexOf('@'))));
    const snoozed = snoozesOn(d, userId, day);
    const { tasks, doneToday } = readTasks(d, userId, day);
    return {
      checklists,
      items,
      reminders,
      remindersOff,
      done,
      done_by: doneByOthers(d, userId, day),
      snoozed,
      tasks,
      tasksDoneToday: doneToday,
      tags: readTags(d, userId),
      notes: readNotes(d, userId),
      kitchen: {
        products: readProducts(d),
        recipes: readRecipes(d, userId),
        pantry: readPantry(d, scopeOf(d, userId)),
        shopping_id: shoppingList(d, userId, false)?.id ?? null,
        fridge: readFridge(d, scopeOf(d, userId)),
      },
      gym: {
        workouts: readWorkouts(d, userId),
        exercises: readExercises(d, userId),
        templates: readTemplates(d, userId),
      },
      vacations: readVacations(d, userId),
      focus: focusBrief(d, userId),
      settings: readSettings(d, userId),
      household: householdInfo(d, userId),
      invites: invitesFor(d, userId),
      login: userLogin(userId),
      ai: aiConfigured(),
      admin: isAdmin(userLogin(userId)),
      // Будильники «Команд» настроены — новое напоминание по умолчанию «Будильником».
      alarms_on: alarmsOn(d, userId),
    };
  }
  return undefined;
}
