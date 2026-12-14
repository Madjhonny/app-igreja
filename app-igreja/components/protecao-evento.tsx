import { StyleSheet, Switch, Text, View } from 'react-native';

export function ProtecaoEvento({ value, onChange }: {
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.copy}>
        <Text style={styles.label}>Proteger evento</Text>
        <Text style={styles.hint}>Somente o MASTER poderá editar ou excluir este evento.</Text>
      </View>
      <Switch accessibilityLabel="Proteger evento" value={value} onValueChange={onChange} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 16 },
  copy: { flex: 1 },
  label: { color: '#2A4B4C', fontWeight: '700' },
  hint: { color: '#475957', marginTop: 4 },
});
