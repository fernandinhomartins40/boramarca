import { useState } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { Speaker, Trash2 } from 'lucide-react-native';
import type { AssistantDevice } from '@boramarca/shared';
import {
  BottomSheet,
  Button,
  Card,
  ErrorState,
  Header,
  ListItem,
  Screen,
  Skeleton,
  Text,
  TextField,
  showToast,
} from '@/components';
import { data } from '@/data';
import { errorMessage } from '@/features/settings/format';
import { Section } from '@/features/settings/Section';
import { useLoad } from '@/features/settings/useLoad';
import { useTheme } from '@/theme';

const load = () => data.assistant.list();

const lastSeen = (d: AssistantDevice) =>
  d.lastSeenAt
    ? `Visto ${new Date(d.lastSeenAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`
    : 'Ainda não conectou';

/** Ajustes › Assistente: connect the voice assistant (ESP32) with the code it shows, list, remove. */
export default function AssistantScreen() {
  const t = useTheme();
  const res = useLoad(load);
  return (
    <Screen edges={['top', 'left', 'right']} scroll>
      <Header title="Assistente de voz" onBack={() => router.back()} />
      {res.loading ? (
        <Skeleton height={t.touchTarget.min * 4} radius="lg" />
      ) : res.error || !res.data ? (
        <ErrorState message={res.error ?? undefined} onRetry={res.reload} />
      ) : (
        <Content devices={res.data} onChange={res.setData} />
      )}
    </Screen>
  );
}

function Content({
  devices,
  onChange,
}: {
  devices: AssistantDevice[];
  onChange: (d: AssistantDevice[]) => void;
}) {
  const t = useTheme();
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<AssistantDevice | null>(null);

  async function connect() {
    if (!/^\d{6}$/.test(code)) return showToast('O código tem 6 dígitos.', 'danger');
    setBusy(true);
    try {
      const d = await data.assistant.claim({ code, name: name.trim() || 'Assistente' });
      onChange([d, ...devices]);
      setCode('');
      setName('');
      showToast('Assistente conectado. Ele avisa quando estiver pronto.');
    } catch (e) {
      showToast(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  async function remove(d: AssistantDevice) {
    setBusy(true);
    try {
      await data.assistant.remove(d.id);
      onChange(devices.filter((x) => x.id !== d.id));
      setRemoving(null);
      showToast('Assistente desconectado.', 'info');
    } catch (e) {
      showToast(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Card variant="accentSoft" style={{ gap: t.spacing.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
          <Speaker color={t.colors.text} size={t.sizes.iconLg} />
          <Text variant="heading" style={{ flex: 1 }}>
            Avisos e respostas por voz
          </Text>
        </View>
        <Text color="textMuted">
          O assistente fica no balcão: avisa em voz alta quando chega uma decisão e quando a próxima
          cliente está chegando, e responde “quem é a próxima?”. Diga “Ei, Bora Marca” ou aperte o
          botão.
        </Text>
      </Card>

      <Section
        title="Conectar um aparelho"
        subtitle="Ligue o assistente e conecte ao Wi-Fi. Ele mostra e fala um código de 6 dígitos."
      >
        <View style={{ padding: t.spacing.sm, gap: t.spacing.md }}>
          <TextField
            label="Código do aparelho"
            value={code}
            onChangeText={(v) => setCode(v.replace(/\D/g, '').slice(0, 6))}
            keyboardType="number-pad"
            placeholder="000000"
            maxLength={6}
          />
          <TextField
            label="Nome (opcional)"
            value={name}
            onChangeText={setName}
            placeholder="Ex.: Balcão"
            maxLength={60}
          />
          <Button label="Conectar" onPress={connect} loading={busy && !removing} />
        </View>
      </Section>

      {devices.length > 0 ? (
        <Section title="Aparelhos conectados">
          {devices.map((d) => (
            <ListItem
              key={d.id}
              icon={Speaker}
              title={d.name}
              subtitle={lastSeen(d)}
              chevron={false}
              onPress={() => setRemoving(d)}
              right={<Trash2 color={t.colors.textMuted} size={t.sizes.icon} />}
            />
          ))}
        </Section>
      ) : null}

      <BottomSheet
        visible={!!removing}
        onClose={() => setRemoving(null)}
        title={`Desconectar ${removing?.name ?? ''}?`}
        subtitle="Ele para de avisar e de responder na hora. Para usar de novo, conecte com um novo código."
      >
        <Button
          label="Desconectar"
          variant="danger"
          loading={busy}
          onPress={() => removing && void remove(removing)}
        />
        <Button label="Cancelar" variant="neutral" onPress={() => setRemoving(null)} />
      </BottomSheet>
    </>
  );
}
