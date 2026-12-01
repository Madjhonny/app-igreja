import { Platform, StyleSheet, useWindowDimensions } from 'react-native';
import { useHydrated } from './use-hydrated';

const styles = StyleSheet.create({
  coluna: { width: '100%', maxWidth: 680, alignSelf: 'center' },
  botao: {
    alignSelf: 'flex-end',
    minWidth: 176,
    minHeight: 44,
    paddingVertical: 10,
    paddingHorizontal: 20,
    justifyContent: 'center',
  },
});

export function useFormularioWeb() {
  const { width } = useWindowDimensions();
  const hidratado = useHydrated();
  const desktop = Platform.OS === 'web' && hidratado && width >= 768;

  return {
    colunaWeb: Platform.OS === 'web' ? styles.coluna : undefined,
    botaoDesktop: desktop ? styles.botao : undefined,
    desktop,
  };
}
