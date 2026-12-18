import WidgetsGuide from '@/components/WidgetsGuide';
import SubPage from '@/components/SubPage';

export const metadata = { title: 'Виджеты на телефоне' };

export default function Page() {
  return (
    <SubPage title="Виджеты на телефоне" back="/settings" backLabel="Настройки">
      <WidgetsGuide />
    </SubPage>
  );
}
