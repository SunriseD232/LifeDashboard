import FamilyCard from '@/components/Family';
import SubPage from '@/components/SubPage';

export const metadata = { title: 'Семья' };

export default function Page() {
  return (
    <SubPage title="Семья" back="/settings" backLabel="Настройки">
      <FamilyCard />
    </SubPage>
  );
}
