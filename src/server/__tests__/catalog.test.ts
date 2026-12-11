import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { migrate } from '@/lib/migrations';
import { normName } from '@/lib/kitchen';
import { SEED_RECIPES } from '@/lib/kitchenSeed';
import { CATALOG_RECIPES } from '@/lib/recipeCatalog';
import { kitchen } from '../api/kitchen';
import type { Ctx } from '../http';
import { readRecipes } from '../kitchenStore';

const UNITS = new Set(['г', 'кг', 'мл', 'л', 'шт.', 'ст. л.', 'ч. л.', 'стакан', 'зубчик', 'ломтик', 'банка', 'пучок', 'упак.']);

function setup() {
  const d = new Database(':memory:');
  d.pragma('foreign_keys = ON');
  migrate(d);
  d.prepare("insert into users (id, login, password_hash) values ('me', 'me', 'x')").run();
  return d;
}
const call = (d: Database.Database, method: string, body: Record<string, unknown> = {}) =>
  kitchen({ d, userId: 'me', method, body, id: 'catalog', req: { nextUrl: new URL('http://x/') } } as unknown as Ctx) as Promise<never>;

describe('каталог рецептов', () => {
  it('данные: без повторов, с понятными единицами, ингредиентами и шагами', () => {
    const all = [...SEED_RECIPES, ...CATALOG_RECIPES];
    expect(all.length).toBeGreaterThanOrEqual(150);
    expect(new Set(all.map((r) => normName(r.title))).size).toBe(all.length);
    for (const r of all) {
      expect(r.ingredients.length, r.title).toBeGreaterThanOrEqual(2);
      expect(r.steps.length, r.title).toBeGreaterThanOrEqual(2);
      for (const [, qty, unit] of r.ingredients) expect(qty === null ? unit === null : UNITS.has(unit ?? ''), r.title).toBe(true);
    }
  });

  it('добавить себе: рецепт с ингредиентами, второй раз не задваивается, в каталоге — пометка', async () => {
    const d = setup();
    const title = CATALOG_RECIPES[0].title;
    expect(await call(d, 'POST', { titles: [title] })).toEqual({ added: 1 });
    expect(await call(d, 'POST', { titles: [title] })).toEqual({ added: 0 });
    const mine = readRecipes(d, 'me');
    expect(mine.map((r) => r.title)).toEqual([title]);
    expect(mine[0].ingredients.length).toBe(CATALOG_RECIPES[0].ingredients.length);
    const { recipes } = (await call(d, 'GET')) as { recipes: { title: string; added: boolean }[] };
    expect(recipes.find((r) => r.title === title)?.added).toBe(true);
    expect(recipes.filter((r) => r.added)).toHaveLength(1);
  });
});
