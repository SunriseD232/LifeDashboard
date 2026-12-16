'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from './AppShell';
import { Icon } from './icons';
import { NotifyRowHead } from './PushPanel';

/**
 * Каналы, которые заметнее push: Telegram-бот и будильники «Команд» iOS.
 * Push на iPhone не звучит в беззвучном режиме — будильник «Часов» звонит
 * всегда, а Telegram висит непрочитанным в отдельном чате.
 */

interface Status {
  telegram: { configured: boolean; linked: boolean; since: string | null };
  alarms: { on: boolean; created_at: string | null; last_used: string | null; upcoming: { time: string; title: string; day: string }[] };
}

const ALARMS_URL = 'https://media-watch.ru/task/api/alarms';
const small = { margin: 0, fontSize: 'calc(13px * var(--fs))', color: 'var(--muted)' } as const;

function Copy({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <code className="mono" style={{ flex: '1 1 200px', minWidth: 0, overflowWrap: 'anywhere', fontSize: 'calc(13px * var(--fs))', background: 'var(--surface-2, var(--panel))', padding: '6px 8px', borderRadius: 8 }}>
        {value}
      </code>
      <button
        className="btn btn-ghost"
        type="button"
        aria-label={`Скопировать: ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          } catch {
            /* без доступа к буферу — выделите и скопируйте вручную */
          }
        }}
      >
        {done ? 'Скопировано' : 'Копировать'}
      </button>
    </div>
  );
}

const when = (utc: string) => new Date(`${utc.replace(' ', 'T')}Z`).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function NotifyChannels({ toast }: { toast: (m: string) => void }) {
  // Включили или выключили будильники — обновим данные: от этого зависит «Как напоминать» по умолчанию.
  const { reload } = useApp();
  const [s, setS] = useState<Status | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [guide, setGuide] = useState(false);
  const [openTg, setOpenTg] = useState(false);
  const [openAl, setOpenAl] = useState(false);
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(() => api<Status>('notify').then(setS), []);
  useEffect(() => {
    load().catch(() => setS(null));
    return () => {
      if (poll.current) clearInterval(poll.current);
    };
  }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const connect = () =>
    run(async () => {
      const r = await api<{ url: string }>('notify/telegram', 'POST', { tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
      setLink(r.url);
      // Пока человек в Telegram жмёт «Start» — проверяем, привязался ли.
      if (poll.current) clearInterval(poll.current);
      let n = 0;
      poll.current = setInterval(async () => {
        n++;
        const next = await api<Status>('notify').catch(() => null);
        if (next) setS(next);
        if (next?.telegram.linked || n > 60) {
          if (poll.current) clearInterval(poll.current);
          if (next?.telegram.linked) {
            setLink(null);
            toast('Telegram подключён');
          }
        }
      }, 3000);
    });

  if (!s) return null;
  const tg = s.telegram;
  const al = s.alarms;

  return (
    <>
      {tg.configured && (
        <div className="nrow" data-open={openTg || undefined}>
        <NotifyRowHead icon="chat" color="var(--sec-money)" title="Telegram" sub={tg.linked ? 'напоминания с кнопками и итог дня' : 'напоминания с кнопками «Сделано» и «Через час»'} chip={tg.linked ? 'подключён' : 'подключить'} on={tg.linked} open={openTg} onToggle={() => setOpenTg(!openTg)} />
        <div className="panel nrow-body" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <span style={{ color: tg.linked ? 'var(--accent-ink)' : 'var(--muted)', paddingTop: 2 }}>
              <Icon name="chat" />
            </span>
            <div style={{ flex: '1 1 220px', minWidth: 0, fontSize: 'calc(14px * var(--fs))' }}>
              <strong>{tg.linked ? 'Telegram подключён' : 'Напоминания в Telegram'}</strong>
              <div style={{ color: 'var(--muted)' }}>
                {tg.linked
                  ? 'Бот присылает напоминания с кнопками «Сделано» и «Через час» и итог дня.'
                  : 'Заметнее push: отдельный чат, непрочитанное висит, приходит и на компьютер. Кнопки «Сделано» и «Через час» прямо в сообщении.'}
              </div>
            </div>
            {tg.linked ? (
              <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => run(async () => (await api('notify/telegram', 'DELETE'), await load()))}>
                Отключить
              </button>
            ) : (
              !link && (
                <button className="btn btn-primary" type="button" disabled={busy} onClick={connect}>
                  {busy ? 'Готовим ссылку…' : 'Подключить'}
                </button>
              )
            )}
          </div>
          {link && !tg.linked && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <a className="btn btn-primary" href={link} target="_blank" rel="noreferrer">
                Открыть Telegram
              </a>
              <span style={small}>и нажмите «Start». Ссылка работает 15 минут.</span>
            </div>
          )}
        </div>
        </div>
      )}

      <div className="nrow" data-open={openAl || undefined}>
      <NotifyRowHead icon="clock" color="var(--sec-kitchen)" title="Будильники на iPhone" sub={al.on ? (al.last_used ? `команда заходила ${when(al.last_used)}` : 'команда ещё не заходила') : 'звонят даже в беззвучном режиме'} chip={al.on ? 'вкл' : 'настроить'} on={al.on} open={openAl} onToggle={() => setOpenAl(!openAl)} />
      <div className="panel nrow-body" style={{ padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <span style={{ color: al.on ? 'var(--accent-ink)' : 'var(--muted)', paddingTop: 2 }}>
            <Icon name="clock" />
          </span>
          <div style={{ flex: '1 1 220px', minWidth: 0, fontSize: 'calc(14px * var(--fs))' }}>
            <strong>Будильники на iPhone</strong>
            <div style={{ color: 'var(--muted)' }}>
              Push в беззвучном режиме не звучит, а будильник «Часов» звонит всегда. Для напоминаний «Будильником» команда iPhone сама ставит будильники.
            </div>
            {al.on && !token && (
              <div style={small}>
                Ключ создан {when(al.created_at!)}
                {al.last_used ? `, команда заходила ${when(al.last_used)}` : ', команда ещё не заходила'}.
              </div>
            )}
          </div>
          {!token && (
            <button className="btn btn-ghost" type="button" disabled={busy} onClick={() => run(async () => (setToken((await api<{ token: string }>('notify/alarms', 'POST')).token), setGuide(true), await load(), await reload()))}>
              {al.on ? 'Новый ключ' : 'Настроить'}
            </button>
          )}
        </div>
        {al.on && !token && <p style={small}>Новый ключ отключит старый — в команде его придётся заменить.</p>}
        {al.upcoming.length > 0 && (
          <p style={small}>
            Ещё не отданы команде: {al.upcoming.map((a) => `${a.time} ${a.title}`).join(' · ')}
          </p>
        )}
        {token && (
          <>
            <p style={{ ...small, color: 'var(--ink)' }}>Ключ показывается один раз — сохраните его в команде:</p>
            <Copy value={`Bearer ${token}`} label="заголовок с ключом" />
          </>
        )}
        {(guide || token) && (
          <ol style={{ margin: 0, paddingLeft: 18, fontSize: 'calc(14px * var(--fs))', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <li>
              «Команды» → «Автоматизация» → «+» → «Время суток»: 07:00, ежедневно, «Запускать сразу».
            </li>
            <li>
              Действие «Получить содержимое URL»:
              <Copy value={ALARMS_URL} label="адрес" />
              Заголовки → «Добавить новый заголовок»: ключ <code>Authorization</code>, значение — строка с ключом выше.
            </li>
            <li>«Получить значение словаря»: ключ <code>alarms</code>.</li>
            <li>«Повторить с каждым» и внутри — «Получить значение словаря»: ключ <code>time</code> из «Объекта повтора».</li>
            <li>Там же «Создать будильник» (приложение «Часы»): время — полученное значение; метку можно взять из ключа <code>title</code>.</li>
            <li>Добавьте ещё пару таких автоматизаций, например на 12:00 и 17:00, — тогда будильник появится и у напоминаний, заведённых днём. Повторный запуск будильники не задваивает.</li>
          </ol>
        )}
        {(guide || token) && (
          <p style={small}>
            Команда видит напоминания «Будильником» на ближайшие сутки. Если в вашей версии iOS действия называются чуть иначе, ищите их по словам «URL», «словарь», «будильник». Прозвеневший будильник выключите в «Часах» сами — команда старые не удаляет.
          </p>
        )}
        {!guide && !token && al.on && (
          <button className="btn btn-ghost" type="button" style={{ alignSelf: 'flex-start' }} onClick={() => setGuide(true)}>
            Как настроить команду
          </button>
        )}
        {al.on && (
          <button className="btn btn-ghost" type="button" style={{ alignSelf: 'flex-start' }} disabled={busy} onClick={() => run(async () => (await api('notify/alarms', 'DELETE'), setToken(null), await load(), await reload()))}>
            Отключить будильники
          </button>
        )}
      </div>
      </div>
    </>
  );
}
