'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { plural } from '@/lib/dates';
import { findProduct, groupOf, match, normName, type Match, type Product, type Recipe } from '@/lib/kitchen';
import { CATEGORY_LABELS, deptRank, SEED_RECIPES, type Category } from '@/lib/kitchenSeed';
import type { ChecklistItem } from '@/lib/types';
import { AiButton, useAiReady } from './Ai';
import { useApp } from './AppShell';
import { Icon } from './icons';
import Empty from './Empty';
import { FridgeRow, ReceiptCamera, ReceiptInput, ReceiptReview } from './Fridge';
import type { FridgeDraft } from '@/lib/fridge';
import { MenuPlanner, PantryPhoto, StoreMode } from './KitchenAi';
import { Fab, useIsPhone } from './Phone';
import ProductInput from './ProductInput';
import SectionTabs from './SectionTabs';
import { KITCHEN_TABS } from '@/lib/superapp';
import Swipe from './Swipe';

// ---------------------------------------------------------------- общее

/** Справочник, запасы и подбор — одним хуком для кухни, рецепта и главной. */
export function useKitchen() {
  const { data, mutate, reload, toast } = useApp();
  const k = data.kitchen;
  const byId = useMemo(() => new Map(k.products.map((p) => [p.id, p])), [k.products]);
  const pantry = useMemo(() => new Set(k.pantry), [k.pantry]);
  const matchOf = (r: Recipe) => match(r, pantry, byId);

  /** Есть дома / кончилось — сразу на экране, потом на сервере. */
  const setHave = (p: Product, have: boolean) =>
    mutate(
      (d) => ({ ...d, kitchen: { ...d.kitchen, pantry: have ? [...d.kitchen.pantry, p.id] : d.kitchen.pantry.filter((x) => x !== p.id) } }),
      () => (have ? api('kitchen/pantry', 'POST', { name: p.name }) : api(`kitchen/pantry/${p.id}`, 'DELETE')),
    );

  /** Добавить по названию: известный продукт — сразу, новый — через сервер (заведёт в справочник). */
  const addHave = async (name: string) => {
    const known = findProduct(k.products, name);
    if (known) {
      if (!pantry.has(known.id)) setHave(known, true);
      return;
    }
    try {
      await api('kitchen/pantry', 'POST', { name });
      await reload();
    } catch (e) {
      toast(`«${name}» не добавлено. ${(e as Error).message}`);
    }
  };

  return { k, byId, pantry, matchOf, setHave, addHave };
}

