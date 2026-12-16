'use client';

import Link from 'next/link';
import { useRef, useState, type CSSProperties } from 'react';
import { api } from '@/lib/api';
import { currency, formatMinor, money, parseAmount } from '@/lib/currencies';
import { ACCOUNT_KINDS, type AccountKind, type MoneyAccount } from '@/lib/money';
import { Icon } from '../icons';
import { useSheet } from '../useModalFocus';
import { useMoney } from './MoneyShell';
import { catColor, Layer } from './MoneyParts';
import SectionTabs from '../SectionTabs';
import { MONEY_TABS } from '@/lib/superapp';
import { useGoalProgress } from './MoneyGoals';

/** Счета: остатки, итог в основной валюте, добавить и поправить. */
export default function MoneyAccounts() {
  const { data, toBase, shown } = useMoney();
  const [edit, setEdit] = useState<MoneyAccount | 'new' | null>(null);
  const [showArchive, setShowArchive] = useState(false);
  const base = data.settings!.base_currency;
  const active = data.accounts.filter((a) => !a.archived);
  const archived = data.accounts.filter((a) => a.archived);
  const total = active.reduce((s, a) => s + (toBase(a.balance_minor, a.currency) ?? 0), 0);
  const canAdd = shown('accounts') || data.accounts.length === 0;

  return (
    <>
      <header className="m-head">
        <div className="m-head-top">
          <h1 className="display m-h1" style={{ flex: 1 }}>
            Счета
          </h1>
          {shown('import') && (
            <Link className="btn btn-ghost m-dt" href="/money/import">
              <Icon name="download" size={18} />
              Импорт
            </Link>
          )}
          {shown('import') && (
            <Link className="m-pill m-ph" href="/money/import">
              Импорт выписки
            </Link>
          )}
          {canAdd && (
            <button className="btn btn-primary m-dt" type="button" onClick={() => setEdit('new')}>
              <Icon name="plus" size={18} />
              Счёт
            </button>
          )}
        </div>
        <SectionTabs items={MONEY_TABS} label="Деньги" />
        <div className="m-hero m-ph">
          <div className="m-hero-cap">Всего на счетах</div>
          <div className="m-hero-sum m-hero-sum-s mono" style={{ fontSize: 'calc(40px * var(--fs))' }}>
            {money(total, base, { whole: true })}
          </div>
        </div>
      </header>
      <main className="m-main">
        <section className="m-card m-dt-card" style={{ gap: 2 }}>
          <div className="muted m-small">Всего</div>
          <div className="display m-total">{money(total, base, { whole: true })}</div>
        </section>
        <div className="m-card m-dt-card" style={{ gap: 0, padding: '2px 14px' }}>
          {active.map((a) => (
            <AccountRow key={a.id} a={a} onOpen={() => setEdit(a)} />
          ))}
        </div>
        {/* Телефон: счета плитками по два в ряд. */}
        <div className="m-tiles m-ph">
          {active.map((a) => (
            <AccountTile key={a.id} a={a} onOpen={() => setEdit(a)} />
          ))}
          {canAdd && (
            <button type="button" className="m-acct m-acct-add" onClick={() => setEdit('new')}>
              <Icon name="plus" size={22} />
              <b>Новый счёт</b>
            </button>
          )}
        </div>
        <PlansBlock />
        {archived.length > 0 && (
          <>
            <button className="btn btn-ghost" type="button" onClick={() => setShowArchive(!showArchive)}>
              {showArchive ? 'Скрыть архив' : `Архив · ${archived.length}`}
            </button>
            {showArchive && (
              <div className="m-card" style={{ gap: 0, padding: '2px 14px' }}>
                {archived.map((a) => (
                  <AccountRow key={a.id} a={a} onOpen={() => setEdit(a)} />
                ))}
              </div>
            )}
          </>
        )}
      </main>
      {edit && <AccountSheet account={edit === 'new' ? null : edit} onClose={() => setEdit(null)} />}
    </>
  );
}

