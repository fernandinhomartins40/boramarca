import { notFound } from 'next/navigation';
import { BookingSlug } from '@boramarca/shared';
import { PublicBookingPage } from '@/components/site/PublicBookingPage';

export const metadata = { title: 'Agendar horário · Bora Marca', robots: { index: false } };

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!BookingSlug.safeParse(slug).success) notFound();
  return <PublicBookingPage slug={slug} />;
}
