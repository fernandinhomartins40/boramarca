import { fireEvent, render, screen } from '@testing-library/react-native';
import { data } from '@/data';
import AssistantScreen from '../app/(tabs)/ajustes/assistente';

jest.mock(
  'react-native-safe-area-context',
  () => jest.requireActual('react-native-safe-area-context/jest/mock').default,
);
jest.mock('expo-router', () => ({ router: { back: jest.fn(), push: jest.fn() } }));

afterEach(() => jest.restoreAllMocks());

it('connects a device with the code it shows, then removes it', async () => {
  jest.spyOn(data.assistant, 'list').mockResolvedValue([]);
  const claim = jest.spyOn(data.assistant, 'claim');
  const remove = jest.spyOn(data.assistant, 'remove');
  await render(<AssistantScreen />);

  await fireEvent.changeText(await screen.findByLabelText('Código do aparelho'), '12 34 56');
  await fireEvent.changeText(screen.getByLabelText('Nome (opcional)'), 'Balcão');
  await fireEvent.press(screen.getByRole('button', { name: 'Conectar' }));
  expect(claim).toHaveBeenCalledWith({ code: '123456', name: 'Balcão' });

  await fireEvent.press(await screen.findByText('Balcão'));
  await fireEvent.press(screen.getByRole('button', { name: 'Desconectar' }));
  expect(remove).toHaveBeenCalledTimes(1);
});
