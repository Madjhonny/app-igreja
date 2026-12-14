import { ProtecaoEvento } from '@/components/protecao-evento';
import { useAppDialog } from '@/components/app-dialog';
import { CamposProgramacao } from '@/components/campos-programacao';
import { CalendarioProgramacao } from '@/components/calendario-programacao';
import { ajustarProgramacao, diasSemProgramacao, duracaoProgramada, type DiaProgramado } from '@/services/programacao-diaria';
import { useHydrated } from '@/hooks/use-hydrated';
import { apiFetch, authenticatedFetch } from '@/services/session';
import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, View, TextInput, TouchableOpacity, ScrollView, ActivityIndicator, Modal, FlatList, Platform } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import DateTimePicker from '@react-native-community/datetimepicker';

function primeiroParametro(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function criarDataInicial(data?: string, horario?: string) {
  const partesData = data?.split('T')[0].split('-').map(Number);
  const partesHora = horario?.split(':').map(Number);
  if (partesData?.length === 3 && partesHora && partesHora.length >= 2) {
    const resultado = new Date(partesData[0], partesData[1] - 1, partesData[2], partesHora[0], partesHora[1]);
    if (!Number.isNaN(resultado.getTime())) return resultado;
  }
  return new Date();
}

function formatarDataBanco(data: Date) {
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
}

function lerDataHoraWeb(dataTexto: string, horaTexto: string): Date | null {
  const data = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dataTexto.trim());
  const hora = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(horaTexto.trim());

  if (!data || !hora) return null;

  const dia = Number(data[1]);
  const mes = Number(data[2]);
  const ano = Number(data[3]);

  if (ano < 2000 || ano > 2200) return null;

  const resultado = new Date(
    ano, mes - 1, dia, Number(hora[1]), Number(hora[2])
  );

  if (
    resultado.getFullYear() !== ano ||
    resultado.getMonth() !== mes - 1 ||
    resultado.getDate() !== dia
  ) {
    return null;
  }

  return resultado;
}

const voltarParaAgenda = () => {
  if (router.canGoBack()) router.back();
  else router.replace('/(tabs)/agenda');
};

export default function TelaEditarEvento() {
  const hidratado = useHydrated();
  return hidratado ? <FormularioEditarEvento /> : (
    <View style={styles.container} accessibilityState={{ busy: true }}>
      <ActivityIndicator accessibilityLabel="Carregando evento" color="#2A4B4C" />
    </View>
  );
}

