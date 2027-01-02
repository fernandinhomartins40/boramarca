'use client';

import { PageHeader } from './ui';
import { useSession } from './PanelShell';
import { WhatsAppConnect } from './WhatsAppConnect';

/** "WhatsApp" in the owner panel. */
export function WhatsAppPage() {
  const { api, me } = useSession();
  return (
    <>
      <PageHeader
        title="WhatsApp"
        subtitle="Conecte o número que seus clientes já usam para falar com você."
      />
      <div className="max-w-2xl">
        <WhatsAppConnect api={api} phone={me.professional.phone} />
      </div>
    </>
  );
}
