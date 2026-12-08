import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { rotuloDiaProgramado } from '@/services/programacao-diaria';

type Props = {
  data: string;
  minima?: string;
  titulo: string;
  fechar: () => void;
  selecionar: (data: string) => void;
  embutido?: boolean;
};

const formatarMes = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric' });

export function CalendarioProgramacao({ data, minima, titulo, fechar, selecionar, embutido = false }: Props) {
  const [mes, setMes] = useState(() => new Date(data + 'T12:00:00'));
  const ano = mes.getFullYear();
  const indice = mes.getMonth();
  const deslocamento = new Date(ano, indice, 1).getDay();
  const total = new Date(ano, indice + 1, 0).getDate();
  const prefixo = ano + '-' + String(indice + 1).padStart(2, '0') + '-';

  const calendario = (
      <View style={[styles.fundo, embutido && styles.sobreposto]}>
        <View style={styles.caixa} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={styles.titulo}>{titulo}</Text>
          <View style={styles.navegacao}>
            <Pressable accessibilityRole="button" accessibilityLabel="Mês anterior" style={styles.seta}
              onPress={() => setMes(new Date(ano, indice - 1, 1))}>
              <Ionicons name="chevron-back" size={22} color="#2A4B4C" />
            </Pressable>
            <Text style={styles.titulo}>{formatarMes.format(mes)}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Próximo mês" style={styles.seta}
              onPress={() => setMes(new Date(ano, indice + 1, 1))}>
              <Ionicons name="chevron-forward" size={22} color="#2A4B4C" />
            </Pressable>
          </View>
          <View style={styles.grade}>
            {['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'].map(dia => (
              <Text key={dia} style={[styles.celula, styles.semana]}>{dia}</Text>
            ))}
            {Array.from({ length: deslocamento }, (_, vazio) => <View key={vazio} style={styles.celula} />)}
            {Array.from({ length: total }, (_, i) => {
              const dia = i + 1;
              const valor = prefixo + String(dia).padStart(2, '0');
              const bloqueado = !!minima && valor < minima;
              return (
                <Pressable key={valor} style={[styles.celula, valor === data && styles.ativo]}
                  disabled={bloqueado} accessibilityRole="button" accessibilityLabel={rotuloDiaProgramado(valor)}
                  accessibilityState={{ selected: valor === data, disabled: bloqueado }}
                  onPress={() => selecionar(valor)}>
                  <Text style={[styles.dia, valor === data && styles.textoAtivo, bloqueado && styles.bloqueado]}>{dia}</Text>
                </Pressable>
              );
            })}
          </View>
          <Pressable accessibilityRole="button" onPress={fechar} style={styles.seta}>
            <Text style={styles.titulo}>Cancelar</Text>
          </Pressable>
        </View>
      </View>
  );
  if (embutido) return calendario;
  return <Modal visible transparent onRequestClose={fechar}>{calendario}</Modal>;
}

const styles = StyleSheet.create({
  fundo: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0007', padding: 12 },
  sobreposto: { ...StyleSheet.absoluteFill, zIndex: 2 },
  caixa: { width: '100%', maxWidth: 380, borderRadius: 16, backgroundColor: '#F7F5EC', padding: 12, gap: 8 },
  titulo: { color: '#2A4B4C', fontWeight: '700', textAlign: 'center' },
  navegacao: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  seta: { padding: 10, minHeight: 44, justifyContent: 'center' },
  grade: { flexDirection: 'row', flexWrap: 'wrap' },
  celula: { width: '14.285%', minHeight: 38, alignItems: 'center', justifyContent: 'center' },
  semana: { textAlign: 'center', color: '#405451' },
  dia: { color: '#2A4B4C' },
  ativo: { backgroundColor: '#2A4B4C', borderRadius: 8 },
  textoAtivo: { color: '#fff', fontWeight: '700' },
  bloqueado: { opacity: 0.4 },
});