function FormularioEditarEvento() {
  const { alert: mostrarDialogo } = useAppDialog();
  // Recebe os dados que vieram da tela de Agenda
  const params = useLocalSearchParams();
  const [permissoes, setPermissoes] = useState<{ id: string; podeEditar: boolean; podeProteger: boolean; protegido: boolean }>();
  const [protegido, setProtegido] = useState(false);

  const dataInicioOriginal = primeiroParametro(params.data_inicio);
  const dataFimOriginal = primeiroParametro(params.data_fim) || dataInicioOriginal;
  const horarioOriginal = primeiroParametro(params.horario);
  const eventoId = primeiroParametro(params.id);
  const temProgramacao = primeiroParametro(params.programacao) === 'sim';
  const eventoAtual = permissoes?.id === eventoId ? permissoes : undefined;
  const bloqueado = eventoAtual?.protegido && !eventoAtual.podeEditar;
  const [programacao, setProgramacao] = useState<DiaProgramado[]>([]);
  const [erroProgramacao, setErroProgramacao] = useState('');
  const [tentativaProgramacao, setTentativaProgramacao] = useState(0);
  const [campoProgramacao, setCampoProgramacao] = useState<'inicio' | 'fim' | null>(null);
  const [fimProgramacao, setFimProgramacao] = useState(dataFimOriginal?.slice(0, 10) ?? '');
  const [diasExcluidos, setDiasExcluidos] = useState(new Set<string>());
  const primeiroDia = programacao[0];
  const ultimoDia = programacao.at(-1);
  useEffect(() => {
    if (!eventoId) return;
    const controller = new AbortController();
    void authenticatedFetch('/eventos/' + encodeURIComponent(eventoId), { signal: controller.signal })
      .then(async resposta => {
        const dados = await resposta.json();
        if (!resposta.ok || (temProgramacao && (!Array.isArray(dados.programacao) || !dados.programacao.length))) {
          throw new Error('Programação indisponível.');
        }
        if (!controller.signal.aborted) {
          setPermissoes({
            id: eventoId,
            podeEditar: dados.pode_editar === true,
            podeProteger: dados.pode_proteger === true,
            protegido: dados.protegido_master === true,
          });
          setProtegido(dados.protegido_master === true);
          setErroProgramacao('');
          if (!temProgramacao) return;
          const inicio = dados.data_inicio.slice(0, 10);
          const fim = dados.data_fim.slice(0, 10);
          setProgramacao(dados.programacao);
          setFimProgramacao(fim);
          setDiasExcluidos(diasSemProgramacao(inicio, fim, dados.programacao));
        }
      }).catch(() => {
        if (!controller.signal.aborted) setErroProgramacao('Não foi possível carregar os dados do evento.');
      });
    return () => controller.abort();
  }, [eventoId, temProgramacao, tentativaProgramacao]);
  const duracaoDias = useMemo(() => {
    if (!dataInicioOriginal || !dataFimOriginal) return 0;
    const inicio = new Date(`${dataInicioOriginal.split('T')[0]}T12:00:00`);
    const fim = new Date(`${dataFimOriginal.split('T')[0]}T12:00:00`);
    return Math.max(0, Math.round((fim.getTime() - inicio.getTime()) / 86_400_000));
  }, [dataFimOriginal, dataInicioOriginal]);

  const [titulo, setTitulo] = useState(primeiroParametro(params.titulo) || '');

  // === ESTADOS DE DATA E HORA ===
  const [dataEvento, setDataEvento] = useState(() => criarDataInicial(dataInicioOriginal, horarioOriginal));
  const [mostrarCalendario, setMostrarCalendario] = useState(false);
  const [mostrarRelogio, setMostrarRelogio] = useState(false);
  const [dataWeb, setDataWeb] = useState(() =>
    dataEvento.toLocaleDateString('pt-BR')
  );
  const [horaWeb, setHoraWeb] = useState(() =>
    dataEvento.toLocaleTimeString('pt-BR', {
      hour: '2-digit',
      minute: '2-digit'
    })
  );

  // === ESTADOS DA CONGREGAÇÃO ===
  const [congregacao, setCongregacao] = useState(primeiroParametro(params.congregacao) || 'Selecione o local');
  const [congregacaoId, setCongregacaoId] = useState(primeiroParametro(params.congregacao_id) || '');
  const [modalVisivel, setModalVisivel] = useState(false);
  const [listaCongregacoes, setListaCongregacoes] = useState<{ id: number; nome: string }[]>([]);

  const [carregando, setCarregando] = useState(false);

  useEffect(() => {
    let ativo = true;
    void Promise.resolve().then(async () => {
      try {
        const resposta = await apiFetch('/congregacoes');
        const dados = await resposta.json();
        if (ativo && resposta.ok && Array.isArray(dados)) setListaCongregacoes(dados);
      } catch {
        if (ativo) mostrarDialogo('Erro', 'Não foi possível carregar as congregações.');
      }
    });
    return () => { ativo = false; };
  }, [mostrarDialogo]);

  // === FUNÇÕES DO CALENDÁRIO E RELÓGIO ===
  const aoMudarData = (event: any, dataSelecionada?: Date) => {
    setMostrarCalendario(false);
    if (dataSelecionada) {
      const novaData = new Date(dataEvento);
      novaData.setFullYear(dataSelecionada.getFullYear());
      novaData.setMonth(dataSelecionada.getMonth());
      novaData.setDate(dataSelecionada.getDate());
      setDataEvento(novaData);
    }
  };

  const aoMudarHora = (event: any, horaSelecionada?: Date) => {
    setMostrarRelogio(false);
    if (horaSelecionada) {
      const novaData = new Date(dataEvento);
      novaData.setHours(horaSelecionada.getHours());
      novaData.setMinutes(horaSelecionada.getMinutes());
      setDataEvento(novaData);
    }
  };

  const textoDataVisivel = dataEvento.toLocaleDateString('pt-BR');
  const textoHoraVisivel = dataEvento.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  // === FUNÇÃO PARA SALVAR (ATUALIZAR) ===
  const salvarEdicao = async (confirmarConflito = false) => {
    if (!eventoId || !titulo.trim() || !congregacaoId) {
      mostrarDialogo("Atenção", "Por favor, preencha o título e selecione a congregação.");
      return;
    }

    const dataParaSalvar = Platform.OS === 'web'
      ? lerDataHoraWeb(dataWeb, horaWeb)
      : dataEvento;

    if (temProgramacao && !primeiroDia) return;
    if (primeiroDia && programacao.some(dia => {
      const duracao = duracaoProgramada(dia);
      return !Number.isFinite(duracao) || duracao < 15 || duracao >= 1440 ||
        (dia.termina_no_dia_seguinte && dia.data === fimProgramacao);
    })) {
      mostrarDialogo('Confira a programação', 'Cada dia precisa de horários válidos. Se a atividade terminar no dia seguinte, inclua essa data no período.');
      return;
    }
    if (!primeiroDia && !dataParaSalvar) {
      mostrarDialogo(
        'Data ou horario invalido',
        'Informe a data como DD/MM/AAAA e o horario como HH:MM.'
      );
      return;
    }

    const dataBase = dataParaSalvar ?? dataEvento;
    const dataFormatadaDB = formatarDataBanco(dataBase);
    const dataFim = new Date(dataBase);
    dataFim.setDate(dataFim.getDate() + duracaoDias);

    const horas = String(dataBase.getHours()).padStart(2, '0');
    const minutos = String(dataBase.getMinutes()).padStart(2, '0');
    const horarioDB = `${horas}:${minutos}`;

    setCarregando(true);
    try {
      const resposta = await authenticatedFetch(`/eventos/${encodeURIComponent(eventoId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          titulo: titulo.trim(),
          data_inicio: primeiroDia?.data ?? dataFormatadaDB,
          data_fim: primeiroDia ? fimProgramacao : formatarDataBanco(dataFim),
          horario: primeiroDia?.inicio ?? horarioDB,
          ...(primeiroDia ? { programacao } : {}),
          congregacao_id: Number(congregacaoId),
          legenda: primeiroParametro(params.legenda) || '',
          ...(eventoAtual?.podeProteger && protegido !== eventoAtual.protegido ? { protegido_master: protegido } : {}),
          confirmar_conflito: confirmarConflito,
        })
      });

      const dados = await resposta.json().catch(() => ({}));
      if (resposta.ok) {
        mostrarDialogo("Sucesso!", "Evento atualizado com sucesso.", [
          { text: "Voltar à agenda", onPress: voltarParaAgenda },
        ]);
      } else if (resposta.status === 409 && dados.codigo === 'CONFLITO_AGENDA' && dados.podeConfirmar) {
        const encontrados = (dados.eventosConflitantes || []).slice(0, 3)
          .map((ev: any) => '• ' + ev.titulo).join('\n');
        const aviso = 'Há eventos da mesma congregação neste horário:\n' + encontrados +
          '\n\nDeseja salvar a alteração mesmo assim?';
        mostrarDialogo('Conflito de agenda', aviso, [
          { text: 'Voltar e revisar', style: 'cancel' },
          { text: 'Salvar mesmo assim', onPress: () => void salvarEdicao(true) },
        ]);
      } else {
        const avisoErro = dados.erro || "Não foi possível atualizar o evento.";
        mostrarDialogo("Erro", avisoErro);
      }
    } catch {
      mostrarDialogo("Erro de Conexão", "Não foi possível conectar ao servidor.");
    } finally {
      setCarregando(false);
    }
  };

  // === FUNÇÃO PARA EXCLUIR ===
  const confirmarExclusao = () => {
    mostrarDialogo("Excluir Evento", "Tem certeza que deseja apagar este evento da agenda?", [
      { text: "Cancelar", style: "cancel" },
      { text: "Excluir", style: "destructive", onPress: excluirEvento }
    ]);
  };

  const excluirEvento = async () => {
    if (!eventoId || !eventoAtual?.podeEditar) return;
    setCarregando(true);
    try {
      const resposta = await authenticatedFetch(`/eventos/${encodeURIComponent(eventoId)}`, { method: 'DELETE' });

      if (resposta.ok) {
        mostrarDialogo("Excluído", "O evento foi apagado.", [
          { text: "Voltar à agenda", onPress: voltarParaAgenda },
        ]);
      } else {
        mostrarDialogo("Erro", "Não foi possível excluir o evento.");
      }
    } catch {
      mostrarDialogo("Erro de Conexão", "Não foi possível conectar ao servidor.");
    } finally {
      setCarregando(false);
    }
  };

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={voltarParaAgenda} style={styles.backButton}>
          <Text style={styles.backButtonText}>❮ Voltar</Text>
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Editar Evento</Text>
      </View>

      <ScrollView style={styles.formContainer} contentContainerStyle={styles.formScrollContent}>
        {/* Mantem todos os campos e botoes na mesma coluna responsiva. */}
        <View style={[styles.formContent, Platform.OS === 'web' && styles.webFormContent]}>
          <Text style={styles.label}>Título do Evento</Text>
          <TextInput
            style={styles.input}
            value={titulo}
            onChangeText={setTitulo}
          />

          {primeiroDia && ultimoDia ? (
            <>
              <CamposProgramacao inicio={primeiroDia.data} fim={fimProgramacao} dias={programacao}
                abrirData={setCampoProgramacao}
                alterarDia={(data, valores) => setProgramacao(dias => dias.map(dia => dia.data === data ? { ...dia, ...valores } : dia))}
                confirmarCopia={programacao.slice(1).some(dia => dia.inicio !== primeiroDia.inicio ||
                  dia.termino !== primeiroDia.termino || dia.termina_no_dia_seguinte !== primeiroDia.termina_no_dia_seguinte)}
                copiarHorario={() => setProgramacao(dias => dias.map(dia => ({ ...primeiroDia, data: dia.data })))} />
              {campoProgramacao && (
                <CalendarioProgramacao data={campoProgramacao === 'fim' ? fimProgramacao : primeiroDia.data}
                  minima={campoProgramacao === 'fim' ? primeiroDia.data : undefined}
                  titulo={campoProgramacao === 'fim' ? 'Selecione a data de término' : 'Selecione a data de início'}
                  fechar={() => setCampoProgramacao(null)}
                  selecionar={(data) => {
                    const inicio = campoProgramacao === 'inicio' ? data : primeiroDia.data;
                    const fim = campoProgramacao === 'fim' ? data : fimProgramacao < inicio ? inicio : fimProgramacao;
                    const ajustada = ajustarProgramacao(inicio, fim, programacao, primeiroDia, diasExcluidos);
                    if (ajustada.length) {
                      setProgramacao(ajustada);
                      setFimProgramacao(fim);
                    }
                    setCampoProgramacao(null);
                  }} />
              )}
            </>
          ) : temProgramacao ? (
            <>
              <Text accessibilityRole={erroProgramacao ? 'alert' : undefined}>
                {erroProgramacao || 'Carregando programação…'}
              </Text>
              {!!erroProgramacao && (
                <TouchableOpacity accessibilityRole="button" onPress={() => { setErroProgramacao(''); setTentativaProgramacao(n => n + 1); }}>
                  <Text style={styles.label}>Tentar novamente</Text>
                </TouchableOpacity>
              )}
            </>
          ) : (
            <>
          <Text style={styles.label}>Data</Text>
          <TouchableOpacity style={styles.selectInput} onPress={() => setMostrarCalendario(true)}>
            <Text style={styles.selectTextFilled}>📅 {textoDataVisivel}</Text>
          </TouchableOpacity>

          {mostrarCalendario && (
            Platform.OS === 'web' ? (
              <TextInput
                style={styles.input}
                value={dataWeb}
                placeholder="DD/MM/AAAA"
                autoFocus
                onChangeText={(valor) => {
                  setDataWeb(valor);
                  const data = lerDataHoraWeb(valor, horaWeb);
                  if (data) setDataEvento(data);
                }}
                onBlur={() => setMostrarCalendario(false)}
              />
            ) : (
              <DateTimePicker
                value={dataEvento}
                mode="date"
                display="default"
                onChange={aoMudarData}
              />
            )
          )}

          <Text style={styles.label}>Horário</Text>
          <TouchableOpacity style={styles.selectInput} onPress={() => setMostrarRelogio(true)}>
            <Text style={styles.selectTextFilled}>⏰ {textoHoraVisivel}</Text>
          </TouchableOpacity>

          {mostrarRelogio && (
            Platform.OS === 'web' ? (
              <TextInput
                style={styles.input}
                value={horaWeb}
                placeholder="HH:MM"
                autoFocus
                onChangeText={(valor) => {
                  setHoraWeb(valor);
                  const data = lerDataHoraWeb(dataWeb, valor);
                  if (data) setDataEvento(data);
                }}
                onBlur={() => setMostrarRelogio(false)}
              />
            ) : (
              <DateTimePicker
                value={dataEvento}
                mode="time"
                display="default"
                onChange={aoMudarHora}
              />
            )
          )}

            </>
          )}

          <Text style={styles.label}>Congregação / Local</Text>
          <TouchableOpacity style={styles.selectInput} onPress={() => setModalVisivel(true)}>
            <Text style={styles.selectTextFilled}>{congregacao}</Text>
            <Text style={styles.selectArrow}>▼</Text>
          </TouchableOpacity>

          {eventoAtual?.podeProteger && <ProtecaoEvento value={protegido} onChange={setProtegido} />}
          {bloqueado && <Text>Este evento é gerenciado exclusivamente pelo MASTER.</Text>}
          {!temProgramacao && erroProgramacao ? (
            <TouchableOpacity onPress={() => setTentativaProgramacao(atual => atual + 1)}>
              <Text>{erroProgramacao} Tentar novamente</Text>
            </TouchableOpacity>
          ) : null}
          {eventoAtual?.podeEditar && <View style={[styles.actionsContainer, Platform.OS === 'web' && styles.webActionsContainer]}>
            <TouchableOpacity
              style={[styles.saveButton, carregando && styles.buttonDisabled]}
              onPress={() => void salvarEdicao()}
              disabled={carregando}
              accessibilityRole="button"
            >
              {carregando ? (
                <ActivityIndicator color="#F7F5EC" />
              ) : (
                <Text style={styles.saveButtonText}>ATUALIZAR EVENTO</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.deleteButton, carregando && styles.buttonDisabled]}
              onPress={confirmarExclusao}
              disabled={carregando}
              accessibilityRole="button"
            >
              <Text style={styles.deleteButtonText}>EXCLUIR EVENTO</Text>
            </TouchableOpacity>
          </View>}
        </View>
      </ScrollView>

      <Modal transparent={true} visible={modalVisivel} animationType="fade">
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setModalVisivel(false)}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Escolha a Congregação</Text>
            <FlatList
              data={listaCongregacoes}
              keyExtractor={(item) => String(item.id)}
              renderItem={({item}) => (
                <TouchableOpacity style={styles.modalOption} onPress={() => { setCongregacao(item.nome); setCongregacaoId(String(item.id)); setModalVisivel(false); }}>
                  <Text style={styles.modalOptionText}>{item.nome}</Text>
                </TouchableOpacity>
              )}
            />
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F7F5EC' },
  header: { backgroundColor: '#2A4B4C', paddingTop: 50, paddingBottom: 20, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20 },
  backButton: { marginRight: 20 },
  backButtonText: { color: '#F7F5EC', fontSize: 16, fontWeight: 'bold' },
  headerTitle: { color: '#F7F5EC', fontSize: 20, fontWeight: 'bold' },

  formContainer: { flex: 1 },
  formScrollContent: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 28 },
  formContent: { width: '100%' },
  webFormContent: { maxWidth: 560, alignSelf: 'center' },
  label: { fontSize: 16, fontWeight: 'bold', color: '#2A4B4C', marginBottom: 8, marginTop: 16 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#C4C2B7', padding: 15, borderRadius: 8, fontSize: 16, color: '#333' },

  selectInput: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#C4C2B7', padding: 15, borderRadius: 8, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  selectTextFilled: { color: '#333', fontSize: 16, fontWeight: '500' },
  selectArrow: { color: '#2A4B4C', fontSize: 16 },

  actionsContainer: {
    width: '100%',
    marginTop: 28,
    marginBottom: 40,
    gap: 12,
  },
  webActionsContainer: {
    alignSelf: 'center',
    maxWidth: 560,
  },
  saveButton: {
    width: '100%',
    backgroundColor: '#2A4B4C',
    minHeight: 52,
    paddingVertical: 16,
    paddingHorizontal: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  deleteButton: {
    width: '100%',
    backgroundColor: '#E63946',
    minHeight: 52,
    paddingVertical: 16,
    paddingHorizontal: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: { opacity: 0.7 },
  saveButtonText: { color: '#F7F5EC', fontSize: 16, fontWeight: 'bold' },
  deleteButtonText: { color: '#F7F5EC', fontSize: 16, fontWeight: 'bold' },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' },
  modalContent: { backgroundColor: '#fff', width: '80%', maxWidth: 560, maxHeight: '70%', borderRadius: 15, padding: 20 },
  modalTitle: { fontSize: 20, fontWeight: 'bold', color: '#2A4B4C', marginBottom: 15, textAlign: 'center' },
  modalOption: { paddingVertical: 15, borderBottomWidth: 1, borderBottomColor: '#EEE' },
  modalOptionText: { fontSize: 18, color: '#333', textAlign: 'center' }
});
