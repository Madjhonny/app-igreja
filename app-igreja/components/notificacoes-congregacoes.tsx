import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { authenticatedFetch } from '@/services/session';

type Congregacao = { id: number; nome: string; ativo: boolean };
type Props = {
  fechar: () => void;
  alterarNesteAparelho: () => void;
  status: 'active' | 'pending' | 'off';
  atualizandoAparelho: boolean;
};

const verde = '#2A4B4C';

export function NotificacoesCongregacoes({ fechar, alterarNesteAparelho, status, atualizandoAparelho }: Props) {
  const [congregacoes, setCongregacoes] = useState<Congregacao[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState<number | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const gravacao = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void authenticatedFetch('/notificacoes/congregacoes', { signal: controller.signal })
      .then(async resposta => {
        if (!resposta.ok) throw new Error('Falha ao carregar congregações.');
        const dados = await resposta.json();
        if (!Array.isArray(dados)) throw new Error('Lista inválida.');
        if (!controller.signal.aborted) setCongregacoes(dados);
      })
      .catch(() => {
        if (!controller.signal.aborted) setErro('Não foi possível carregar as congregações.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setCarregando(false);
      });
    return () => {
      controller.abort();
      gravacao.current?.abort();
    };
  }, [tentativa]);

  const recarregar = useCallback(() => {
    setErro('');
    setCarregando(true);
    setTentativa(atual => atual + 1);
  }, []);

  const alternar = async ({ id, ativo }: Congregacao) => {
    if (gravacao.current) return;
    const controller = new AbortController();
    gravacao.current = controller;
    setSalvando(id);
    setErro('');
    try {
      const resposta = await authenticatedFetch(`/notificacoes/congregacoes/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ativo: !ativo }),
        signal: controller.signal,
      });
      if (!resposta.ok) throw new Error('Falha ao salvar preferência.');
      if (!controller.signal.aborted) {
        setCongregacoes(atual => atual.map(item => item.id === id ? { ...item, ativo: !ativo } : item));
      }
    } catch {
      if (!controller.signal.aborted) setErro('Não foi possível confirmar a alteração. Atualize a lista e tente novamente.');
    } finally {
      gravacao.current = null;
      if (!controller.signal.aborted) setSalvando(null);
    }
  };

  const botaoAparelho = status === 'active'
    ? 'Desativar avisos neste aparelho'
    : status === 'pending' ? 'Concluir desativação' : 'Ativar avisos neste aparelho';

  return (
    <Modal visible transparent animationType="fade" onRequestClose={fechar}>
      <View style={styles.fundo}>
        <View accessibilityViewIsModal style={styles.painel}>
          <View style={styles.cabecalho}>
            <Text accessibilityRole="header" style={styles.titulo}>Notificações da agenda</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Fechar notificações" style={styles.fechar} onPress={fechar}>
              <Ionicons name="close" color={verde} size={24} />
            </Pressable>
          </View>
          <Text style={styles.texto}>Escolha de quais congregações quer receber avisos.</Text>
          <ScrollView style={styles.lista}>
            {carregando && <ActivityIndicator accessibilityLabel="Carregando congregações" color={verde} />}
            {!!erro && (
              <View>
                <Text accessibilityRole="alert" style={styles.texto}>{erro}</Text>
                <Pressable accessibilityRole="button" onPress={recarregar} style={styles.botao}>
                  <Text style={styles.rotulo}>Atualizar lista</Text>
                </Pressable>
              </View>
            )}
            {!carregando && !erro && congregacoes.length === 0 && <Text style={styles.texto}>Nenhuma congregação disponível.</Text>}
            {!carregando && congregacoes.map(congregacao => (
              <Pressable key={congregacao.id} accessibilityRole="switch" accessibilityLabel={congregacao.nome}
                accessibilityState={{ checked: congregacao.ativo, disabled: salvando !== null }}
                disabled={salvando !== null} onPress={() => void alternar(congregacao)} style={styles.linha}>
                <Text style={styles.nome}>{congregacao.nome}</Text>
                {salvando === congregacao.id ? <ActivityIndicator color={verde} /> : (
                  <Ionicons name={congregacao.ativo ? 'notifications' : 'notifications-off-outline'}
                    color={congregacao.ativo ? verde : '#666'} size={23} />
                )}
              </Pressable>
            ))}
          </ScrollView>
          <Pressable accessibilityRole="button" disabled={atualizandoAparelho} onPress={alterarNesteAparelho} style={styles.botao}>
            {atualizandoAparelho ? <ActivityIndicator color={verde} /> : <Text style={styles.rotulo}>{botaoAparelho}</Text>}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fundo: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: '#16292880' },
  painel: { width: '100%', maxWidth: 490, maxHeight: '86%', alignSelf: 'center', padding: 18, borderRadius: 18, backgroundColor: '#FFFFFF' },
  cabecalho: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  titulo: { flex: 1, fontSize: 20, color: verde, fontWeight: '700' },
  fechar: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  texto: { color: '#475957', marginBottom: 8, lineHeight: 21 },
  lista: { flexGrow: 0 },
  linha: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, paddingHorizontal: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#CBD8D6' },
  nome: { flex: 1, fontSize: 16, color: verde },
  botao: { minHeight: 44, justifyContent: 'center', alignItems: 'center', marginTop: 10, paddingHorizontal: 10, borderRadius: 10, backgroundColor: '#E2EAE9' },
  rotulo: { color: verde, fontWeight: '700', textAlign: 'center' },
});
