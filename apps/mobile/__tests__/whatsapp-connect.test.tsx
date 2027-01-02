import { Linking } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { WhatsAppStatusResponse } from '@boramarca/shared';
import { data } from '@/data';
import { ConnectFlow } from '@/features/whatsapp/ConnectFlow';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);

const status = (s: Partial<WhatsAppStatusResponse>): WhatsAppStatusResponse => ({
  status: 'disconnected',
  phone: null,
  profileName: null,
  profilePictureUrl: null,
  errorMessage: null,
  updatedAt: '2027-01-01T10:00:00.000Z',
  ...s,
});

const url = 'https://boramarca.com.br/conectar#c=abc';
const tick = () => act(() => jest.advanceTimersByTimeAsync(2100));

beforeEach(() => jest.useFakeTimers());
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function open(first: WhatsAppStatusResponse) {
  const getStatus = jest.spyOn(data.whatsapp, 'getStatus').mockResolvedValue(first);
  jest.spyOn(data.whatsapp, 'createWebLink').mockResolvedValue({ url, expiresAt: '' });
  const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined as never);
  const onDone = jest.fn();
  await render(<ConnectFlow onDone={onDone} />);
  await fireEvent.press(screen.getByRole('button', { name: 'Conectar' }));
  await act(() => jest.advanceTimersByTimeAsync(0));
  expect(openURL).toHaveBeenCalledWith(url);
  expect(screen.getByText('Termine na página que abrimos')).toBeTruthy();
  return { getStatus, onDone };
}

it('opens the web page already logged in and follows until it connects', async () => {
  const { getStatus, onDone } = await open(status({}));
  getStatus.mockResolvedValue(status({ status: 'connecting' }));
  await tick();
  expect(screen.getByText('Conectando ao seu WhatsApp…')).toBeTruthy();
  getStatus.mockResolvedValue(status({ status: 'connected', phone: '+5511987654321' }));
  await tick();
  expect(screen.getByText('Pronto! Seu WhatsApp está conectado.')).toBeTruthy();
  await fireEvent.press(screen.getByRole('button', { name: 'Continuar' }));
  expect(onDone).toHaveBeenCalled();
});

it('ignores the error of an older attempt and shows the new one', async () => {
  const old = status({ status: 'error', errorMessage: 'Erro antigo' });
  const { getStatus } = await open(old);
  await tick();
  expect(screen.queryByText('Não deu para conectar')).toBeNull();
  getStatus.mockResolvedValue({
    ...old,
    errorMessage: 'O WhatsApp recusou.',
    updatedAt: '2027-01-01T10:05:00.000Z',
  });
  await tick();
  expect(screen.getByText('O WhatsApp recusou.')).toBeTruthy();
});

it('already connected when the screen opens: says so instead of starting over', async () => {
  jest
    .spyOn(data.whatsapp, 'getStatus')
    .mockResolvedValue(status({ status: 'connected', phone: '+5511987654321' }));
  await render(<ConnectFlow onDone={jest.fn()} />);
  await act(() => jest.advanceTimersByTimeAsync(0));
  expect(screen.getByText('Pronto! Seu WhatsApp está conectado.')).toBeTruthy();
});
