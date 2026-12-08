import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { rotuloDiaProgramado, type DiaProgramado } from '@/services/programacao-diaria';

type Props = {
  inicio: string;
  fim: string;
  dias: DiaProgramado[];
  abrirData: (campo: 'inicio' | 'fim') => void;
  alterarDia: (data: string, valores: Partial<DiaProgramado>) => void;
  copiarHorario: () => void;
  confirmarCopia: boolean;
};

export function CamposProgramacao({ inicio, fim, dias, abrirData, alterarDia, copiarHorario, confirmarCopia }: Props) {
  const [pedindoConfirmacao, setPedindoConfirmacao] = useState(false);
  return (
    <View style={styles.grupo}>
      <View style={styles.linha}>
        {(['inicio', 'fim'] as const).map((campo) => {
          const label = campo === 'inicio' ? 'Data de início' : 'Data de término';
          const data = campo === 'inicio' ? inicio : fim;
          return (
            <View key={campo} style={styles.campo}>
              <Text style={styles.rotulo}>{label}</Text>
              <Pressable accessibilityRole="button" accessibilityLabel={label}
                style={styles.entrada} onPress={() => abrirData(campo)}>
                <Text style={styles.texto}>{data.split('-').reverse().join('/')}</Text>
              </Pressable>
            </View>
          );
        })}
      </View>
      {dias.length > 1 && (
        <>
          <Text style={styles.rotulo}>{dias.length} dias de programação</Text>
          <Pressable accessibilityRole="button" onPress={() => {
            if (confirmarCopia) setPedindoConfirmacao(true);
            else copiarHorario();
          }}>
            <Text style={styles.link}>Aplicar horário do primeiro dia a todos</Text>
          </Pressable>
          {pedindoConfirmacao && (
            <View style={styles.grupo} accessibilityLiveRegion="polite">
              <Text style={styles.rotulo}>Substituir os horários personalizados dos demais dias?</Text>
              <View style={styles.linha}>
                <Pressable accessibilityRole="button" onPress={() => setPedindoConfirmacao(false)}>
                  <Text style={styles.link}>Cancelar cópia</Text>
                </Pressable>
                <Pressable accessibilityRole="button" onPress={() => { copiarHorario(); setPedindoConfirmacao(false); }}>
                  <Text style={styles.link}>Aplicar horários</Text>
                </Pressable>
              </View>
            </View>
          )}
        </>
      )}
      {dias.map((dia) => {
        const data = rotuloDiaProgramado(dia.data);
        return (
          <View key={dia.data} style={styles.grupo}>
            {dias.length > 1 && <Text style={styles.rotulo}>{data}</Text>}
            <View style={styles.linha}>
              {(['inicio', 'termino'] as const).map((campo) => {
                const rotulo = campo === 'inicio' ? 'Horário de início' : 'Horário de término';
                return (
                  <View key={campo} style={styles.campo}>
                    <Text style={styles.rotulo}>{rotulo}</Text>
                    <TextInput accessibilityLabel={dias.length > 1 ? rotulo + ', ' + data : rotulo}
                      style={[styles.entrada, styles.texto]} maxLength={5} value={dia[campo]}
                      onChangeText={hora => alterarDia(dia.data, { [campo]: hora })} />
                  </View>
                );
              })}
            </View>
            {(dia.termina_no_dia_seguinte || dia.termino <= dia.inicio) && (
              <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: dia.termina_no_dia_seguinte }}
                onPress={() => alterarDia(dia.data, { termina_no_dia_seguinte: !dia.termina_no_dia_seguinte })}>
                <Text style={styles.link}>{dia.termina_no_dia_seguinte ? '☑' : '☐'} Término no dia seguinte</Text>
              </Pressable>
            )}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grupo: { gap: 8, marginBottom: 8 },
  linha: { flexDirection: 'row', gap: 8 },
  campo: { flex: 1, minWidth: 0, gap: 4 },
  rotulo: { color: '#405451', fontSize: 12, fontWeight: '600' },
  entrada: { minHeight: 40, justifyContent: 'center', borderWidth: 1, borderColor: '#D1DBD6',
    backgroundColor: '#F8FAF8', borderRadius: 8, paddingHorizontal: 10 },
  texto: { color: '#2A4B4C', fontSize: 14 },
  link: { color: '#2A4B4C', fontWeight: '600', paddingVertical: 6 },
});
