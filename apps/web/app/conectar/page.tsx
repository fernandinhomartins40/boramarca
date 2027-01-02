import type { Metadata } from 'next';
import { ConnectFromApp } from '@/components/painel/ConnectFromApp';

// Opened by the app with a one-time link: kept out of search engines.
export const metadata: Metadata = {
  title: 'Conectar o WhatsApp',
  robots: { index: false, follow: false },
};

export default function Page() {
  return <ConnectFromApp />;
}