/** Плитка счёта (телефон): цвет по типу — карта тёмная, накопления цвета раздела, семейный синий, наличные белые. */
function AccountTile({ a, onOpen }: { a: MoneyAccount; onOpen: () => void }) {
  const tone = a.shared ? 'blue' : a.kind === 'deposit' ? 'sec' : a.kind === 'card' ? 'dark' : 'light';
  const kind = a.shared ? 'Семья · общий' : a.kind === 'deposit' ? 'Накопительный' : a.kind === 'card' ? 'Карта' : (ACCOUNT_KINDS.find((k) => k.id === a.kind)?.label ?? 'Счёт');
  return (
    <button type="button" className={`m-acct m-acct-${tone}`} onClick={onOpen}>
      <span className="m-acct-kind">
        {kind}
        {a.card_last4 && ` · *${a.card_last4}`}
      </span>
      <b>{a.name}</b>
      <span className="m-acct-sum mono">{money(a.balance_minor, a.currency, { whole: true })}</span>
    </button>
  );
}

/** Под плитками (телефон): цели с полосками и итог по долгам. */
function PlansBlock() {
  const { data, shown, toBase } = useMoney();
  const progress = useGoalProgress();
  const base = data.settings!.base_currency;
  const open = data.debts.filter((x) => !x.closed);
  const line = (dir: 'lent' | 'borrowed', label: string) => {
    const list = open.filter((x) => x.direction === dir);
    if (!list.length) return null;
    const left = (x: (typeof open)[number]) => x.amount_minor - x.paid_minor;
    const who = list.length === 1 ? `${list[0].person} — ${money(left(list[0]), list[0].currency, { trim: true })}` : `${list.length}, всего ${money(list.reduce((s, x) => s + (toBase(left(x), x.currency) ?? 0), 0), base, { trim: true })}`;
    return `${label}: ${who}`;
  };
  const debtLines = [line('lent', 'Мне должны'), line('borrowed', 'Я должен')].filter(Boolean);
  return (
    <>
      {shown('goals') && data.goals.length > 0 && (
        <section className="m-card m-ph m-plans">
          <div className="m-card-head">
            <h2 className="m-card-title">Цели</h2>
            <Link className="m-card-link" href="/money/goals">
              Все<span className="sr-only"> цели</span>
            </Link>
          </div>
          {data.goals.slice(0, 4).map((g) => {
            const p = progress(g);
            return (
              <div key={g.id} className="m-catbar">
                <div className="m-row-between">
                  <span>{g.name}</span>
                  <span className="mono">
                    {money(p.have, g.currency, { trim: true })} <span className="muted">/ {money(g.target_minor, g.currency, { trim: true })}</span>
                  </span>
                </div>
                <div className="bar" style={{ '--ic': catColor(g.id) } as CSSProperties}>
                  <i style={{ width: `${Math.max(2, Math.round(p.share * 100))}%` }} />
                </div>
              </div>
            );
          })}
        </section>
      )}
      {shown('debts') && debtLines.length > 0 && (
        <Link className="m-card m-ph m-plans m-debtrow" href="/money/debts">
          <span>
            <b>Долги</b>
            {debtLines.map((t) => (
              <small key={t}>{t}</small>
            ))}
          </span>
          <span className="muted" aria-hidden="true">
            ›
          </span>
        </Link>
      )}
    </>
  );
}

function AccountRow({ a, onOpen }: { a: MoneyAccount; onOpen: () => void }) {
  return (
    <button type="button" className="m-op" onClick={onOpen}>
      <span className="m-cur">{a.currency}</span>
      <span className="m-op-t">
        <b>{a.name}</b>
        <small>
          {ACCOUNT_KINDS.find((k) => k.id === a.kind)?.label}
          {a.card_last4 && ` · *${a.card_last4}`}
          {a.shared && ' · семейный'}
          {a.author && ` · ${a.author}`}
        </small>
      </span>
      <span className="m-op-r">
        <span className="mono">{money(a.balance_minor, a.currency)}</span>
      </span>
    </button>
  );
}