export function minutesLabel(m: number | null): string | null {
  if (!m) return null;
  if (m < 60) return `${m} мин`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} ч ${m % 60} мин` : `${h} ч`;
}

/** «всё есть» или «нет: сливок, пармезана» — подпись подбора. */
export function MatchChip({ m, byId }: { m: Match; byId: Map<string, Product> }) {
  if (m.missing.length === 0)
    return (
      <span className="chip chip-on">
        <Icon name="check" size={14} />
        всё есть
      </span>
    );
  const names = m.missing.map((id) => byId.get(id)?.name ?? '…');
  return <span className="chip chip-warm chip-wrap">не хватает: {names.slice(0, 3).join(', ') + (names.length > 3 ? ` +${names.length - 3}` : '')}</span>;
}

export function RecipeCard({ r, m, byId }: { r: Recipe; m: Match; byId: Map<string, Product> }) {
  const pct = m.total ? Math.round((m.have / m.total) * 100) : 100;
  return (
    <Link href={`/kitchen/${r.id}`} className="card recipe-card">
      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <span className="tag">{CATEGORY_LABELS[r.category]}</span>
        {r.household_id && (
          <span className="tag" title="Общий рецепт семьи">
            <Icon name="users" size={12} />
          </span>
        )}
        {minutesLabel(r.minutes) && (
          <span style={{ marginLeft: 'auto', fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)', display: 'inline-flex', gap: 4, alignItems: 'center' }}>
            <Icon name="timer" size={16} />
            {minutesLabel(r.minutes)}
          </span>
        )}
      </span>
      <span className="display rc-title" style={{ fontWeight: 700, fontSize: 'calc(18px * var(--fs))', lineHeight: 1.25 }}>
        {r.title}
      </span>
      <span className="rc-bar" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span className="bar" style={{ flex: 1 }} aria-hidden="true">
          <i style={{ width: `${pct}%` }} />
        </span>
        <span className="mono" style={{ fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>
          {m.have} из {m.total}
        </span>
      </span>
      <span>
        <MatchChip m={m} byId={byId} />
      </span>
    </Link>
  );
}

// ---------------------------------------------------------------- что есть дома

/**
 * «Дома» — один список того, что есть: продукты из чеков (с количеством и
 * КБЖУ внутри карточки) и отмеченные «есть» без чека. Кончилось — убрать или
 * сразу в покупки.
 */
function Home() {
  const { k, byId, setHave, addHave } = useKitchen();
  const { reload, toast } = useApp();
  const phone = useIsPhone();
  const [name, setName] = useState('');
  const [draft, setDraft] = useState<FridgeDraft[] | null>(null);
  const fridge = k.fridge;
  const inFridge = new Set(fridge.map((f) => f.product_id).filter(Boolean));
  // «Всегда есть» (соль, вода…) не показываем — они и так считаются.
  const plain = k.pantry.map((id) => byId.get(id)).filter((p): p is Product => !!p && !p.basic && !inFridge.has(p.id));
  const count = fridge.length + plain.length;

  const addMany = async (names: string[]) => {
    try {
      for (const n of names) await api('kitchen/pantry', 'POST', { name: n });
      await reload();
      toast(`Добавлено: ${names.length}`);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  /** В покупки — только по продукту справочника; true — получилось. */
  const toShop = async (productId: string, title: string): Promise<boolean> => {
    try {
      await api('kitchen/shopping', 'POST', { items: [{ product_id: productId }] });
      await reload();
      toast(`«${title}» — в покупках`);
      return true;
    } catch (e) {
      toast((e as Error).message);
      return false;
    }
  };

  const addOne = (title: string) => {
    if (!title.trim()) return;
    addHave(title.trim());
    setName('');
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    addOne(name);
  };
  const mark = (p: Product) => (p.basic ? { note: 'всегда есть', off: true } : k.pantry.includes(p.id) || inFridge.has(p.id) ? { note: 'уже есть', off: true } : null);

  // Телефон (макет «Дома»): цветная шапка с полем «Добавить» и белая карточка-список.
  if (phone)
    return (
      <>
        <Fab label="Добавить продукт" onClick={() => document.getElementById('pantry-add')?.focus()} />
        <div className="page-head kt-head">
          <div className="kt-top">
            <h1 className="h1 display">Дома</h1>
            {count > 0 && <span className="head-pill">{plural(count, 'продукт', 'продукта', 'продуктов')}</span>}
          </div>
          <SectionTabs items={KITCHEN_TABS} label="Кухня" />
          <form className="kt-add pi-anchor" onSubmit={submit}>
            <span className="kt-plus" aria-hidden="true">
              +
            </span>
            <label className="sr-only" htmlFor="pantry-add">
              Добавить продукт
            </label>
            <ProductInput id="pantry-add" placeholder="Добавить: «творог»" value={name} onChange={setName} onPick={addOne} mark={mark} addNew />
            <ReceiptCamera onFound={setDraft} />
          </form>
        </div>
        {draft ? (
          <ReceiptReview items={draft} onDone={() => setDraft(null)} />
        ) : (
          <div className="kt-body">
            {count === 0 ? (
              <p className="kt-note">Пока пусто. Напишите, что есть, сфотографируйте чек — или запишите чек в «Деньгах» с галочкой «Еду — в Кухню». Купленное в «Купить» попадает сюда само.</p>
            ) : (
              <div className="kt-card">
                {fridge.map((i) => (
                  <FridgeRow key={i.id} i={i} compact onToShop={i.product_id ? () => toShop(i.product_id!, i.product ?? i.title) : undefined} />
                ))}
                {plain.map((p) => (
                  <div key={p.id} className="kt-row kt-plain">
                    <span className="kt-name">
                      <b>{p.name}</b>
                      <span className="kt-sub">есть</span>
                    </span>
                    <button className="kt-buy" type="button" aria-label={`Кончилось — купить: ${p.name}`} onClick={async () => (await toShop(p.id, p.name)) && setHave(p, false)}>
                      Купить
                    </button>
                    <button className="kt-x" type="button" aria-label={`Кончилось: ${p.name}`} onClick={() => setHave(p, false)}>
                      <Icon name="x" size={16} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {count > 0 && <p className="kt-note">КБЖУ — внутри продукта (нажмите на строку). Чек из «Денег» с галочкой «Еду — в Кухню» попадает сюда сам.</p>}
            <details className="kt-more">
              <summary>Другие способы добавить ›</summary>
              <div className="kt-more-in">
                <ReceiptInput onFound={setDraft} />
                <PantryPhoto onAdd={addMany} />
              </div>
            </details>
          </div>
        )}
      </>
    );

  if (draft) return <ReceiptReview items={draft} onDone={() => setDraft(null)} />;
  return (
    <section className="card" aria-labelledby="home-title" style={{ maxWidth: 760 }}>
      <div className="card-head">
        <h2 className="card-title display" id="home-title">
          Дома
        </h2>
        {count > 0 && (
          <span className="card-link" style={{ color: 'var(--muted)', fontWeight: 500 }}>
            {plural(count, 'продукт', 'продукта', 'продуктов')}
          </span>
        )}
      </div>
      <form
        className="pi-anchor"
        style={{ display: 'flex', gap: 8 }}
        onSubmit={submit}
      >
        <label className="sr-only" htmlFor="pantry-add">
          Добавить продукт
        </label>
        <ProductInput id="pantry-add" className="field" placeholder="Добавить: «творог»…" value={name} onChange={setName} onPick={addOne} mark={mark} addNew />
        <button className="icon-btn" type="submit" aria-label="Добавить продукт" disabled={!name.trim()}>
          <Icon name="plus" size={18} />
        </button>
      </form>
      <ReceiptInput onFound={setDraft} />
      {count === 0 ? (
        <p style={{ margin: 0, color: 'var(--muted)', fontSize: 'calc(14px * var(--fs))' }}>
          Пока пусто. Напишите, что есть, загрузите чек — или запишите чек в «Деньгах» с галочкой «Еду — в Кухню». Купленное в «Купить» попадает сюда само.
        </p>
      ) : (
        <div>
          {fridge.map((i) => (
            <FridgeRow key={i.id} i={i} onToShop={i.product_id ? () => toShop(i.product_id!, i.product ?? i.title) : undefined} />
          ))}
          {plain.map((p) => (
            <div key={p.id} className="task-row" style={{ borderBottom: '1px solid var(--line)', padding: '6px 0' }}>
              <span style={{ flex: 1, minWidth: 0, fontWeight: 600 }}>{p.name}</span>
              <button className="btn btn-ghost" type="button" style={{ minHeight: 36, padding: '0 10px' }} onClick={async () => (await toShop(p.id, p.name)) && setHave(p, false)}>
                <Icon name="cart" size={16} />
                Купить
              </button>
              <button className="icon-btn bare" type="button" aria-label={`Кончилось: ${p.name}`} onClick={() => setHave(p, false)}>
                <Icon name="x" size={16} />
              </button>
            </div>
          ))}
        </div>
      )}
      <PantryPhoto onAdd={addMany} />
    </section>
  );
}

// ---------------------------------------------------------------- рецепты

function Recipes() {
  const { k, byId, matchOf } = useKitchen();
  const { reload, toast } = useApp();
  const router = useRouter();
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<Category | null>(null);
  const [quick, setQuick] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const phone = useIsPhone();

  const needle = normName(q);
  const shown = k.recipes
    .filter((r) => (!cat || r.category === cat) && (!quick || (r.minutes ?? 999) <= 30))
    .filter((r) => !needle || normName(r.title).includes(needle) || r.ingredients.some((i) => normName(byId.get(i.product_id)?.name ?? '').includes(needle)))
    .map((r) => ({ r, m: matchOf(r) }))
    .sort((a, b) => a.m.missing.length - b.m.missing.length || a.r.title.localeCompare(b.r.title));
  const groups = [
    { id: 'now', title: 'Можно приготовить сейчас', list: shown.filter((x) => groupOf(x.m) === 'now') },
    { id: 'almost', title: 'Почти — докупить немного', list: shown.filter((x) => groupOf(x.m) === 'almost') },
    { id: 'rest', title: 'Остальные', list: shown.filter((x) => groupOf(x.m) === 'rest') },
  ];

  const seed = async () => {
    setSeeding(true);
    try {
      await api('kitchen/seed', 'POST');
      await reload();
      toast('Базовые рецепты добавлены');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setSeeding(false);
    }
  };

  if (phone)
    return (
      <CookPhone
        groups={groups}
        byId={byId}
        total={k.recipes.length}
        seeding={seeding}
        seed={seed}
        filters={{ q, setQ, cat, setCat, quick, setQuick }}
        shownCount={shown.length}
      />
    );

  if (k.recipes.length === 0) {
    return (
      <>
        <Empty
          icon="pot"
          title="Рецептов пока нет"
          action="Выбрать из каталога"
          onAction={() => router.replace('/kitchen?tab=catalog')}
          secondary={seeding ? 'Добавляем…' : `Сразу ${SEED_RECIPES.length} домашних: омлет, борщ, плов…`}
          onSecondary={() => !seeding && seed()}
        />
        <RecipeTools />
      </>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
      <RecipeTools />
      <div style={{ position: 'relative' }}>
        <span style={{ position: 'absolute', left: 12, top: 12, color: 'var(--muted)' }}>
          <Icon name="search" size={18} />
        </span>
        <label className="sr-only" htmlFor="recipes-q">
          Найти рецепт
        </label>
        <input id="recipes-q" className="field" style={{ paddingLeft: 40 }} placeholder="Название или ингредиент" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div role="group" aria-label="Фильтр" className="chip-scroll" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button className="chip" type="button" aria-pressed={!cat} onClick={() => setCat(null)}>
          Любое
        </button>
        {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => (
          <button key={c} className="chip" type="button" aria-pressed={cat === c} onClick={() => setCat(cat === c ? null : c)}>
            {CATEGORY_LABELS[c]}
          </button>
        ))}
        <button className="chip" type="button" aria-pressed={quick} onClick={() => setQuick(!quick)}>
          до 30 мин
        </button>
      </div>
      {shown.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>Ничего не нашлось.</p>}
      {groups.map(
        (g) =>
          g.list.length > 0 &&
          (g.id === 'rest' ? (
            <details key={g.id} open={groups[0].list.length + groups[1].list.length === 0}>
              <summary className="group-title" style={{ cursor: 'pointer', minHeight: 32, padding: 0 }}>
                {g.title} · {g.list.length}
              </summary>
              <div className="recipes-grid" style={{ marginTop: 10 }}>
                {g.list.map(({ r, m }) => (
                  <RecipeCard key={r.id} r={r} m={m} byId={byId} />
                ))}
              </div>
            </details>
          ) : (
            <section key={g.id} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <h2 className="group-title" style={{ padding: 0 }}>
                {g.title} · {g.list.length}
              </h2>
              <div className="recipes-grid">
                {g.list.map(({ r, m }) => (
                  <RecipeCard key={r.id} r={r} m={m} byId={byId} />
                ))}
              </div>
            </section>
          )),
      )}
      {/* План меню нужен редко — внизу, свёрнутым. */}
      <details>
        <summary className="group-title" style={{ cursor: 'pointer', minHeight: 32, padding: 0 }}>
          План меню на несколько дней
        </summary>
        <div style={{ marginTop: 10 }}>
          <MenuPlanner />
        </div>
      </details>
    </div>
  );
}

/** «Придумай из того, что есть»: ИИ предлагает рецепт, он открывается черновиком. */
function useInvent() {
  const router = useRouter();
  const { toast } = useApp();
  const ai = useAiReady();
  const [busy, setBusy] = useState(false);
  const invent = async () => {
    setBusy(true);
    try {
      const { recipe } = await api<{ recipe: unknown }>('ai/invent', 'POST', {});
      sessionStorage.setItem('recipe:draft', JSON.stringify(recipe));
      router.push('/kitchen/new');
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { ai, busy, invent };
}

interface CookGroup {
  id: string;
  title: string;
  list: { r: Recipe; m: Match }[];
}

/** «Готовить» на телефоне (макет): кнопки в шапке, плитки «можно сейчас», «докупить», остальное — по кнопкам внизу. */
function CookPhone({
  groups,
  byId,
  total,
  seeding,
  seed,
  filters,
  shownCount,
}: {
  groups: CookGroup[];
  byId: Map<string, Product>;
  total: number;
  seeding: boolean;
  seed: () => void;
  filters: { q: string; setQ: (v: string) => void; cat: Category | null; setCat: (c: Category | null) => void; quick: boolean; setQuick: (v: boolean) => void };
  shownCount: number;
}) {
  const router = useRouter();
  const { ai, busy, invent } = useInvent();
  const { q, setQ, cat, setCat, quick, setQuick } = filters;
  const [panel, setPanel] = useState<'rest' | 'plan' | 'find' | null>(null);
  const toggle = (p: 'rest' | 'plan' | 'find') => setPanel(panel === p ? null : p);
  const now = groups.find((g) => g.id === 'now')!.list;
  const almost = groups.find((g) => g.id === 'almost')!.list;
  const rest = groups.find((g) => g.id === 'rest')!.list;
  const filtered = !!(q.trim() || cat || quick);
  const open = panel ?? (filtered && shownCount === 0 ? 'find' : null);
  const names = (m: Match) => m.missing.map((id) => byId.get(id)?.name ?? '…');
  /** «свёкла» или «свёкла +2» — что докупить, коротко. */
  const missChip = (m: Match) => {
    const n = names(m);
    return `+ ${n.slice(0, 2).join(', ')}${n.length > 2 ? ` +${n.length - 2}` : ''}`;
  };
  const meta = (r: Recipe) => [minutesLabel(r.minutes), plural(r.servings, 'порция', 'порции', 'порций')].filter(Boolean).join(' · ');
  const line = (x: { r: Recipe; m: Match }) => (
    <Link key={x.r.id} href={`/kitchen/${x.r.id}`} className="kt-row kt-rrow">
      <span className="kt-name">
        <b>{x.r.title}</b>
        <span className="kt-sub">{minutesLabel(x.r.minutes) ?? '—'}</span>
      </span>
      <span className="kt-chip kt-chip-warm">{missChip(x.m)}</span>
    </Link>
  );

  return (
    <>
      <Fab label="Новый рецепт" onClick={() => router.push('/kitchen/new')} />
      <div className="page-head kt-head">
        <h1 className="h1 display">Готовить</h1>
        <SectionTabs items={KITCHEN_TABS} label="Кухня" />
        <div className="kt-btns">
          <button className="kt-btn kt-btn-w" type="button" onClick={() => router.replace('/kitchen?tab=catalog')}>
            Каталог рецептов
          </button>
          {ai && (
            <button className="kt-btn kt-btn-d" type="button" disabled={busy} onClick={invent}>
              {busy ? 'Придумываю…' : 'Придумай из того, что есть'}
            </button>
          )}
        </div>
      </div>
      <div className="kt-body">
        {total === 0 && (
          <Empty
            icon="pot"
            title="Рецептов пока нет"
            action="Выбрать из каталога"
            onAction={() => router.replace('/kitchen?tab=catalog')}
            secondary={seeding ? 'Добавляем…' : `Сразу ${SEED_RECIPES.length} домашних: омлет, борщ, плов…`}
            onSecondary={() => !seeding && seed()}
          />
        )}
        {now.length > 0 && (
          <>
            <h2 className="kt-cap">Можно сейчас · {now.length}</h2>
            <div className="kt-tiles">
              {now.map(({ r }) => (
                <Link key={r.id} href={`/kitchen/${r.id}`} className="kt-tile">
                  <span className="kt-chip kt-chip-ok">всё есть</span>
                  <b>{r.title}</b>
                  <span className="kt-meta">{meta(r)}</span>
                </Link>
              ))}
            </div>
          </>
        )}
        {almost.length > 0 && (
          <>
            <h2 className="kt-cap">Докупить 1–2 продукта · {almost.length}</h2>
            <div className="kt-card">{almost.map(line)}</div>
          </>
        )}
        <div className="kt-links" role="group" aria-label="Ещё">
          {rest.length > 0 && (
            <button type="button" aria-expanded={open === 'rest'} onClick={() => toggle('rest')}>
              Остальные · {rest.length} ›
            </button>
          )}
          {total > 0 && (
            <button type="button" aria-expanded={open === 'plan'} onClick={() => toggle('plan')}>
              План меню ›
            </button>
          )}
          {total > 0 && (
            <button type="button" aria-expanded={open === 'find'} onClick={() => toggle('find')}>
              Поиск{filtered ? ' •' : ''} ›
            </button>
          )}
          <Link href="/kitchen/new">Свой рецепт ›</Link>
        </div>
        {open === 'rest' && <div className="kt-card">{rest.map(line)}</div>}
        {open === 'plan' && <MenuPlanner />}
        {open === 'find' && (
          <div className="kt-find">
            <label className="sr-only" htmlFor="recipes-q">
              Найти рецепт
            </label>
            <input id="recipes-q" className="field" placeholder="Название или ингредиент" value={q} onChange={(e) => setQ(e.target.value)} />
            <div role="group" aria-label="Фильтр" className="chip-scroll" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button className="chip" type="button" aria-pressed={!cat} onClick={() => setCat(null)}>
                Любое
              </button>
              {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => (
                <button key={c} className="chip" type="button" aria-pressed={cat === c} onClick={() => setCat(cat === c ? null : c)}>
                  {CATEGORY_LABELS[c]}
                </button>
              ))}
              <button className="chip" type="button" aria-pressed={quick} onClick={() => setQuick(!quick)}>
                до 30 мин
              </button>
            </div>
            {shownCount === 0 && <p className="kt-note">Ничего не нашлось.</p>}
          </div>
        )}
      </div>
    </>
  );
}

/** Где взять рецепты: каталог, свой из текста или фото, «придумай из того, что есть». */
function RecipeTools() {
  const router = useRouter();
  const { ai, busy, invent } = useInvent();
  return (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <button className="btn btn-primary" type="button" onClick={() => router.replace('/kitchen?tab=catalog')}>
        <Icon name="list" size={18} />
        Каталог рецептов
      </button>
      <Link className="btn btn-ghost" href="/kitchen/new">
        <Icon name="plus" size={18} />
        Из текста, ссылки или фото
      </Link>
      {ai && (
        <AiButton busy={busy} onClick={invent}>
          {busy ? 'Придумываю…' : 'Придумай из того, что есть'}
        </AiButton>
      )}
    </div>
  );
}

interface CatalogRecipe {
  title: string;
  category: Category;
  minutes: number;
  servings: number;
  ingredients: [string, number | null, string | null][];
  steps: string[];
  added: boolean;
}

/** Каталог: ищем, смотрим, что есть дома, и добавляем себе по одному. */
function Catalog() {
  const { k, pantry } = useKitchen();
  const { reload, toast } = useApp();
  const router = useRouter();
  const [list, setList] = useState<CatalogRecipe[] | null>(null);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<Category | null>(null);
  const [quick, setQuick] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  useEffect(() => {
    api<{ recipes: CatalogRecipe[] }>('kitchen/catalog')
      .then((r) => setList(r.recipes))
      .catch((e) => toast((e as Error).message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const missingOf = (r: CatalogRecipe) =>
    r.ingredients
      .filter(([name, qty]) => {
        const p = findProduct(k.products, name);
        if (p?.basic) return false;
        return qty !== null && !(p && pantry.has(p.id));
      })
      .map(([name]) => name);
  const needle = normName(q);
  const shown = (list ?? [])
    .filter((r) => (!cat || r.category === cat) && (!quick || r.minutes <= 20))
    .filter((r) => !needle || normName(r.title).includes(needle) || r.ingredients.some(([n]) => normName(n).includes(needle)))
    .map((r) => ({ r, miss: missingOf(r) }))
    .sort((a, b) => a.miss.length - b.miss.length || a.r.title.localeCompare(b.r.title));

  const add = async (r: CatalogRecipe) => {
    setAdding(r.title);
    try {
      await api('kitchen/catalog', 'POST', { titles: [r.title] });
      setList((l) => l?.map((x) => (x.title === r.title ? { ...x, added: true } : x)) ?? null);
      await reload();
      toast(`«${r.title}» — в ваших рецептах`);
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setAdding(null);
    }
  };

  return (
    <section className="card" aria-labelledby="cat-title" style={{ maxWidth: 820 }}>
      <div className="card-head">
        <h2 className="card-title display" id="cat-title">
          <button className="icon-btn bare" type="button" aria-label="Назад к рецептам" onClick={() => router.replace('/kitchen?tab=recipes')}>
            <Icon name="back" size={18} />
          </button>
          Каталог рецептов
        </h2>
        {list && <span className="card-link" style={{ color: 'var(--muted)', fontWeight: 500 }}>{list.length}</span>}
      </div>
      <label className="sr-only" htmlFor="cat-q">
        Найти в каталоге
      </label>
      <input id="cat-q" className="field" placeholder="Название или продукт: «курица», «творог»" value={q} onChange={(e) => setQ(e.target.value)} />
      <div role="group" aria-label="Фильтр" className="chip-scroll" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button className="chip" type="button" aria-pressed={!cat} onClick={() => setCat(null)}>
          Все
        </button>
        {(Object.keys(CATEGORY_LABELS) as Category[]).map((c) => (
          <button key={c} className="chip" type="button" aria-pressed={cat === c} onClick={() => setCat(cat === c ? null : c)}>
            {CATEGORY_LABELS[c]}
          </button>
        ))}
        <button className="chip" type="button" aria-pressed={quick} onClick={() => setQuick(!quick)}>
          до 20 мин
        </button>
      </div>
      {!list && <p style={{ margin: 0, color: 'var(--muted)' }}>Загружаю…</p>}
      {list && shown.length === 0 && <p style={{ margin: 0, color: 'var(--muted)' }}>Ничего не нашлось.</p>}
      <div>
        {shown.slice(0, 80).map(({ r, miss }) => (
          <div key={r.title} style={{ borderBottom: '1px solid var(--line)', padding: '8px 0' }}>
            <div className="task-row" style={{ gap: 10 }}>
              <button type="button" className="bare" style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 0, padding: 0, color: 'inherit', cursor: 'pointer' }} aria-expanded={open === r.title} onClick={() => setOpen(open === r.title ? null : r.title)}>
                <b style={{ display: 'block' }}>{r.title}</b>
                <small style={{ color: 'var(--muted)' }}>
                  {minutesLabel(r.minutes)} · {miss.length ? `нет: ${miss.slice(0, 3).join(', ')}${miss.length > 3 ? ` +${miss.length - 3}` : ''}` : 'всё есть дома'}
                </small>
              </button>
              {r.added ? (
                <span className="chip chip-on" aria-label="Уже в ваших рецептах">
                  <Icon name="check" size={14} />
                  есть
                </span>
              ) : (
                <button className="btn btn-ghost" type="button" disabled={adding === r.title} onClick={() => add(r)} aria-label={`Добавить «${r.title}»`}>
                  <Icon name="plus" size={16} />
                  Себе
                </button>
              )}
            </div>
            {open === r.title && (
              <div style={{ fontSize: 'calc(14px * var(--fs))', paddingTop: 6 }}>
                <p style={{ margin: '0 0 6px', color: 'var(--muted)' }}>
                  {r.ingredients.map(([n, qty, unit]) => (qty === null ? n : `${n} ${String(qty).replace('.', ',')} ${unit ?? ''}`.trim())).join(' · ')}
                </p>
                <ol style={{ margin: 0, paddingLeft: 18 }}>
                  {r.steps.map((st, i) => (
                    <li key={i}>{st}</li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        ))}
      </div>
      {shown.length > 80 && <p style={{ margin: 0, color: 'var(--muted)', fontSize: 'calc(13px * var(--fs))' }}>Показаны первые 80 — уточните поиск.</p>}
    </section>
  );
}

// ---------------------------------------------------------------- покупки

export function Shopping() {
  const { data, mutate, reload, toast } = useApp();
  const [name, setName] = useState('');
  const listId = data.kitchen.shopping_id;
  const items = data.items.filter((i) => i.checklist_id === listId);
  const open = items.filter((i) => !i.done);
  const bought = items.filter((i) => i.done);
  const depts = [...new Set(open.map((i) => i.group_name ?? 'Другое'))].sort((a, b) => deptRank(a) - deptRank(b));
  const [store, setStore] = useState(false);
  const shared = !!data.checklists.find((c) => c.id === listId)?.household_id;
  const phone = useIsPhone();

  const addOne = async (title: string) => {
    if (!title.trim()) return;
    // Поле свободно сразу — можно вводить следующее; не вышло — вернём, если там пусто.
    setName('');
    try {
      await api('kitchen/shopping', 'POST', { items: [{ name: title.trim() }] });
      await reload();
    } catch (err) {
      setName((v) => v || title);
      toast(`«${title.trim()}» не добавлено. ${(err as Error).message}`);
    }
  };
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    addOne(name);
  };
  // И по названию: у добавленного без сети продукта ещё нет номера.
  const toBuy = new Set(open.flatMap((i) => [i.product_id, normName(i.title)]));
  const mark = (p: Product) => (toBuy.has(p.id) || toBuy.has(normName(p.name)) ? { note: 'уже в списке', off: true } : data.kitchen.pantry.includes(p.id) ? { note: 'есть дома' } : null);

  const toggle = (i: ChecklistItem, done: boolean) =>
    mutate(
      (d) => ({
        ...d,
        items: d.items.map((x) => (x.id === i.id ? { ...x, done, done_by: null } : x)),
        kitchen: done && i.product_id && !d.kitchen.pantry.includes(i.product_id) ? { ...d.kitchen, pantry: [...d.kitchen.pantry, i.product_id] } : d.kitchen,
      }),
      // Пункт без продукта сервер привяжет сам — подтянем, что теперь есть дома.
      () => api(`items/${i.id}`, 'PATCH', { done }).then(() => (done && !i.product_id ? reload() : undefined)),
    );

  const remove = (i: ChecklistItem) => {
    mutate(
      (d) => ({ ...d, items: d.items.filter((x) => x.id !== i.id) }),
      () => api(`items/${i.id}`, 'DELETE'),
    );
    toast(`Убрано: «${i.title}»`, async () => {
      try {
        await api('kitchen/shopping', 'POST', { items: [{ name: i.title, qty: i.qty ?? null, unit: i.unit ?? null }] });
        await reload();
      } catch (e) {
        toast((e as Error).message);
      }
    });
  };

  const clear = () =>
    mutate(
      (d) => ({ ...d, items: d.items.filter((x) => !(x.checklist_id === listId && x.done)) }),
      () => api('kitchen/shopping/clear', 'POST'),
    );

  const row = (i: ChecklistItem) => (
    <Swipe key={i.id} onRight={() => toggle(i, !i.done)} rightLabel={i.done ? 'Вернуть' : 'Куплено'} rightIcon={i.done ? 'reset' : 'check'} actions={[{ label: 'Удалить', icon: 'trash', tone: 'danger', onClick: () => remove(i) }]}>
    <div className="task-row">
      <label className={`check${i.done ? ' done' : ''}`} style={{ flex: 1, minWidth: 0 }}>
        <input type="checkbox" checked={i.done} onChange={(e) => toggle(i, e.target.checked)} />
        <span className="check-text" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'baseline' }}>
          <span>{i.title}</span>
          {i.qty !== null && i.qty !== undefined && (
            <span className="mono" style={{ fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' }}>
              {i.note?.split(' · ')[0]}
            </span>
          )}
          {i.recipe_title && <span className="chip chip-blue">{i.recipe_title.toLowerCase()}</span>}
          {i.done && i.done_by && <span className="done-by">купил(а) {i.done_by}</span>}
        </span>
      </label>
      <button className="icon-btn bare" type="button" aria-label={`Убрать «${i.title}»`} onClick={() => remove(i)}>
        <Icon name="x" size={16} />
      </button>
    </div>
    </Swipe>
  );

  // Телефон (макет «Купить»): шапка с кнопкой магазина и вводом, группы по отделам — белые карточки.
  if (phone)
    return (
      <>
        <Fab label="Добавить покупку" onClick={() => document.getElementById('shop-add')?.focus()} />
        <div className="page-head kt-head">
          <div className="kt-top">
            <h1 className="h1 display">Купить</h1>
            {shared && <span className="head-pill">общий с семьёй</span>}
          </div>
          <SectionTabs items={KITCHEN_TABS} label="Кухня" />
          {open.length > 0 && (
            <button className="kt-store" type="button" onClick={() => setStore(true)}>
              В магазин — крупный список
            </button>
          )}
          <form className="kt-add kt-add-dark pi-anchor" onSubmit={add}>
            <span className="kt-plus" aria-hidden="true">
              +
            </span>
            <label className="sr-only" htmlFor="shop-add">
              Что купить
            </label>
            <ProductInput id="shop-add" placeholder="Что купить, например «хлеб»" value={name} onChange={setName} onPick={addOne} mark={mark} addNew />
          </form>
        </div>
        {store && <StoreMode items={items} onToggle={toggle} onClose={() => setStore(false)} />}
        <div className="kt-body kt-shop">
          {open.length === 0 && bought.length === 0 && <p className="kt-note">Список пуст. Добавляйте сюда сами или из рецепта — кнопкой «Недостающее — в покупки».</p>}
          {depts.map((dept) => (
            <section key={dept}>
              <h2 className="kt-cap">{dept}</h2>
              <div className="kt-card">{open.filter((i) => (i.group_name ?? 'Другое') === dept).map(row)}</div>
            </section>
          ))}
          {bought.length > 0 && (
            <details className="kt-bought">
              <summary>Куплено · {bought.length} ›</summary>
              <div className="kt-card">{bought.map(row)}</div>
              <button className="btn btn-ghost" type="button" style={{ marginTop: 8 }} onClick={clear}>
                Убрать купленное
              </button>
            </details>
          )}
        </div>
      </>
    );

  return (
    <section className="card" aria-labelledby="shop-title" style={{ maxWidth: 760 }}>
      <div className="card-head">
        <h2 className="card-title display" id="shop-title">
          <Icon name="cart" />
          Покупки
        </h2>
        <span className="card-link" style={{ color: 'var(--muted)', fontWeight: 500 }}>
          {shared ? 'общий список семьи' : 'ваш список'}
        </span>
      </div>
      {open.length > 0 && (
        <button className="btn btn-primary" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setStore(true)}>
          <Icon name="cart" size={18} />
          В магазин — крупный список
        </button>
      )}
      {store && <StoreMode items={items} onToggle={toggle} onClose={() => setStore(false)} />}
      <form className="pi-anchor" onSubmit={add} style={{ display: 'flex', gap: 8 }}>
        <label className="sr-only" htmlFor="shop-add">
          Что купить
        </label>
        <ProductInput id="shop-add" className="field" placeholder="Что купить, например «хлеб»" value={name} onChange={setName} onPick={addOne} mark={mark} addNew />
        <button className="btn btn-primary" type="submit" disabled={!name.trim()} aria-label="Добавить в покупки">
          <Icon name="plus" size={18} />
        </button>
      </form>
      {open.length === 0 && bought.length === 0 && (
        <p style={{ margin: 0, color: 'var(--muted)' }}>Список пуст. Добавляйте сюда сами или из рецепта — кнопкой «Недостающее — в покупки».</p>
      )}
      {depts.map((dept) => (
        <div key={dept}>
          <h3 className="group-title" style={{ padding: '8px 0 2px' }}>
            {dept}
          </h3>
          {open.filter((i) => (i.group_name ?? 'Другое') === dept).map(row)}
        </div>
      ))}
      {bought.length > 0 && (
        <details>
          <summary style={{ cursor: 'pointer', fontSize: 'calc(14px * var(--fs))', fontWeight: 600, color: 'var(--muted)', minHeight: 32 }}>Куплено · {bought.length}</summary>
          {bought.map(row)}
          <button className="btn btn-ghost" type="button" style={{ marginTop: 8 }} onClick={clear}>
            Убрать купленное
          </button>
        </details>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- экран

/** Кухня: рецепты с подбором по «что есть дома» и список покупок. */
type KitchenTab = 'home' | 'shopping' | 'recipes' | 'catalog';

export default function Kitchen() {
  const { data } = useApp();
  const params = useSearchParams();
  const router = useRouter();
  const phone = useIsPhone();
  const q = params.get('tab');
  // Старые ссылки: «pantry» и «fridge» теперь одна вкладка «Дома».
  const fromUrl: KitchenTab | null = q === 'shopping' ? 'shopping' : q === 'pantry' || q === 'fridge' || q === 'home' ? 'home' : q === 'catalog' ? 'catalog' : q === 'recipes' ? 'recipes' : null;
  // Без вкладки в адресе — «Готовить»: туда ведут ссылки «что приготовить» и «к рецептам».
  const tab = fromUrl ?? 'recipes';
  const go = (t: KitchenTab) => router.replace(`/kitchen?tab=${t}`);
  // Телефон: у «Дома / Купить / Готовить» своя цветная шапка (вкладки — в нижнем меню).
  const ownHead = phone && tab !== 'catalog';
  const toBuy = data.items.filter((i) => i.checklist_id === data.kitchen.shopping_id && !i.done).length;

  return (
    <>
      {!ownHead && (
      <div className="page-head">
        <h1 className="h1 display" style={{ flex: 1 }}>
          {phone ? 'Каталог' : 'Кухня'}
        </h1>
        {phone && <SectionTabs items={KITCHEN_TABS} label="Кухня" />}
        <div className="tabs-row kitchen-tabs" role="group" aria-label="Раздел кухни">
          <button type="button" aria-pressed={tab === 'home'} onClick={() => go('home')}>
            Дома
          </button>
          <button type="button" aria-pressed={tab === 'shopping'} onClick={() => go('shopping')}>
            <span className="hide-phone" style={{ display: 'inline-flex' }}>
              <Icon name="cart" size={16} />
            </span>
            Купить
            {toBuy > 0 && <span className="badge">{toBuy}</span>}
          </button>
          <button type="button" aria-pressed={tab === 'recipes' || tab === 'catalog'} onClick={() => go('recipes')}>
            Готовить
          </button>
        </div>
        <Link className="btn btn-ghost hide-phone" href="/kitchen/new">
          <Icon name="plus" size={18} />
          Рецепт
        </Link>
      </div>
      )}
      {tab === 'shopping' ? (
        <Shopping />
      ) : tab === 'home' ? (
        <Home />
      ) : tab === 'catalog' ? (
        <Catalog />
      ) : phone ? (
        <Recipes />
      ) : (
        <div className="kitchen-layout">
          <Home />
          <Recipes />
        </div>
      )}
    </>
  );
}
