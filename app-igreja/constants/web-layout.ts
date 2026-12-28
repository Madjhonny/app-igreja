import { Platform, StyleSheet } from 'react-native';

const web = Platform.OS === 'web';
const column = (maxWidth: number) =>
  web ? { width: '100%', maxWidth, alignSelf: 'center' } as const : {};

export const webLayout = StyleSheet.create({
  header: web ? { paddingTop: 20 } : {},
  form: column(720),
  profile: column(640),
  picker: web ? { maxWidth: 440, maxHeight: '100%' } : {},
  calendar: web ? { maxWidth: 500, maxHeight: '100%', overflowY: 'auto' } as const : {},
});
