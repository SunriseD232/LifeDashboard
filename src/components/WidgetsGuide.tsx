'use client';

import { useEffect, useState } from 'react';
import { useApp } from './AppShell';
import { Icon } from './icons';
import { WidgetCard } from './SettingsExtra';

/**
 * Экран «Виджеты на телефоне»: ссылка (WidgetCard) и как поставить виджет.
 * iPhone — скрипт для Scriptable (public/widget/lifedashboard-scriptable.js),
 * Android — KWGT: формулы берут готовые строки из ссылки (tasks.lines, money.lines).
 */

const SCRIPT = '/task/widget/lifedashboard-scriptable.js';

function Code({ children }: { children: string }) {
  const { toast } = useApp();
  return (
    <span className="wg-code">
      <code className="mono">{children}</code>
      <button
        className="btn btn-ghost wg-copy"
        type="button"
        aria-label={`Скопировать: ${children}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(children);
            toast('Скопировано');
          } catch {
            toast('Не получилось скопировать — выделите вручную');
          }
        }}
      >
        Копировать
      </button>
    </span>
  );
}

function IPhone() {
  const { toast } = useApp();
  const copyScript = async () => {
    const load = () =>
      fetch(SCRIPT, { cache: 'no-store' }).then((r) => {
        if (!r.ok) throw new Error();
        return r.text();
      });
    try {
      // Safari пускает в буфер только в том же нажатии: ClipboardItem с обещанием держит жест, пока скрипт скачивается.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': load().then((t) => new Blob([t], { type: 'text/plain' })) })]);
      } else {
        await navigator.clipboard.writeText(await load());
      }
      toast('Скрипт скопирован — вставьте его в Scriptable');
    } catch {
      toast('Не получилось скопировать — откройте скрипт по ссылке и скопируйте текст');
    }
  };
  return (
    <ol className="wg-steps">
      <li>
        Установите бесплатное приложение <b>Scriptable</b> из App Store.
      </li>
      <li>
        Нажмите «Получить ссылку» выше и скопируйте её — понадобится в шаге 4.
      </li>
      <li>
        Скопируйте скрипт виджета и в Scriptable нажмите «+», вставьте текст, назовите скрипт «LifeDashboard».
        <div className="wg-actions">
          <button className="btn btn-primary" type="button" onClick={copyScript}>
            Скопировать скрипт
          </button>
          <a className="btn btn-ghost" href={SCRIPT} target="_blank" rel="noreferrer">
            Открыть скрипт
          </a>
        </div>
      </li>
      <li>Запустите скрипт в Scriptable (▶): он попросит ссылку — вставьте её. Она сохранится в Связке ключей iPhone.</li>
      <li>
        Подержите палец на экране «Домой» → «+» → Scriptable → выберите размер → «Добавить». Нажмите на виджет ещё раз, чтобы открыть его настройки: <b>Script</b> — «LifeDashboard».
      </li>
      <li>
        Второй виджет — так же, но в поле <b>Parameter</b> напишите <Code>деньги</Code>
        Пустой Parameter — дела на сегодня, «деньги» — последние операции по счетам.
      </li>
    </ol>
  );
}

function Android() {
  const f = (path: string) => `$wg(gv(ld), json, ".${path}")$`;
  return (
    <>
      <ol className="wg-steps">
        <li>
          Установите <b>KWGT Kustom Widget Maker</b> из Google Play. Свой виджет с нуля собирается и в бесплатной версии (с рекламой).
        </li>
        <li>Нажмите «Получить ссылку» выше и скопируйте её.</li>
        <li>
          На экране «Домой»: долгое нажатие → «Виджеты» → KWGT → размер 4×2 (или 4×4 для длинного списка). Нажмите на пустой виджет — откроется редактор.
        </li>
        <li>
          Вкладка <b>Глобальные</b> (Globals) → «+» → тип «Текст», имя <Code>ld</Code> значение — ваша ссылка. Так ссылка хранится в одном месте.
        </li>
        <li>
          Вкладка <b>Элементы</b> → «+» → «Текст». В поле текста нажмите на формулу и вставьте:
          <div className="wg-formulas">
            <span className="wg-f-label">Заголовок дел</span>
            <Code>{f('tasks.summary')}</Code>
            <span className="wg-f-label">Первая строка дел (вторая — [1], третья — [2]…)</span>
            <Code>{f('tasks.lines[0]')}</Code>
            <span className="wg-f-label">Остаток по счёту</span>
            <Code>{f('money.summary')}</Code>
            <span className="wg-f-label">Последняя операция (дальше — [1], [2]…)</span>
            <Code>{f('money.lines[0]')}</Code>
          </div>
        </li>
        <li>
          Чтобы нажатие открывало приложение: выделите элемент → «Касание» (Touch) → «Открыть ссылку» → <Code>https://media-watch.ru/task/tasks</Code>
          для денег — <Code>https://media-watch.ru/task/money</Code>
        </li>
        <li>Сохраните (значок дискеты вверху).</li>
      </ol>
      <p className="wg-note">Если раздел «Деньги» скрыт, строки денег будут пустыми.</p>
      <p className="wg-note">
        Цвета как в приложении: фон <Code>#2F6BD8</Code> у дел, <Code>#0E7C7B</Code> у денег, текст белый, строки — на белом с радиусом 16. Если данные долго не меняются — в настройках KWGT → «Дополнительно» → «Режим обновления» выберите «Быстрый» (тратит чуть больше батареи).
      </p>
      <p className="wg-note">Этот способ собран по документации KWGT и на Android-телефоне ещё не проверялся — если что-то называется иначе, напишите в поддержку.</p>
    </>
  );
}

export default function WidgetsGuide() {
  const [os, setOs] = useState<'ios' | 'android'>('ios');
  // С Android-телефона сразу открываем его инструкцию (после гидрации — сервер не знает, какой телефон).
  useEffect(() => {
    if (/android/i.test(navigator.userAgent)) setOs('android');
  }, []);
  return (
    <>
      <WidgetCard />
      <section className="card" aria-labelledby="set-widget-how">
        <h2 className="card-title display" id="set-widget-how">
          <Icon name="help" />
          Как поставить виджет
        </h2>
        <div className="wg-seg" role="group" aria-label="Телефон">
          <button type="button" aria-pressed={os === 'ios'} className="chip" onClick={() => setOs('ios')}>
            iPhone
          </button>
          <button type="button" aria-pressed={os === 'android'} className="chip" onClick={() => setOs('android')}>
            Android
          </button>
        </div>
        {os === 'ios' ? <IPhone /> : <Android />}
        <p className="wg-note">Виджет только показывает: отметить дело или записать трату — в самом приложении, нажатием на виджет.</p>
      </section>
    </>
  );
}
