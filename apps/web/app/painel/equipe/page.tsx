import { BookingLink } from '@/components/painel/BookingLink';
import { TeamPage } from '@/components/painel/TeamPage';
export const metadata = { title: 'Equipe · Painel' };

export default function Page() {
  return (
    <>
      <BookingLink />
      <TeamPage />
    </>
  );
}
