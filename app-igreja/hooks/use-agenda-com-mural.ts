import { Platform, useWindowDimensions } from 'react-native';
import { useHydrated } from './use-hydrated';

export function useAgendaComMural() {
  const { width } = useWindowDimensions();
  const hidratado = useHydrated();
  return hidratado && Platform.OS === 'web' && width >= 1100;
}
