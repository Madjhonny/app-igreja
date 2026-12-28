import { webLayout } from '@/constants/web-layout';
import { useSessionUser } from '@/hooks/use-session-user';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, TextInput, View, TouchableOpacity, ScrollView } from 'react-native';
import { router, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { apiFetch, authenticatedFetch, clearSession, getSessionToken, refreshSession } from '@/services/session';

type Exclusao = { rascunhos: number; ultimo_master: boolean; responsaveis: { id: number; nome_exibicao: string }[] };

export default function TelaDadosSeguranca() {
  const [usuario, setUsuario] = useSessionUser();
  const [modal, setModal] = useState(false);
  const [dados, setDados] = useState<Exclusao | null>(null);
  const [senha, setSenha] = useState('');
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [destino, setDestino] = useState<number | null>(null);
  const [erro, setErro] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const enviando = useRef(false);

  const consultarExclusao = async () => {
    setDados(null);
    setErro('');
    try {
      const resposta = await authenticatedFetch('/conta/exclusao');
      const resultado = await resposta.json();
      if (resposta.ok) setDados(resultado);
      else setErro(resultado.erro || 'Não foi possível preparar a exclusão.');
    } catch {
      setErro('Não foi possível carregar os dados para exclusão.');
    }
  };

  const fecharExclusao = () => {
    if (enviando.current) return;
    setModal(false);
    setSenha('');
    setMostrarSenha(false);
    setDestino(null);
    setErro('');
  };

  const excluir = async () => {
    if (enviando.current || !usuario || !dados || dados.ultimo_master || !senha ||
        (dados.rascunhos > 0 && destino == null)) return;
    enviando.current = true;
    setOcupado(true);
    setErro('');
    try {
      const token = await getSessionToken();
      if (!token) {
        setErro('Sua sessão expirou. Entre novamente.');
        return;
      }
      const resposta = await apiFetch('/conta', {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ senha_atual: senha, master_destino_id: destino }),
      });
      if (!resposta.ok) {
        const resultado = await resposta.json().catch(() => ({}));
        setErro(resultado.erro || 'Não foi possível excluir a conta.');
        return;
      }
      setSenha('');
      await clearSession(token, 'Sua conta foi excluída permanentemente', usuario.id);
    } catch {
      setErro('Não foi possível concluir a operação. Confira sua conexão e tente novamente.');
    } finally {
      enviando.current = false;
      setOcupado(false);
    }
  };

  const carregarDados = useCallback(async () => {
    try {
      const user = await refreshSession();
      if (user) setUsuario(user);
    } catch {
      // O monitor global de sessão exibe a falha de conexão e oferece nova tentativa.
    }
  }, [setUsuario]);

  useEffect(() => {
    void Promise.resolve().then(carregarDados);
  }, [carregarDados]);

  return (
    <ScrollView style={styles.container}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={[styles.header, webLayout.header]}>
        <TouchableOpacity onPress={() => router.back()} style={styles.backButton}>
          <Ionicons name="arrow-back" size={24} color="#F7F5EC" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Dados e Segurança</Text>
        <View style={{ width: 24 }} />
      </View>

      <View style={[styles.content, webLayout.profile]}>
        <Text style={styles.sectionDescription}>
          Estes são os dados cadastrais informados na criação da sua conta e as configurações de segurança. Eles não aparecem publicamente no aplicativo.
        </Text>

        <View style={styles.card}>
          <View style={styles.infoGroup}>
            <Text style={styles.label}>Nome Completo Cadastral</Text>
            <Text style={styles.value}>{usuario?.nome_completo || 'Não informado'}</Text>
          </View>

          <View style={styles.infoGroup}>
            <Text style={styles.label}>E-mail</Text>
            <Text style={styles.value}>{usuario?.email || 'Não informado'}</Text>
          </View>

          <View style={styles.infoGroup}>
            <Text style={styles.label}>Telefone / WhatsApp</Text>
            <Text style={styles.value}>{usuario?.telefone || 'Não informado'}</Text>
          </View>

          <View style={styles.infoGroup}>
            <Text style={styles.label}>CPF</Text>
            <Text style={styles.value}>{usuario?.cpf || 'Não informado'}</Text>
          </View>

          <View style={styles.infoGroup}>
            <Text style={styles.label}>Nível de Acesso (Interno)</Text>
            <Text style={styles.value}>{usuario?.nivel_acesso || 'Membro'}</Text>
          </View>
        </View>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Alterar senha"
          style={styles.securityButton}
          onPress={() => router.push('/alterar-senha')}
        >
          <Ionicons name="lock-closed-outline" size={21} color="#2A4B4C" />
          <View style={{ flex: 1 }}>
            <Text style={styles.securityTitle}>Alterar senha</Text>
            <Text style={styles.securityDescription}>Atualize sua senha com segurança.</Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#2A4B4C" />
        </TouchableOpacity>
        {!!usuario && (
          <View style={styles.zona}>
            <Text accessibilityRole="header" style={styles.perigo}>Zona de perigo</Text>
            <TouchableOpacity accessibilityRole="button" style={styles.acao}
              onPress={() => { setModal(true); void consultarExclusao(); }}>
              <Text style={styles.perigo}>Excluir minha conta</Text>
            </TouchableOpacity>
          </View>
        )}
      </View>
      <Modal visible={modal} transparent animationType="fade" onRequestClose={fecharExclusao}>
        <View style={styles.fundoModal}>
          <View style={styles.modal} accessibilityViewIsModal>
            <Text accessibilityRole="header" style={styles.perigo}>Excluir conta permanentemente</Text>
            <ScrollView style={{ flexShrink: 1 }} keyboardShouldPersistTaps="handled">
              <Text style={styles.sectionDescription}>
                A exclusão da sua conta é permanente e não poderá ser desfeita. Seus dados pessoais, comentários, curtidas e demais informações pessoais vinculadas à sua conta serão removidos. Para confirmar esta operação, informe sua senha atual.
              </Text>
              {dados?.ultimo_master && <Text style={styles.perigo}>Transfira a administração para outro MASTER aprovado antes de excluir a conta.</Text>}
              {!!dados?.rascunhos && !dados.ultimo_master && (
                <View style={styles.grupoModal}>
                  <Text>Selecione quem receberá os {dados.rascunhos} rascunhos institucionais.</Text>
                  {dados.responsaveis.map(item => (
                    <TouchableOpacity key={item.id} style={styles.acao} accessibilityRole="radio"
                      accessibilityState={{ checked: destino === item.id }} disabled={ocupado} onPress={() => setDestino(item.id)}>
                      <Text>{destino === item.id ? '◉ ' : '○ '}{item.nome_exibicao}</Text>
                    </TouchableOpacity>
                  ))}
                  {!dados.responsaveis.length && <Text style={styles.perigo}>Nenhum MASTER aprovado está disponível para receber os rascunhos.</Text>}
                </View>
              )}
              {!!dados && !dados.ultimo_master && (
                <View style={styles.grupoModal}>
                  <Text style={styles.label}>Senha atual</Text>
                  <TextInput accessibilityLabel="Senha atual" autoComplete="current-password" secureTextEntry={!mostrarSenha}
                    maxLength={128} editable={!ocupado} style={styles.entrada} value={senha} onChangeText={setSenha} />
                  <TouchableOpacity accessibilityRole="button" style={styles.acao} onPress={() => setMostrarSenha(atual => !atual)}>
                    <Text style={styles.securityTitle}>{mostrarSenha ? 'Ocultar senha' : 'Mostrar senha'}</Text>
                  </TouchableOpacity>
                </View>
              )}
              {!dados && !erro && <Text>Carregando…</Text>}
              {!!erro && <Text accessibilityRole="alert" style={styles.perigo}>{erro}</Text>}
              {!dados && !!erro && (
                <TouchableOpacity accessibilityRole="button" style={styles.acao} onPress={() => void consultarExclusao()}>
                  <Text style={styles.securityTitle}>Tentar novamente</Text>
                </TouchableOpacity>
              )}
            </ScrollView>
            <TouchableOpacity accessibilityRole="button" style={styles.acao} disabled={ocupado} onPress={fecharExclusao}>
              <Text style={styles.securityTitle}>Cancelar</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" style={[styles.acao, styles.excluir,
              (!senha || ocupado || !dados || dados.ultimo_master || (!!dados.rascunhos && destino == null)) && styles.desabilitado]}
              disabled={!senha || ocupado || !dados || dados.ultimo_master || (!!dados.rascunhos && destino == null)}
              onPress={() => void excluir()}>
              <Text style={styles.excluirTexto}>{ocupado ? 'Excluindo…' : 'Excluir minha conta permanentemente'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  zona: { marginTop: 24, borderTopWidth: 1, borderColor: '#DEC2BE', paddingTop: 14 },
  perigo: { color: '#9D2D35', fontWeight: '700', fontSize: 15 },
  fundoModal: { flex: 1, backgroundColor: '#0008', alignItems: 'center', justifyContent: 'center', padding: 14 },
  modal: { backgroundColor: '#F7F5EC', width: '100%', maxWidth: 480, maxHeight: '90%', borderRadius: 16, padding: 16, gap: 10 },
  grupoModal: { gap: 6, marginBottom: 8 },
  entrada: { minHeight: 44, borderRadius: 8, borderWidth: 1, borderColor: '#A7AEAA', paddingHorizontal: 10, color: '#2A4B4C' },
  acao: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  excluir: { backgroundColor: '#9D2D35', borderRadius: 8 },
  excluirTexto: { color: '#fff', fontWeight: '700', textAlign: 'center' },
  desabilitado: { opacity: 0.5 },
  securityButton: { marginTop: 20, backgroundColor: '#E2EAE9', padding: 17, borderRadius: 12,
    flexDirection: 'row', alignItems: 'center', gap: 14 },
  securityTitle: { fontSize: 15, fontWeight: '700', color: '#2A4B4C' },
  securityDescription: { fontSize: 12, color: '#526767', marginTop: 3 },

  container: { flex: 1, backgroundColor: '#F7F5EC' },
  header: { backgroundColor: '#2A4B4C', paddingTop: 50, paddingBottom: 20, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20 },
  backButton: { padding: 5 },
  headerTitle: { color: '#F7F5EC', fontSize: 20, fontWeight: 'bold' },
  content: { padding: 20 },
  sectionDescription: { fontSize: 13, color: '#666', marginBottom: 20, lineHeight: 18 },
  card: { backgroundColor: '#fff', padding: 20, borderRadius: 12, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 5, elevation: 2 },
  infoGroup: { marginBottom: 18, borderBottomWidth: 1, borderBottomColor: '#F0F0F0', paddingBottom: 12 },
  label: { fontSize: 12, fontWeight: 'bold', color: '#888', textTransform: 'uppercase', marginBottom: 4 },
  value: { fontSize: 16, color: '#333', fontWeight: '500' }
});
