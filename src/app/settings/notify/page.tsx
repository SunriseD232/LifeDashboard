import { NotifyCard } from '@/components/Settings';
import SubPage from '@/components/SubPage';

export const metadata = { title: 'Уведомления' };

export default function Page() {
  return (
    <SubPage title="Уведомления" back="/settings" backLabel="Настройки">
      <NotifyCard />
    </SubPage>
  );
}
