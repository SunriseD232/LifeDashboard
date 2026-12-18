import { WeatherCard } from '@/components/Settings';
import SubPage from '@/components/SubPage';

export const metadata = { title: 'Погода' };

export default function Page() {
  return (
    <SubPage title="Погода" back="/settings" backLabel="Настройки">
      <WeatherCard />
    </SubPage>
  );
}
