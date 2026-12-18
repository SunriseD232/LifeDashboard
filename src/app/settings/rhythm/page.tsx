import { RhythmCard } from '@/components/SettingsExtra';
import SubPage from '@/components/SubPage';

export const metadata = { title: 'Ритм дня' };

export default function Page() {
  return (
    <SubPage title="Ритм дня" back="/settings" backLabel="Настройки">
      <RhythmCard />
    </SubPage>
  );
}
