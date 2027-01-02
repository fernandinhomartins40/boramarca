import { useEffect, useRef, useState } from 'react';
import { AppState, Linking, View } from 'react-native';
import {
  ExternalLink,
  MessageCircle,
  Pause,
  RefreshCw,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react-native';
import type { WhatsAppStatusResponse } from '@boramarca/shared';
import {
  Avatar,
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Header,
  Screen,
  Text,
  VoiceOrb,
  showToast,
} from '@/components';
import { data } from '@/data';
import { formatPhone } from '@/features/auth/phone';
import { errorMessage } from '@/features/settings/format';
import { useTheme } from '@/theme';
import { useWhatsAppStore } from './store';

type Step = 'intro' | 'waiting' | 'connecting' | 'connected' | 'error';

const POLL_MS = 2000;

/**
 * Conectar o WhatsApp (prompt 02): the connection lives on the server and is made on the web panel,
 * where the risk notice, the pairing code and the QR are. The app opens that page already logged in
 * (one-time address) and follows the status: intro → waiting → connecting → connected | error.
 */
export function ConnectFlow({ onDone, onBack }: { onDone: () => void; onBack?: () => void }) {
  const t = useTheme();
  const [step, setStep] = useState<Step>('intro');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<WhatsAppStatusResponse | null>(null);
  /** Status before opening the page: an old error must not look like the answer to this attempt. */
  const before = useRef<string | null>(null);

  async function openPage() {
    setBusy(true);
    try {
      before.current = (await data.whatsapp.getStatus()).updatedAt;
      const { url } = await data.whatsapp.createWebLink();
      await Linking.openURL(url);
      setStep('waiting');
    } catch (e) {
      showToast(errorMessage(e), 'danger');
    } finally {
      setBusy(false);
    }
  }

  // Came back from the page through the app's address, already connected: no need to start over.
  useEffect(() => {
    let active = true;
    data.whatsapp
      .getStatus()
      .then((s) => {
        if (!active || s.status !== 'connected') return;
        setResult(s);
        setStep('connected');
        useWhatsAppStore.getState().set(s);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Follows the connection while the page is open, and right away when the person comes back.
  const following = step === 'waiting' || step === 'connecting';
  useEffect(() => {
    if (!following) return;
    let active = true;
    const check = async () => {
      const s = await data.whatsapp.getStatus().catch(() => null);
      if (!s || !active) return;
      if (s.status === 'connecting') setStep('connecting');
      else if (
        s.status === 'connected' ||
        (s.status === 'error' && s.updatedAt !== before.current)
      ) {
        setResult(s);
        setStep(s.status);
        useWhatsAppStore.getState().set(s);
      } else setStep('waiting');
    };
    const timer = setInterval(check, POLL_MS);
    const appState = AppState.addEventListener('change', (s) => {
      if (s === 'active') void check();
    });
    return () => {
      active = false;
      clearInterval(timer);
      appState.remove();
    };
  }, [following]);

  const back = () => (following ? setStep('intro') : onBack?.());
  const showBack = step !== 'connected' && (following || !!onBack);
  const header = <Header onBack={showBack ? back : undefined} showLogo />;

  if (step === 'connecting')
    return (
      <Screen>
        {header}
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <EmptyState
            art={<VoiceOrb state="pensando" size={t.sizes.orb * 0.7} />}
            title="Conectando ao seu WhatsApp…"
            message="Deixe o WhatsApp aberto por alguns segundos."
          />
        </View>
      </Screen>
    );

  if (step === 'connected')
    return (
      <Screen footer={<Button label="Continuar" size="lg" onPress={onDone} style={{ flex: 1 }} />}>
        {header}
        <View style={{ flex: 1, justifyContent: 'center', gap: t.spacing.lg }}>
          <EmptyState
            art={
              <View
                style={{
                  width: t.sizes.avatarLg,
                  height: t.sizes.avatarLg,
                  borderRadius: t.radii.pill,
                  backgroundColor: t.colors.accent,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <ShieldCheck color={t.colors.onAccent} size={t.sizes.iconLg} />
              </View>
            }
            title="Pronto! Seu WhatsApp está conectado."
            message="O Bora Marca já pode atender e agendar seus clientes."
          />
          <Card
            variant="accentSoft"
            style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}
          >
            <Avatar name={result?.profileName ?? 'WhatsApp'} />
            <View style={{ flex: 1 }}>
              {result?.profileName ? <Text weight="semibold">{result.profileName}</Text> : null}
              <Text variant="heading">{formatPhone(result?.phone)}</Text>
            </View>
          </Card>
        </View>
      </Screen>
    );

  if (step === 'error')
    return (
      <Screen>
        {header}
        <View style={{ flex: 1, justifyContent: 'center' }}>
          <ErrorState
            title="Não deu para conectar"
            message={
              result?.errorMessage ?? 'Confira a internet dos dois celulares e tente de novo.'
            }
            onRetry={() => setStep('intro')}
          />
        </View>
      </Screen>
    );

  if (step === 'waiting')
    return (
      <Screen
        scroll
        footer={
          <Button
            label="Abrir a página de novo"
            variant="neutral"
            icon={RefreshCw}
            loading={busy}
            onPress={openPage}
            style={{ flex: 1 }}
          />
        }
      >
        {header}
        <Text variant="title">Termine na página que abrimos</Text>
        <Text color="textMuted">Quando conectar, esta tela avisa sozinha.</Text>
        <Steps
          items={[
            'Na página, gere o código do seu número.',
            'No WhatsApp, toque em Aparelhos conectados → Conectar um aparelho.',
            'Toque em Conectar com número de telefone e digite o código.',
          ]}
        />
        <Banner
          tone="info"
          message="Tem um computador? Entre no painel em boramarca.com.br e leia o QR code com o celular."
        />
      </Screen>
    );

  // intro
  return (
    <Screen
      scroll
      footer={
        <Button
          label="Conectar"
          size="lg"
          iconRight={ExternalLink}
          loading={busy}
          onPress={openPage}
          style={{ flex: 1 }}
        />
      }
    >
      {header}
      <Text variant="title">Conecte o WhatsApp que seus clientes já usam</Text>
      <Text color="textMuted">
        Vamos abrir uma página segura do Bora Marca, já com a sua conta. É rápido e você só faz uma
        vez.
      </Text>
      <Point icon={MessageCircle} text="O Bora Marca só responde quem te mandou mensagem." />
      <Point icon={ShieldCheck} text="Nunca mandamos mensagem em massa." />
      <Point icon={Pause} text="Você pode pausar a IA quando quiser." />
    </Screen>
  );
}

function Point({ icon: Icon, text }: { icon: LucideIcon; text: string }) {
  const t = useTheme();
  return (
    <Card variant="alt" style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
      <Icon color={t.colors.text} size={t.sizes.icon} />
      <Text weight="semibold" style={{ flex: 1 }}>
        {text}
      </Text>
    </Card>
  );
}

function Steps({ items }: { items: string[] }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.spacing.sm }}>
      {items.map((text, i) => (
        <View key={text} style={{ flexDirection: 'row', alignItems: 'center', gap: t.spacing.md }}>
          <View
            style={{
              width: t.sizes.avatarSm,
              height: t.sizes.avatarSm,
              borderRadius: t.radii.pill,
              backgroundColor: t.colors.surfaceAlt,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text weight="bold" color="primaryText">
              {i + 1}
            </Text>
          </View>
          <Text style={{ flex: 1 }}>{text}</Text>
        </View>
      ))}
    </View>
  );
}
