import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { rotuloDiaProgramado, type DiaProgramado } from '@/services/programacao-diaria';

const marcadores = [['NORMAL', 'Normal', '#287A42'], ['REVISAR', 'Revisar', '#955800'], ['CONFLITO', 'Conflito', '#AC3037']] as const;
type Marcador = typeof marcadores[number][0];
type Evento = {
  titulo: string; congregacao: string; data_inicio: string; data_fim: string;
  marcador: Marcador; programacao?: DiaProgramado[] | null; horario?: string; duracao_minutos?: number;
};
export type ConflitoProgramacao = Evento & {
  id: number; origem: 'rascunho' | 'evento';
  periodos: { inicio: number; termino: number; duracao_minutos: number }[];
};

const hora = (instante: number) => new Date(instante * 60_000).toISOString().slice(11, 16);
const data = (valor: string) => valor.split('-').reverse().join('/');

function Cartao({ evento, titulo, sobreposicoes, selecionar }: {
  evento: Evento; titulo: string; sobreposicoes: ConflitoProgramacao['periodos']; selecionar: (marcador: Marcador) => void;
}) {
  const [expandido, setExpandido] = useState(false);
  const diasConflitantes = evento.programacao?.filter(dia => {
    const inicio = Date.parse(dia.data + 'T' + dia.inicio + 'Z') / 60_000;
    const termino = Date.parse(dia.data + 'T' + dia.termino + 'Z') / 60_000 + (dia.termina_no_dia_seguinte ? 1440 : 0);
    return sobreposicoes.some(periodo => inicio < periodo.termino && termino > periodo.inicio);
  }) ?? [];
  return (
    <View style={styles.cartao}>
      <Text style={styles.legenda}>{titulo}</Text>
      <Text style={styles.titulo}>{evento.titulo}</Text>
      <Text>{evento.congregacao}</Text>
      <Text>{data(evento.data_inicio)} a {data(evento.data_fim)}</Text>
      {evento.programacao?.length ? (
        <>
          {(expandido ? evento.programacao : diasConflitantes).map(dia => (
            <Text key={dia.data}>{rotuloDiaProgramado(dia.data)} · {dia.inicio}–{dia.termino}{dia.termina_no_dia_seguinte ? ' (dia seguinte)' : ''}</Text>
          ))}
          {diasConflitantes.length !== evento.programacao.length && (
            <Pressable accessibilityRole="button" accessibilityState={{ expanded: expandido }}
              onPress={() => setExpandido(atual => !atual)}>
              <Text style={styles.link}>{expandido ? 'Mostrar só dias em conflito' : 'Ver programação completa'}</Text>
            </Pressable>
          )}
        </>
      ) : <Text>{evento.horario?.slice(0, 5)} · {evento.duracao_minutos ?? 60} min</Text>}
      <View style={styles.acoes}>
        {marcadores.map(([valor, rotulo, cor]) => (
          <Pressable key={valor} accessibilityRole="radio" accessibilityState={{ checked: evento.marcador === valor }}
            accessibilityLabel={evento.titulo + ', ' + rotulo} onPress={() => selecionar(valor)}
            style={[styles.opcao, evento.marcador === valor && { borderColor: cor, backgroundColor: '#E2EAE9' }]}>
            <Text style={{ color: cor }}>{rotulo}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

export function ConflitosProgramacao({ proposta, conflitos, editando, salvando, erro, cancelar, confirmar }:
  { proposta: Evento; conflitos: ConflitoProgramacao[]; editando: boolean; salvando: boolean; erro?: string;
    cancelar: () => void; confirmar: (marcador: Marcador, anteriores: Record<string, Marcador>) => void }) {
  const { width } = useWindowDimensions();
  const [marcador, setMarcador] = useState(proposta.marcador);
  const [anteriores, setAnteriores] = useState<Record<string, Marcador>>({});
  return (
      <View style={styles.fundo}>
        <View style={styles.dialogo} accessibilityViewIsModal>
          <Text accessibilityRole="header" style={styles.titulo}>Conflito de horários identificado</Text>
          <Text>Compare as atividades e escolha os marcadores antes de continuar.</Text>
          {erro && <Text accessibilityRole="alert" style={styles.erro}>{erro}</Text>}
          <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
            <View style={{ flexDirection: width >= 720 ? 'row' : 'column', gap: 12 }}>
              <View style={{ flex: 1, gap: 12 }}>
                {conflitos.map(evento => {
                  const chave = evento.origem + ':' + evento.id;
                  return (
                    <View key={chave} style={styles.cartao}>
                      <Cartao evento={{ ...evento, marcador: anteriores[chave] ?? evento.marcador }}
                        titulo={evento.origem === 'evento' ? 'Evento publicado' : 'Evento no planejamento'}
                        sobreposicoes={evento.periodos}
                        selecionar={valor => setAnteriores(atuais => ({ ...atuais, [chave]: valor }))} />
                      {evento.periodos.map((periodo, i) => {
                        const diaInicio = new Date(periodo.inicio * 60_000).toISOString().slice(0, 10);
                        const diaFim = new Date(periodo.termino * 60_000).toISOString().slice(0, 10);
                        return <Text key={i} style={styles.erro}>{data(diaInicio)} · {hora(periodo.inicio)}–{hora(periodo.termino)}{diaFim !== diaInicio ? ' (' + data(diaFim) + ')' : ''} · {periodo.duracao_minutos} min em comum</Text>;
                      })}
                    </View>
                  );
                })}
              </View>
              <View style={{ flex: 1 }}>
                <Cartao evento={{ ...proposta, marcador }} titulo={editando ? 'Atividade em edição' : 'Nova atividade'}
                  sobreposicoes={conflitos.flatMap(evento => evento.periodos)} selecionar={setMarcador} />
              </View>
            </View>
          </ScrollView>
          <View style={styles.acoes}>
            <Pressable accessibilityRole="button" disabled={salvando} style={styles.opcao} onPress={cancelar}>
              <Text style={styles.link}>Continuar editando</Text>
            </Pressable>
            <Pressable accessibilityRole="button" disabled={salvando} style={[styles.opcao, styles.primario]}
              onPress={() => confirmar(marcador, anteriores)}>
              <Text style={{ color: '#fff', fontWeight: '700' }}>{salvando ? 'Salvando…' : editando ? 'Salvar mesmo assim' : 'Criar mesmo assim'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
  );
}

const styles = StyleSheet.create({
  fundo: { ...StyleSheet.absoluteFill, zIndex: 2, backgroundColor: '#0007', justifyContent: 'center', alignItems: 'center', padding: 12 },
  dialogo: { width: '100%', maxWidth: 860, maxHeight: '90%', backgroundColor: '#F7F5EC', borderRadius: 16, padding: 16, gap: 12 },
  cartao: { gap: 6, padding: 10, backgroundColor: '#fff', borderRadius: 10 },
  titulo: { color: '#2A4B4C', fontSize: 17, fontWeight: '700' },
  legenda: { color: '#526767', fontSize: 12, fontWeight: '700' },
  link: { color: '#2A4B4C', fontWeight: '700' },
  acoes: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  opcao: { minHeight: 40, justifyContent: 'center', borderWidth: 1, borderColor: '#D1DBD6', borderRadius: 8, paddingHorizontal: 8 },
  primario: { backgroundColor: '#2A4B4C' },
  erro: { color: '#AC3037' },
});
