import { CalendarCard, HolidaysCard } from '@/components/SettingsExtra';
import SubPage from '@/components/SubPage';

export const metadata = { title: 'Календарь и праздники' };

export default function Page() {
  return (
    <SubPage title="Календарь и праздники" back="/settings" backLabel="Настройки">
      <CalendarCard />
      <HolidaysCard />
    </SubPage>
  );
}
