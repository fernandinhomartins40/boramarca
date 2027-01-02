import { showToast } from '@/components/Toast';
import { mockWhatsAppState } from '@/data/whatsapp';
import { registerSimulation } from '@/dev/simulations';

/**
 * The WhatsApp situations in the dev menu. "Erro" (`whatsapp-pairing-error`) and
 * "Desconexão depois" (`whatsapp-drop`) are the defaults from src/dev/simulations.ts; the
 * connect screen and the global banner listen to them.
 */
registerSimulation({
  id: 'whatsapp-pairing-success',
  label: 'Próximo pareamento conecta',
  description: 'Abra Ajustes → WhatsApp → Conectar: conecta em ~9 s (sucesso).',
  run: () => {
    mockWhatsAppState.failNextPairing = false;
    showToast('O próximo pareamento vai conectar.', 'info');
  },
});
