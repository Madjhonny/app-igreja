import { useAppDialog } from '@/components/app-dialog';
import { useHydrated } from '@/hooks/use-hydrated';
import { useSessionUser } from '@/hooks/use-session-user';
import { apiFetch, authenticatedFetch, canManage, getSessionToken, getStoredUser } from '@/services/session';
import React, { useState, useCallback } from 'react';
import { StyleSheet, Text, TextInput, View, FlatList, TouchableOpacity, ActivityIndicator, Modal, Image, ScrollView, Platform } from 'react-native';
import { router, useLocalSearchParams, useFocusEffect, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';

// No acesso direto ou após atualizar o navegador, usa Gestão de Contas como destino seguro.
const voltarParaGestaoDeContas = () => {
  if (router.canGoBack()) router.back();
  else router.replace('/gestao-usuarios');
};

export default function TelaUsuariosCongregacao() {
  const { alert: mostrarDialogo } = useAppDialog();
  const { congregacaoNome } = useLocalSearchParams();
  const hidratado = useHydrated();
  const nomeCongregacao = hidratado && typeof congregacaoNome === 'string' ? congregacaoNome : undefined;
  const [usuarios, setUsuarios] = useState<any[]>([]);
  const [carregando, setCarregando] = useState(false);
  const [usuarioLogado, setUsuarioLogado] = useSessionUser();
  const [listaCongregacoes, setListaCongregacoes] = useState<any[]>([]);

  const [usuarioSelecionado, setUsuarioSelecionado] = useState<any>(null);
  const [modalDetalhesVisivel, setModalDetalhesVisivel] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [senha, setSenha] = useState('');
  const [excluindo, setExcluindo] = useState(false);
  const [erroExclusao, setErroExclusao] = useState('');
  const [modalStatusVisivel, setModalStatusVisivel] = useState(false);
  const [modalNivelVisivel, setModalNivelVisivel] = useState(false);
  const [modalTrocarCongregacaoVisivel, setModalTrocarCongregacaoVisivel] = useState(false);

  const carregarDadosIniciais = useCallback(async () => {
    if (!nomeCongregacao) return;
    setCarregando(true);
    try {
      const [token, user] = await Promise.all([getSessionToken(), getStoredUser()]);
      if (!token || !user) return router.replace('/login');
      setUsuarioLogado(user);

      // Busca congregações cadastradas
      const respCong = await apiFetch('/congregacoes');
      if (respCong.ok) {
        setListaCongregacoes(await respCong.json());
      }

      // Busca usuários
      const resposta = await authenticatedFetch('/usuarios');

      if (resposta.ok) {
        const todosUsuarios = await resposta.json();
        const filtrados = todosUsuarios.filter((u: any) => u.congregacao === nomeCongregacao);
        setUsuarios(filtrados);
      } else {
        voltarParaGestaoDeContas();
      }
    } catch {
      mostrarDialogo('Erro', 'Falha na conexão com o servidor.');
    } finally {
      setCarregando(false);
    }
  }, [nomeCongregacao, setUsuarioLogado, mostrarDialogo]);

  useFocusEffect(useCallback(() => {
    void carregarDadosIniciais();
  }, [carregarDadosIniciais]));

  const alterarStatus = async (novoStatus: string) => {
    setModalStatusVisivel(false);
    if (!podeAlterarStatus) return;
    try {
      const resposta = await authenticatedFetch(`/usuarios/${usuarioSelecionado.id}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status_conta: novoStatus })
      });
      if (resposta.ok) {
        setUsuarioSelecionado({ ...usuarioSelecionado, status_conta: novoStatus });
        void carregarDadosIniciais();
      } else {
        const dados = await resposta.json();
        mostrarDialogo('Erro', dados.erro || 'Não foi possível alterar o status.');
      }
    } catch { mostrarDialogo('Erro', 'Falha na conexão.'); }
  };

  const alterarNivel = async (novoNivel: string) => {
    setModalNivelVisivel(false);
    if (!podeAlterarNivel || !niveisDisponiveis.includes(novoNivel)) return;
    try {
      const resposta = await authenticatedFetch(`/usuarios/${usuarioSelecionado.id}/nivel`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nivel_acesso: novoNivel })
      });
      if (resposta.ok) {
        setUsuarioSelecionado({ ...usuarioSelecionado, nivel_acesso: novoNivel });
        void carregarDadosIniciais();
      } else {
        const dados = await resposta.json();
        mostrarDialogo('Erro', dados.erro || 'Não foi possível alterar o nível de acesso.');
      }
    } catch { mostrarDialogo('Erro', 'Falha na conexão.'); }
  };

  const alterarCongregacao = async (novaCongregacaoId: number, nomeNovaCongregacao: string) => {
    setModalTrocarCongregacaoVisivel(false);
    try {
      const resposta = await authenticatedFetch(`/usuarios/${usuarioSelecionado.id}/congregacao`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ congregacao_id: novaCongregacaoId })
      });
      if (resposta.ok) {
        const dados = await resposta.json();
        setUsuarioSelecionado(dados.usuario);
        void carregarDadosIniciais();
        mostrarDialogo("Sucesso", `Congregação alterada para ${nomeNovaCongregacao} com sucesso!`);
      } else {
        const err = await resposta.json();
        mostrarDialogo("Erro", err.erro || "Não foi possível alterar a congregação.");
      }
    } catch { mostrarDialogo('Erro', 'Falha na conexão.'); }
  };

  const abrirDetalhes = (usuario: any) => {
    setUsuarioSelecionado(usuario);
    setModalDetalhesVisivel(true);
  };

  const renderUsuario = ({ item }: { item: any }) => (
    <TouchableOpacity style={styles.card} onPress={() => abrirDetalhes(item)}>
      <View style={styles.cardRow}>
        {item.foto_perfil ? (
          <Image source={{ uri: item.foto_perfil }} style={styles.avatarPequeno} />
        ) : (
          <View style={styles.avatarPlaceholderPequeno}>
            <Ionicons name="person" size={24} color="#999" />
          </View>
        )}
        <View style={styles.cardContent}>
          <Text style={styles.nome} numberOfLines={1}>{item.nome_completo}</Text>
          <Text style={styles.infoText}>⭐ {item.nivel_acesso}</Text>
        </View>
        <View style={[styles.badge, item.status_conta === 'APROVADO' ? styles.badgeAprovado : styles.badgePendente]}>
          <Text style={styles.badgeText}>{item.status_conta}</Text>
        </View>
      </View>
    </TouchableOpacity>
  );

  const podeGerenciar = canManage(usuarioLogado);
  const ehMaster = podeGerenciar && usuarioLogado?.nivel_acesso === 'MASTER';
  const outraConta = !!usuarioSelecionado && usuarioSelecionado.id !== usuarioLogado?.id;
  const podeAlterarStatus = podeGerenciar && outraConta && (ehMaster || (
    usuarioSelecionado.nivel_acesso === 'MEMBRO' && usuarioSelecionado.congregacao_id === usuarioLogado?.congregacao_id
  ));
  const podeAlterarNivel = ehMaster && outraConta;
  const podeExcluir = podeAlterarNivel && usuarioSelecionado.nivel_acesso !== 'MASTER';
  const cancelarExclusao = () => {
    if (excluindo) return;
    setSenha('');
    setErroExclusao('');
    setConfirmando(false);
  };
  const excluir = async () => {
    if (!podeExcluir || !senha || excluindo) return;
    setExcluindo(true);
    setErroExclusao('');
    try {
      const resposta = await authenticatedFetch(`/usuarios/${usuarioSelecionado.id}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ senha_atual: senha }),
      });
      if (!resposta.ok) {
        const dados = await resposta.json().catch(() => ({}));
        setErroExclusao(dados.erro || 'Não foi possível excluir a conta.');
        return;
      }
      setUsuarios(lista => lista.filter(item => item.id !== usuarioSelecionado.id));
      setModalDetalhesVisivel(false);
      setConfirmando(false);
      setUsuarioSelecionado(null);
      mostrarDialogo('Conta excluída', 'O e-mail já pode ser usado em um novo cadastro.');
    } catch {
      setErroExclusao('Falha na conexão. Atualize a lista antes de tentar novamente.');
    } finally {
      setSenha('');
      setExcluindo(false);
    }
  };
  const niveisDisponiveis = usuarioSelecionado?.status_conta === 'APROVADO' ? ['MEMBRO', 'ADMIN', 'MASTER'] : ['MEMBRO'];

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={styles.header}>
        <TouchableOpacity onPress={voltarParaGestaoDeContas} style={styles.backButton}>
          <Ionicons name="arrow-back" size={24} color="#F7F5EC" />
        </TouchableOpacity>
        <Text style={styles.headerTitle} numberOfLines={1}>
          {nomeCongregacao ?? 'Usuários da congregação'}
        </Text>
      </View>

      {carregando ? (
        <ActivityIndicator size="large" color="#2A4B4C" style={{ marginTop: 50 }} />
      ) : (
        <FlatList 
          data={usuarios} 
          keyExtractor={(item) => item.id.toString()} 
          renderItem={renderUsuario} 
          contentContainerStyle={styles.listContainer}
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <Ionicons name="people-outline" size={50} color="#C4C2B7" />
              <Text style={styles.emptyText}>Nenhum usuário nesta congregação.</Text>
            </View>
          }
        />
      )}

      {/* Modal de Detalhes do Usuário */}
      <Modal transparent visible={modalDetalhesVisivel} animationType="slide"
        onRequestClose={() => confirmando ? cancelarExclusao() : setModalDetalhesVisivel(false)}>
        <View style={styles.modalFullOverlay}>
          <ScrollView style={{ flexGrow: 0, maxHeight: '94%', width: '100%' }}
            contentContainerStyle={{ alignItems: 'center' }} keyboardShouldPersistTaps="handled">
          <View style={styles.modalDetalhesContent}>
          {confirmando ? (
            <>
              <Text style={styles.modalTitle}>Excluir a conta de {usuarioSelecionado?.nome_completo}?</Text>
              <Text style={styles.detalhesInfo}>{usuarioSelecionado?.email}</Text>
              <Text style={styles.detalhesInfo}>A exclusão é permanente e libera o e-mail para um novo cadastro. Os eventos da igreja permanecem. Você receberá eventuais rascunhos.</Text>
              <TextInput accessibilityLabel="Sua senha de MASTER" placeholder="Sua senha de MASTER"
                secureTextEntry autoCapitalize="none" autoComplete="current-password" editable={!excluindo}
                style={styles.senha} value={senha} onChangeText={setSenha} />
              {!!erroExclusao && <Text accessibilityRole="alert" style={styles.perigo}>{erroExclusao}</Text>}
              <TouchableOpacity accessibilityRole="button" disabled={!senha || excluindo || !podeExcluir}
                style={[styles.excluir, (!senha || excluindo) && { opacity: 0.5 }]} onPress={excluir}>
                <Text style={styles.perigo}>{excluindo ? 'Excluindo…' : 'Excluir definitivamente'}</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" disabled={excluindo} style={styles.modalOption} onPress={cancelarExclusao}>
                <Text style={styles.modalOptionText}>Cancelar</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
            <TouchableOpacity style={styles.closeModalButton} onPress={() => setModalDetalhesVisivel(false)}>
              <Ionicons name="close" size={28} color="#333" />
            </TouchableOpacity>

            <View style={styles.detalhesHeader}>
              {usuarioSelecionado?.foto_perfil ? (
                <Image source={{ uri: usuarioSelecionado.foto_perfil }} style={styles.avatarGrande} />
              ) : (
                <View style={styles.avatarPlaceholderGrande}>
                  <Ionicons name="person" size={50} color="#999" />
                </View>
              )}
              <Text style={styles.detalhesNome}>{usuarioSelecionado?.nome_completo}</Text>

              {/* Se for Master, o nome da congregação abaixo do nome vira um botão interativo para troca */}
              {ehMaster ? (
                <TouchableOpacity style={styles.trocarCongregacaoTag} onPress={() => setModalTrocarCongregacaoVisivel(true)}>
                  <Ionicons name="business" size={14} color="#2A4B4C" style={{ marginRight: 5 }} />
                  <Text style={styles.detalhesCongregacaoLink}>📍 {usuarioSelecionado?.congregacao} (Toque para alterar)</Text>
                  <Ionicons name="create-outline" size={14} color="#2A4B4C" style={{ marginLeft: 5 }} />
                </TouchableOpacity>
              ) : (
                <Text style={styles.detalhesCongregacao}>📍 {usuarioSelecionado?.congregacao}</Text>
              )}
            </View>

            <View style={styles.detalhesBox}>
              <Text style={styles.detalhesInfo}>📧 {usuarioSelecionado?.email}</Text>
              <Text style={styles.detalhesInfo}>📞 {usuarioSelecionado?.telefone || 'Não informado'}</Text>
              <Text style={styles.detalhesInfo}>🪪 CPF: {usuarioSelecionado?.cpf || 'Não informado'}</Text>
              <Text style={styles.detalhesInfo}>⭐ Nível: {usuarioSelecionado?.nivel_acesso}</Text>
              <Text style={styles.detalhesInfo}>🛡️ Status: {usuarioSelecionado?.status_conta}</Text>
            </View>

            {(podeAlterarStatus || podeAlterarNivel) && <View style={styles.actionsRow}>
              {podeAlterarStatus && <TouchableOpacity
                style={[styles.actionButton, !ehMaster && { width: '100%', flex: undefined }]} 
                onPress={() => setModalStatusVisivel(true)}
              >
                <Ionicons name="shield-checkmark" size={16} color="#2A4B4C" />
                <Text style={styles.actionText}>Aprovar/Status</Text>
              </TouchableOpacity>}

              {podeAlterarNivel && (
                <TouchableOpacity style={styles.actionButton} onPress={() => setModalNivelVisivel(true)}>
                  <Ionicons name="star" size={16} color="#2A4B4C" />
                  <Text style={styles.actionText}>Mudar Nível</Text>
                </TouchableOpacity>
              )}
            </View>}
            {podeExcluir && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Excluir conta" style={styles.excluir} onPress={() => setConfirmando(true)}>
                <Ionicons name="trash-outline" size={18} color="#a32026" />
                <Text style={styles.perigo}>Excluir conta</Text>
              </TouchableOpacity>
            )}
            </>
          )}
          </View>
          </ScrollView>
        </View>
      </Modal>

      {/* Modal de Status */}
      <Modal transparent={true} visible={modalStatusVisivel && podeAlterarStatus} animationType="fade">
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setModalStatusVisivel(false)}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Alterar Status</Text>
            {['APROVADO', 'PENDENTE', 'RECUSADO', 'BLOQUEADO'].map((status) => (
              <TouchableOpacity key={status} style={styles.modalOption} onPress={() => alterarStatus(status)}>
                <Text style={styles.modalOptionText}>{status}</Text>
                {status === 'RECUSADO' && <Text style={styles.explicacao}>Nega o cadastro e mantém o e-mail reservado.</Text>}
                {status === 'BLOQUEADO' && <Text style={styles.explicacao}>Suspende o acesso e mantém o cadastro.</Text>}
              </TouchableOpacity>
            ))}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Modal de Nível (Apenas Master) */}
      {podeAlterarNivel && (
        <Modal transparent={true} visible={modalNivelVisivel} animationType="fade">
          <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setModalNivelVisivel(false)}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Promover/Rebaixar</Text>
            {niveisDisponiveis.map((nivel) => (
                <TouchableOpacity key={nivel} style={styles.modalOption} onPress={() => alterarNivel(nivel)}>
                  <Text style={styles.modalOptionText}>{nivel}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </TouchableOpacity>
        </Modal>
      )}

      {/* Modal de Alteração de Congregação (Exclusivo Master) */}
      {ehMaster && (
        <Modal transparent={true} visible={modalTrocarCongregacaoVisivel} animationType="fade">
          <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setModalTrocarCongregacaoVisivel(false)}>
            <View style={styles.modalContent}>
              <Text style={styles.modalTitle}>Alterar Congregação</Text>
              <Text style={{fontSize: 12, color: '#666', textAlign: 'center', marginBottom: 15}}>Selecione a nova congregação para este membro:</Text>
              <ScrollView style={{ maxHeight: 250 }}>
                {listaCongregacoes.map((c) => (
                  <TouchableOpacity 
                    key={c.id} 
                    style={[styles.modalOption, usuarioSelecionado?.congregacao_id === c.id && { backgroundColor: '#E2EAE9' }]} 
                    onPress={() => alterarCongregacao(c.id, c.nome)}
                  >
                    <Text style={[styles.modalOptionText, usuarioSelecionado?.congregacao_id === c.id && { fontWeight: 'bold', color: '#2A4B4C' }]}>
                      {c.nome} {usuarioSelecionado?.congregacao_id === c.id ? '(Atual)' : ''}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>
          </TouchableOpacity>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  senha: { backgroundColor: '#fff', padding: 14, borderRadius: 10, borderWidth: 1, borderColor: '#829594', marginVertical: 12 },
  excluir: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, padding: 14, marginTop: 12, borderRadius: 10, backgroundColor: '#fce7e6' },
  perigo: { color: '#a32026', fontWeight: '700', textAlign: 'center' },
  explicacao: { color: '#526565', textAlign: 'center', marginTop: 4, fontSize: 13 },
  container: { flex: 1, backgroundColor: '#F7F5EC' },
  header: { backgroundColor: '#2A4B4C', paddingTop: 50, paddingBottom: 20, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20 },
  backButton: { marginRight: 15 },
  headerTitle: { color: '#F7F5EC', fontSize: 20, fontWeight: 'bold', flex: 1 },
  listContainer: { padding: 16, width: '100%', maxWidth: 760, alignSelf: 'center' },
  emptyContainer: { alignItems: 'center', marginTop: 50 },
  emptyText: { color: '#666', fontSize: 15, marginTop: 10 },
  card: { backgroundColor: '#fff', padding: 15, borderRadius: 10, marginBottom: 15, shadowColor: '#000', shadowOpacity: 0.1, shadowRadius: 5, elevation: 3 },
  cardRow: { flexDirection: 'row', alignItems: 'center' },
  avatarPequeno: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#eee', marginRight: 15 },
  avatarPlaceholderPequeno: { width: 50, height: 50, borderRadius: 25, backgroundColor: '#E2EAE9', justifyContent: 'center', alignItems: 'center', marginRight: 15 },
  cardContent: { flex: 1 },
  nome: { fontSize: 16, fontWeight: 'bold', color: '#2A4B4C' },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 12 },
  badgePendente: { backgroundColor: '#E63946' },
  badgeAprovado: { backgroundColor: '#4CAF50' },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: 'bold' },
  infoText: { fontSize: 12, color: '#666', marginTop: 3 },
  modalFullOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: Platform.OS === 'web' ? 'center' : 'flex-end', alignItems: Platform.OS === 'web' ? 'center' : 'stretch' },
  modalDetalhesContent: { backgroundColor: '#F7F5EC', borderTopLeftRadius: 25, borderTopRightRadius: 25, borderBottomLeftRadius: Platform.OS === 'web' ? 25 : 0, borderBottomRightRadius: Platform.OS === 'web' ? 25 : 0, padding: 20, minHeight: Platform.OS === 'web' ? undefined : '60%', width: Platform.OS === 'web' ? '92%' : '100%', maxWidth: Platform.OS === 'web' ? 720 : undefined },
  closeModalButton: { alignSelf: 'flex-end', padding: 5 },
  detalhesHeader: { alignItems: 'center', marginBottom: 20 },
  avatarGrande: { width: 100, height: 100, borderRadius: 50, borderWidth: 3, borderColor: '#2A4B4C' },
  avatarPlaceholderGrande: { width: 100, height: 100, borderRadius: 50, backgroundColor: '#E2EAE9', justifyContent: 'center', alignItems: 'center', borderWidth: 3, borderColor: '#2A4B4C' },
  detalhesNome: { fontSize: 22, fontWeight: 'bold', color: '#2A4B4C', marginTop: 10 },
  detalhesCongregacao: { fontSize: 16, color: '#666', marginTop: 4 },
  trocarCongregacaoTag: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#E2EAE9', paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, marginTop: 6, borderWidth: 1, borderColor: '#2A4B4C' },
  detalhesCongregacaoLink: { fontSize: 14, color: '#2A4B4C', fontWeight: 'bold' },
  detalhesBox: { backgroundColor: '#fff', padding: 15, borderRadius: 15, marginBottom: 20, elevation: 2 },
  detalhesInfo: { fontSize: 15, color: '#444', marginBottom: 10, fontWeight: '500' },
  actionsRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 10, width: '100%', gap: 12 },
  actionButton: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#E2EAE9', paddingHorizontal: 15, paddingVertical: 12, minHeight: 46, borderRadius: 8, flex: 1, maxWidth: Platform.OS === 'web' ? 240 : undefined, justifyContent: 'center', borderWidth: 1, borderColor: '#2A4B4C' },
  actionText: { color: '#2A4B4C', fontWeight: 'bold', marginLeft: 5, fontSize: 14 },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' },
  modalContent: { backgroundColor: '#fff', width: '80%', maxWidth: Platform.OS === 'web' ? 440 : undefined, borderRadius: 15, padding: 20 },
  modalTitle: { fontSize: 18, fontWeight: 'bold', color: '#2A4B4C', marginBottom: 15, textAlign: 'center' },
  modalOption: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#EEE', paddingHorizontal: 10, borderRadius: 6 },
  modalOptionText: { fontSize: 15, color: '#333', textAlign: 'center' }
});