function AccountSheet({ account, onClose }: { account: MoneyAccount | null; onClose: () => void }) {
  const { data, reload, toast, shown } = useMoney();
  const base = data.settings!.base_currency;
  const [name, setName] = useState(account?.name ?? '');
  const [kind, setKind] = useState<AccountKind>(account?.kind ?? 'card');
  const [cur, setCur] = useState(account?.currency ?? base);
  const [opening, setOpening] = useState(account ? formatMinor(account.opening_minor, account.currency).replace(/ /g, '').replace('−', '-') : '');
  const [shared, setShared] = useState(account?.shared ?? false);
  const [archived, setArchived] = useState(account?.archived ?? false);
  const [last4, setLast4] = useState(account?.card_last4 ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const readOnly = !!account && !account.mine;
  const currencies = [base, ...data.settings!.currencies];

  async function save() {
    setError(null);
    const neg = /^\s*[−-]/.test(opening);
    const n = opening.trim() ? parseAmount(opening.replace(/^\s*[−-]/, ''), cur) : 0;
    if (n === null) return setError('Не понял остаток — введите число, например 15 000.');
    if (!name.trim()) return setError('Как назвать счёт?');
    if (last4.trim() && !/^\d{4}$/.test(last4.trim())) return setError('Последние цифры карты — ровно 4 цифры.');
    const body = { name: name.trim(), kind, currency: cur, opening_minor: neg ? -n : n, shared, archived, card_last4: last4.trim() || null };
    setBusy(true);
    try {
      await (account ? api(`money/accounts/${account.id}`, 'PATCH', body) : api('money/accounts', 'POST', body));
      await reload();
      toast(account ? 'Сохранено' : 'Счёт добавлен');
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  async function remove() {
    if (!account) return;
    setBusy(true);
    try {
      await api(`money/accounts/${account.id}`, 'DELETE');
      await reload();
      toast('Счёт удалён');
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  const box = useRef<HTMLElement>(null);
  useSheet(box, onClose);
  return (
    <Layer>
    <div className="sheet-scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section ref={box} className="sheet m-sheet" role="dialog" aria-modal="true" aria-label={account ? 'Счёт' : 'Новый счёт'}>
        <div className="sheet-head">
          <h2 className="display" style={{ margin: 0, fontSize: 'calc(18px * var(--fs))', flex: 1 }}>
            {account ? account.name : 'Новый счёт'}
          </h2>
          <button className="icon-btn bare" type="button" onClick={onClose} aria-label="Закрыть">
            <Icon name="x" />
          </button>
        </div>
        {readOnly ? (
          <p className="muted" style={{ margin: 0 }}>
            Семейный счёт завёл {account!.author}. Менять его может только тот, кто завёл, а записывать на него операции — все в семье.
          </p>
        ) : (
          <>
            <label className="m-field">
              <span className="label">Название</span>
              <input className="field" value={name} maxLength={60} placeholder="Т-Банк, наличные, Wise…" onChange={(e) => setName(e.target.value)} autoFocus={!account} />
            </label>
            <label className="m-field">
              <span className="label">Тип</span>
              <select className="field" value={kind} onChange={(e) => setKind(e.target.value as AccountKind)}>
                {ACCOUNT_KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            {shown('currencies') && (
              <label className="m-field">
                <span className="label">Валюта</span>
                <select className="field" value={cur} onChange={(e) => setCur(e.target.value)}>
                  {currencies.map((c) => (
                    <option key={c} value={c}>
                      {c} — {currency(c).name}
                    </option>
                  ))}
                </select>
                {account && <span className="muted m-small">Когда на счёте есть операции, валюту уже не поменять.</span>}
              </label>
            )}
            <label className="m-field">
              <span className="label">{account ? 'Начальный остаток' : 'Сколько на нём сейчас'}</span>
              <input className="field" inputMode="decimal" placeholder="0" value={opening} onChange={(e) => setOpening(e.target.value)} />
            </label>
            {shown('sms') && kind === 'card' && (
              <label className="m-field">
                <span className="label">Последние 4 цифры карты</span>
                <input className="field mono" inputMode="numeric" maxLength={4} placeholder="1234" value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, ''))} />
                <span className="muted m-small">По ним SMS от банка попадёт на этот счёт.</span>
              </label>
            )}
            {data.family && shown('family') && (
              <label className="m-check">
                <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
                Семейный — видят и пополняют все в семье
              </label>
            )}
            {account && (
              <label className="m-check">
                <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />В архиве — не показывать в списках
              </label>
            )}
            {error && (
              <p className="m-error" role="alert">
                {error}
              </p>
            )}
            <div className="m-actions">
              {account && (
                <button className="btn btn-danger-ghost" type="button" disabled={busy} onClick={remove}>
                  Удалить
                </button>
              )}
              <button className="btn btn-primary" type="button" disabled={busy} onClick={save} style={{ flex: 1 }}>
                {account ? 'Сохранить' : 'Добавить'}
              </button>
            </div>
          </>
        )}
      </section>
    </div>
    </Layer>
  );
}
