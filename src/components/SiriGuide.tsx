'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from './AppShell';
import { Icon } from './icons';

type Status = { on: boolean; created_at: string | null; last_used: string | null };

/**
 * Siri и «Команды»: ключ на запись (показывается один раз) и две команды —
 * «Записать» (любая фраза, как «+») и «Фокус» (начать / закончить).
 * Siri узнаёт название команды на своём языке, а диктовка внутри команды —
 * со своим языком, поэтому при английской Siri команду называют по-английски.
 */
export default function SiriGuide() {
  const { toast } = useApp();
  const [st, setSt] = useState<Status | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [origin, setOrigin] = useState('https://media-watch.ru');
  const load = () => api<Status>('shortcuts').then(setSt);
  useEffect(() => {
    setOrigin(window.location.origin);
    load().catch(() => setSt(null));
  }, []);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const create = () =>
    run(async () => {
      setKey((await api<{ token: string }>('shortcuts', 'POST')).token);
    });
  const off = () =>
    run(async () => {
      await api('shortcuts', 'DELETE');
      setKey(null);
    });
  const copy = async (t: string, what: string) => {
    try {
      await navigator.clipboard.writeText(t);
      toast(`${what} — скопировано`);
    } catch {
      toast('Не получилось скопировать — выделите вручную');
    }
  };
  const when = (utc: string) => new Date(`${utc.replace(' ', 'T')}Z`).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const url = `${origin}/task/api/shortcut`;
  const auth = `Bearer ${key ?? 'ваш_ключ'}`;

  const Copy = ({ text, what }: { text: string; what: string }) => (
    <span className="siri-copy">
      <code className="mono">{text}</code>
      <button className="btn btn-ghost wg-copy" type="button" aria-label={`Скопировать: ${what}`} onClick={() => copy(text, what)}>
        Скопировать
      </button>
    </span>
  );

  if (!st) return null;
  return (
    <>
      <section className="card" aria-labelledby="siri-key">
        <h2 className="card-title display" id="siri-key">
          <Icon name="mic" />
          Ключ для «Команд»
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          С ним команда на iPhone записывает траты, дела и покупки и включает «Фокус» — без открытия приложения. Ключ даёт право записывать, поэтому храните его как пароль.
        </p>
        {key ? (
          <>
            <input className="field mono" readOnly value={key} aria-label="Ключ для «Команд»" onFocus={(e) => e.target.select()} />
            <div>
              <button className="btn btn-primary" type="button" onClick={() => copy(key, 'Ключ')}>
                Скопировать ключ
              </button>
            </div>
            <p className="muted" style={{ margin: 0 }}>
              Ключ виден только сейчас — он уже подставлен в шаги ниже. Потеряли или утёк — перевыпустите.
            </p>
          </>
        ) : (
          st.on && (
            <p className="muted" style={{ margin: 0 }}>
              Ключ создан {st.created_at ? when(st.created_at) : ''}
              {st.last_used ? `, команда заходила ${when(st.last_used)}` : ', команда ещё не заходила'}. Показать его снова нельзя — только перевыпустить.
            </p>
          )
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!st.on ? (
            <button className="btn btn-primary" type="button" disabled={busy} onClick={create}>
              Получить ключ
            </button>
          ) : (
            <>
              <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => window.confirm('Старый ключ перестанет работать — в командах нужно будет заменить его. Перевыпустить?') && create()}>
                <Icon name="reset" size={16} /> Перевыпустить
              </button>
              <button className="btn btn-ghost" type="button" disabled={busy} onClick={off}>
                Отключить
              </button>
            </>
          )}
        </div>
      </section>

      <section className="card" aria-labelledby="siri-rec">
        <h2 className="card-title display" id="siri-rec">
          <Icon name="plus" />
          Команда «Записать»
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          Понимает то же, что «+» на главной: «кофе 350», «450 Пятёрочка», «завтра в 9 позвонить маме», «купить молоко», несколько записей в одной фразе.
        </p>
        <ol className="wg-steps">
          <li>
            Откройте «Команды» → <b>+</b> (новая команда).
          </li>
          <li>
            Добавьте действие <b>«Продиктовать текст»</b>. Нажмите на него и выберите <b>Язык: русский</b> — так можно говорить по-русски, даже если Siri на английском.
          </li>
          <li>
            Добавьте <b>«Получить содержимое URL»</b>. Адрес: <Copy text={url} what="Адрес" />
          </li>
          <li>
            Там же нажмите «Показать больше»: <b>Метод — POST</b>; в <b>Заголовки</b> добавьте ключ <code className="mono">Authorization</code> со значением <Copy text={auth} what="Заголовок" />
          </li>
          <li>
            <b>Текст запроса — JSON</b>: добавьте поле <code className="mono">text</code> (Текст), значение — переменная «Продиктованный текст».
          </li>
          <li>
            Добавьте <b>«Показать результат»</b> (или «Произнести текст») — LifeDashboard ответит, что записал: «Записал: трата 450 ₽ · Пятёрочка».
          </li>
          <li>
            Назовите команду. <b>Siri на русском</b> — «Запиши»; <b>Siri на английском</b> — английское название, например «Log it»: Siri узнаёт название только на своём языке.
          </li>
        </ol>
      </section>

      <section className="card" aria-labelledby="siri-focus">
        <h2 className="card-title display" id="siri-focus">
          <Icon name="timer" />
          Команда «Фокус»
        </h2>
        <p className="muted" style={{ margin: 0 }}>
          Одна команда и начинает, и заканчивает: идёт сессия — закончит её, нет — начнёт с направлением прошлого раза. Сессии видны в разделе «Фокус» — включите его в Настройки → Разделы меню.
        </p>
        <ol className="wg-steps">
          <li>
            Новая команда → <b>«Получить содержимое URL»</b> с тем же адресом, методом POST и заголовком <code className="mono">Authorization</code>, что выше.
          </li>
          <li>
            <b>Текст запроса — JSON</b>: поле <code className="mono">action</code> со значением <code className="mono">focus</code>. Хотите выбирать направление — добавьте поле <code className="mono">text</code> с его названием («Японский»).
          </li>
          <li>
            <b>«Показать результат»</b> — и название: «Фокус» или, для английской Siri, «Focus».
          </li>
        </ol>
      </section>

      <section className="card" aria-labelledby="siri-how">
        <h2 className="card-title display" id="siri-how">
          <Icon name="help" />
          Как запускать
        </h2>
        <ul className="wg-steps">
          <li>Голосом: «Привет, Siri, запиши» (или «Hey Siri, log it») — и скажите фразу.</li>
          <li>
            Без голоса: кнопка действия (iPhone 15 Pro и новее), двойное касание задней панели (Настройки → Универсальный доступ → Касание → Касание задней панели) или кнопка в Пункте управления.
          </li>
          <li>Хотите печатать вместо диктовки — замените «Продиктовать текст» на «Запросить ввод».</li>
        </ul>
        <p className="muted" style={{ margin: 0 }}>
          Записанное сразу сохраняется — проверить и поправить можно в приложении. Трата пишется на названный счёт («с карты»), иначе — на тот, с которого была последняя трата.
        </p>
      </section>
    </>
  );
}
