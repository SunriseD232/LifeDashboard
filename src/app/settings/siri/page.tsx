import SiriGuide from '@/components/SiriGuide';
import SubPage from '@/components/SubPage';

export const metadata = { title: 'Siri и «Команды»' };

export default function Page() {
  return (
    <SubPage title="Siri и «Команды»" back="/settings" backLabel="Настройки">
      <SiriGuide />
    </SubPage>
  );
}
