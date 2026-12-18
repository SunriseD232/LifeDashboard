import { ThemeCard } from '@/components/Settings';
import SubPage from '@/components/SubPage';

export const metadata = { title: 'Оформление' };

export default function Page() {
  return (
    <SubPage title="Оформление" back="/settings" backLabel="Настройки">
      <ThemeCard />
    </SubPage>
  );
}
