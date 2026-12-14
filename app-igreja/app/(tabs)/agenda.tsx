import { MuralEventos } from './explore';
import { useAgendaComMural } from '@/hooks/use-agenda-com-mural';

import {
  apiFetch,
  authenticatedFetch,
  canManage,
  getStoredUser,
  isGuestMode,
} from '@/services/session';
import { useSessionUser } from '@/hooks/use-session-user';
import { useHydrated } from '@/hooks/use-hydrated';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import React, {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  Modal,
  ActivityIndicator,
  Animated,
  Easing,
  Dimensions,
  Platform,
  useWindowDimensions,
} from 'react-native';
import type { GestureResponderEvent } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { monthMarks, createLatestMonthRequest, monthEvents, temProgramacaoNoMes } from '@/services/agenda-month';
import { rotuloDiaProgramado, type DiaProgramado } from '@/services/programacao-diaria';

const cores = {
  verde: '#2A4B4C',
  bege: '#F7F5EC',
  neutro: '#C4C2B7',
  suave: '#E2EAE9',
  branco: '#FFFFFF',
  erro: '#E63946',
  verdeTexto: 'rgba(42, 75, 76, 0.72)',
  verdeSutil: 'rgba(42, 75, 76, 0.45)',
};

const ALTURA_LINHA = 42;
const LINHAS_DA_GRADE = 6;
const TAMANHO_MARCA = 36;
const DESLOCAMENTOS_MESES = [-2, -1, 0, 1, 2] as const;
const EVENTOS_VAZIOS: any[] = [];

type DiaDoMes = {
  dia: number;
};

type CongregacaoFiltro = {
  id: number;
  nome: string;
};

const gerarDiasDoMes = (
  ano: number,
  mes: number
): (DiaDoMes | null)[] => {
  const primeiroDiaIndex = new Date(ano, mes, 1).getDay();
  const totalDias = new Date(ano, mes + 1, 0).getDate();
  const dias: (DiaDoMes | null)[] = [];

  for (let i = 0; i < primeiroDiaIndex; i++) {
    dias.push(null);
  }

  for (let i = 1; i <= totalDias; i++) {
    dias.push({ dia: i });
  }

  return dias;
};

type PaginaMesProps = {
  ano: number;
  mes: number;
  eventos: any[];
  largura: number;
  esquerda: number;
  alturaLinha: number;
  visivel: boolean;
};

const PaginaMes = React.memo(function PaginaMes({
  ano,
  mes,
  eventos,
  largura,
  esquerda,
  alturaLinha,
  visivel,
}: PaginaMesProps) {
  const larguraCelula = largura / 7;
  const tamanho = Math.min(alturaLinha > ALTURA_LINHA ? 44 : TAMANHO_MARCA, larguraCelula);
  const margem = (larguraCelula - tamanho) / 2;
  const topo = (alturaLinha - tamanho) / 2;

  const dias = gerarDiasDoMes(ano, mes);
  const hoje = new Date();
  const diaHoje =
    hoje.getFullYear() === ano && hoje.getMonth() === mes
      ? hoje.getDate()
      : null;

  while (dias.length % 7 !== 0) {
    dias.push(null);
  }

  const linhas: (DiaDoMes | null)[][] = [];

  for (let r = 0; r < dias.length / 7; r++) {
    linhas.push(dias.slice(r * 7, r * 7 + 7));
  }

  const { marked, connected } = useMemo(() => monthMarks(ano, mes, eventos), [ano, mes, eventos]);
  const marcado = (item: DiaDoMes | null) => !!item && marked[item.dia];
  const conectados = (a: DiaDoMes | null, b: DiaDoMes | null) => !!a && !!b && connected[b.dia];

  return (
    <View
      aria-hidden={!visivel}
      importantForAccessibility={visivel ? 'auto' : 'no-hide-descendants'}
      style={[
        styles.paginaMes,
        { width: largura, left: esquerda },
      ]}
    >
      {linhas.map((celulas, r) => {
        const marcados = celulas.map(marcado);

        const segmentos: {
          inicio: number;
          fim: number;
        }[] = [];

        let atual: {
          inicio: number;
          fim: number;
        } | null = null;

        for (let c = 0; c < 7; c++) {
          if (!marcados[c]) {
            atual = null;
            continue;
          }

          if (
            atual &&
            conectados(celulas[c - 1], celulas[c])
          ) {
            atual.fim = c;
          } else {
            atual = { inicio: c, fim: c };
            segmentos.push(atual);
          }
        }

        return (
          <View key={r} style={[styles.linhaMes, { height: alturaLinha }]}>
            {segmentos.map(seg => (
              <View
                key={seg.inicio}
                style={[
                  styles.faixaEvento,
                  {
                    left: seg.inicio * larguraCelula + margem,
                    width:
                      (seg.fim - seg.inicio + 1) *
                        larguraCelula -
                      2 * margem,
                    top: topo,
                    height: tamanho,
                    borderRadius: tamanho / 2,
                  },
                ]}
              />
            ))}

            <View style={styles.linhaDias}>
              {celulas.map((item, c) => (
                <View
                  key={c}
                  testID="agenda-dia"
                  accessible={!!item}
                  accessibilityLabel={item ? [
                    `${item.dia}/${mes + 1}/${ano}`,
                    item.dia === diaHoje ? 'Hoje' : '',
                    marcados[c] ? 'Com evento' : '',
                  ].filter(Boolean).join(', ') : undefined}
                  {...(Platform.OS === 'web' && item ? {
                    role: 'group' as const,
                    'aria-current': item.dia === diaHoje ? 'date' as const : undefined,
                  } : {})}
                  style={[
                    styles.dayBox,
                    { width: larguraCelula, height: alturaLinha },
                  ]}
                >
                  {item ? (
                    <>
                    {item.dia === diaHoje && (
                      <View
                        pointerEvents="none"
                        style={[
                          styles.todayOutline,
                          {
                            width: tamanho,
                            height: tamanho,
                            borderRadius: tamanho / 2,
                            borderColor: marcados[c]
                              ? cores.bege
                              : cores.verde,
                          },
                        ]}
                      />
                    )}
                    <Text
                      aria-hidden
                      style={[
                        styles.dayText,
                        alturaLinha > ALTURA_LINHA && styles.dayTextWeb,
                        marcados[c] &&
                          styles.dayTextHighlighted,
                      ]}
                    >
                      {item.dia}
                    </Text></>) : null}
                </View>
              ))}
            </View>
          </View>
        );
      })}
    </View>
  );
});

export default function TelaAgenda() {
  const [usuario, setUsuario] = useSessionUser();
  const { width: larguraTela } = useWindowDimensions();
  const hidratado = useHydrated();
  const reduzirMovimento = useReducedMotion();
  // Apenas navegadores largos exibem calendário e atividades em duas colunas.
  const comMural = useAgendaComMural();
  const webDuasColunas = !comMural && hidratado && Platform.OS === 'web' && larguraTela >= 980;
  const alturaLinhaCalendario = webDuasColunas ? 54 : ALTURA_LINHA;

  const [indiceAtual, setIndiceAtual] = useState(() => {
    const agora = new Date();
    return agora.getFullYear() * 12 + agora.getMonth();
  });
  const mesAtual = indiceAtual % 12;
  const anoAtual = Math.floor(indiceAtual / 12);
  const semanasDoMes = Math.ceil(
    gerarDiasDoMes(anoAtual, mesAtual).length / 7
  );
  const [resultadoMes, setResultadoMes] = useState<{ month: number; events: any[] } | null>(null);
  const eventosDoMes = monthEvents(resultadoMes, indiceAtual, EVENTOS_VAZIOS);
  const [mesDaConsulta, setMesDaConsulta] = useState<number | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erroCarregamento, setErroCarregamento] = useState('');

  const [congregacoes, setCongregacoes] = useState<
    CongregacaoFiltro[]
  >([]);

  const [congregacaoFiltrada, setCongregacaoFiltrada] =
    useState<number | null>(null);

  const [modalFiltroVisivel, setModalFiltroVisivel] =
    useState(false);

  const [
    carregandoCongregacoes,
    setCarregandoCongregacoes,
  ] = useState(false);

  const [erroCongregacoes, setErroCongregacoes] = useState('');

  // Filtro local de congregações
  const eventosFiltrados = useMemo(
    () => eventosDoMes.filter(evento =>
      (congregacaoFiltrada === null || Number(evento.congregacao_id) === congregacaoFiltrada) &&
      temProgramacaoNoMes(evento, anoAtual, mesAtual)),
    [eventosDoMes, congregacaoFiltrada, anoAtual, mesAtual]
  );

  const nomeCongregacaoFiltrada =
    congregacaoFiltrada === null
      ? 'Todas as congregações'
      : congregacoes.find(
          item => item.id === congregacaoFiltrada
        )?.nome ||
        eventosDoMes.find(
          evento =>
            Number(evento.congregacao_id) ===
            congregacaoFiltrada
        )?.congregacao ||
        'Congregação selecionada';

  const [consultasAgenda] = useState(createLatestMonthRequest);
  const ultimaBuscaCongregacoesRef = useRef(0);

  const buscarCongregacoes = useCallback(async () => {
    const buscaAtual =
      ++ultimaBuscaCongregacoesRef.current;

    setCarregandoCongregacoes(true);
    setErroCongregacoes('');

    try {
      const resposta = await apiFetch('/congregacoes');

      if (!resposta.ok) {
        throw new Error(
          'Falha na consulta de congregações.'
        );
      }

      const dados: unknown = await resposta.json();

      if (!Array.isArray(dados)) {
        throw new Error(
          'Lista inválida de congregações.'
        );
      }

      const lista: CongregacaoFiltro[] = dados
        .filter(
          item =>
            Number.isSafeInteger(Number(item?.id)) &&
            Number(item.id) > 0 &&
            typeof item?.nome === 'string' &&
            item.nome.trim().length > 0
        )
        .map(item => ({
          id: Number(item.id),
          nome: String(item.nome),
        }));

      if (
        buscaAtual ===
        ultimaBuscaCongregacoesRef.current
      ) {
        setCongregacoes(lista);
      }
    } catch {
      if (
        buscaAtual ===
        ultimaBuscaCongregacoesRef.current
      ) {
        setErroCongregacoes(
          'Não foi possível carregar as congregações. Tente novamente.'
        );
      }
    } finally {
      if (
        buscaAtual ===
        ultimaBuscaCongregacoesRef.current
      ) {
        setCarregandoCongregacoes(false);
      }
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void buscarCongregacoes();

      return () => {
        ultimaBuscaCongregacoesRef.current++;
      };
    }, [buscarCongregacoes])
  );

  // Modal de detalhes do evento
  const [
    modalDetalhesVisivel,
    setModalDetalhesVisivel,
  ] = useState(false);

  const [eventoSelecionado, setEventoSelecionado] =
    useState<any>(null);

  const [
    confirmandoExclusao,
    setConfirmandoExclusao,
  ] = useState(false);

  const [excluindoEvento, setExcluindoEvento] =
    useState(false);

  const [erroExclusao, setErroExclusao] = useState('');
  const [avisoAgenda, setAvisoAgenda] = useState('');

  // ==========================================
  // CARREGAR USUÁRIO
  // ==========================================

  const carregarUsuario = useCallback(async () => {
    const convidado = await isGuestMode();

    if (convidado) {
      setUsuario(null);
      return;
    }

    const user = await getStoredUser();

    // Define null quando não existe usuário,
    // evitando permissões antigas na interface.
    setUsuario(user);
  }, [setUsuario]);

  // ==========================================
  // CONSULTAR EVENTOS
  // ==========================================

  const buscarEventosDoMes = useCallback(
    async (mes: number, ano: number) => {
      const consulta = consultasAgenda.start();
      const month = ano * 12 + mes - 1;
      setMesDaConsulta(month);
      setCarregando(true);
      setErroCarregamento('');

      try {
        // Identifica se o acesso é de convidado.
        const convidado = await isGuestMode();
        if (!consulta.isCurrent()) return;

        const rota = `/eventos?mes=${mes}&ano=${ano}`;

        // Convidado: consulta pública.
        // Usuário autenticado: consulta com token.
        const resposta = convidado
          ? await apiFetch(`/publico${rota}`, { signal: consulta.signal })
          : await authenticatedFetch(rota, { signal: consulta.signal });

        if (resposta.ok) {
          const dados = await resposta.json();

          if (
            !Array.isArray(dados)
          ) {
            throw new Error(
              'Resposta inválida do servidor.'
            );
          }

          if (
            consulta.isCurrent()
          ) {
            setResultadoMes({ month, events: dados });
          }
        } else if (
          consulta.isCurrent()
        ) {
          const dados = await resposta
            .json()
            .catch(() => ({}));

          if (consulta.isCurrent()) setErroCarregamento(
            dados.erro ||
              'Não foi possível carregar a agenda.'
          );
        }
      } catch {
        if (
          consulta.isCurrent()
        ) {
          setErroCarregamento(
            'Falha de conexão. Verifique sua internet e tente novamente.'
          );
        }
      } finally {
        if (
          consulta.isCurrent()
        ) {
          setCarregando(false);
        }
      }
    },
    [consultasAgenda]
  );

  useFocusEffect(
    useCallback(() => {
      void carregarUsuario();
    }, [carregarUsuario])
  );

  useFocusEffect(
    useCallback(() => {
      void buscarEventosDoMes(
        mesAtual + 1,
        anoAtual
      );
      return () => consultasAgenda.cancel();
    }, [
      anoAtual,
      buscarEventosDoMes,
      consultasAgenda,
      mesAtual,
    ])
  );

  // ==========================================
  // CONTROLE DE MÊS
  // ==========================================

  const mudarMes = useCallback(
    (direcao: number) => {
      setIndiceAtual(atual => atual + direcao);
    },
    []
  );

  const [
    larguraCalendario,
    setLarguraCalendario,
  ] = useState(
    () =>
      Math.min(
        Dimensions.get('window').width - 40,
        640
      ) - 38
  );

  const [
    rolagemHabilitada,
    setRolagemHabilitada,
  ] = useState(true);

  const [trilhoX] = useState(
    () => new Animated.Value(0)
  );

  const [indiceAncora] = useState(indiceAtual);

  const posInicioRef = useRef(0);
  const dxRef = useRef(0);
  const lendoPosicaoRef = useRef(false);

  const toqueInicioRef = useRef({
    x: 0,
    y: 0,
    instante: 0,
  });

  const animarPara = useCallback(
    (valor: number, duracao: number) => {
      Animated.timing(trilhoX, {
        toValue: valor,
        duration: reduzirMovimento ? 0 : duracao,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }).start();
    },
    [reduzirMovimento, trilhoX]
  );

  useEffect(() => {
    animarPara(
      -(indiceAtual - indiceAncora) *
        larguraCalendario,
      260
    );
  }, [
    animarPara,
    indiceAncora,
    indiceAtual,
    larguraCalendario,
  ]);

  useEffect(
    () => () => trilhoX.stopAnimation(),
    [trilhoX]
  );

  const finalizarGesto = useCallback(
    (velocidadeX: number) => {
      setRolagemHabilitada(true);

      const baseAtual =
        -(indiceAtual - indiceAncora) *
        larguraCalendario;

      const deslocamento =
        posInicioRef.current +
        dxRef.current -
        baseAtual;

      const limite = larguraCalendario * 0.2;

      const gestoRapido =
        Math.abs(velocidadeX) > 0.3;

      let direcao = 0;

      if (
        deslocamento < -limite ||
        (gestoRapido &&
          velocidadeX < 0 &&
          deslocamento < 0)
      ) {
        direcao = 1;
      } else if (
        deslocamento > limite ||
        (gestoRapido &&
          velocidadeX > 0 &&
          deslocamento > 0)
      ) {
        direcao = -1;
      }

      if (direcao !== 0) {
        mudarMes(direcao);
      } else {
        animarPara(baseAtual, 200);
      }
    },
    [
      animarPara,
      indiceAncora,
      indiceAtual,
      larguraCalendario,
      mudarMes,
    ]
  );

  const registrarInicioDoToque = useCallback(
    (evento: GestureResponderEvent) => {
      toqueInicioRef.current = {
        x: evento.nativeEvent.pageX,
        y: evento.nativeEvent.pageY,
        instante: evento.nativeEvent.timestamp,
      };

      return false;
    },
    []
  );

  const deveCapturarGestoHorizontal = useCallback(
    (evento: GestureResponderEvent) => {
      const deslocamentoX =
        evento.nativeEvent.pageX -
        toqueInicioRef.current.x;

      const deslocamentoY =
        evento.nativeEvent.pageY -
        toqueInicioRef.current.y;

      return (
        Math.abs(deslocamentoX) > 8 &&
        Math.abs(deslocamentoX) >
          Math.abs(deslocamentoY) * 1.5
      );
    },
    []
  );

  const iniciarGestoHorizontal = useCallback(
    (evento: GestureResponderEvent) => {
      setRolagemHabilitada(false);

      const deslocamentoInicial =
        evento.nativeEvent.pageX -
        toqueInicioRef.current.x;

      dxRef.current = Math.max(
        -larguraCalendario,
        Math.min(
          larguraCalendario,
          deslocamentoInicial
        )
      );

      lendoPosicaoRef.current = true;

      trilhoX.stopAnimation(valor => {
        posInicioRef.current = valor;
        lendoPosicaoRef.current = false;

        trilhoX.setValue(
          valor + dxRef.current
        );
      });
    },
    [larguraCalendario, trilhoX]
  );

  const moverGestoHorizontal = useCallback(
    (evento: GestureResponderEvent) => {
      const deslocamentoX =
        evento.nativeEvent.pageX -
        toqueInicioRef.current.x;

      dxRef.current = Math.max(
        -larguraCalendario,
        Math.min(
          larguraCalendario,
          deslocamentoX
        )
      );

      if (!lendoPosicaoRef.current) {
        trilhoX.setValue(
          posInicioRef.current +
            dxRef.current
        );
      }
    },
    [larguraCalendario, trilhoX]
  );

  const concluirGestoHorizontal = useCallback(
    (evento: GestureResponderEvent) => {
      const duracao = Math.max(
        1,
        evento.nativeEvent.timestamp -
          toqueInicioRef.current.instante
      );

      finalizarGesto(
        dxRef.current / duracao
      );
    },
    [finalizarGesto]
  );

  // ==========================================
  // FORMATAÇÃO E MODAIS
  // ==========================================

  const formatarDataExibicao = (
    dataStr: string
  ) => {
    if (!dataStr) return '';

    const partes = dataStr
      .split('T')[0]
      .split('-');

    if (partes.length === 3) {
      return `${partes[2]}/${partes[1]}/${partes[0]}`;
    }

    return dataStr;
  };

  const abrirDetalhesEvento = (
    evento: any
  ) => {
    setEventoSelecionado(evento);
    setConfirmandoExclusao(false);
    setErroExclusao('');
    setModalDetalhesVisivel(true);
  };

  const cancelarExclusao = () => {
    if (excluindoEvento) return;

    setConfirmandoExclusao(false);
    setErroExclusao('');
  };

  const fecharDetalhes = () => {
    if (excluindoEvento) return;

    if (confirmandoExclusao) {
      cancelarExclusao();
      return;
    }

    setModalDetalhesVisivel(false);
  };

  const confirmarExclusao = () => {
    setErroExclusao('');
    setConfirmandoExclusao(true);
  };

  const excluirEvento = async (
    eventoId: number
  ) => {
    if (excluindoEvento) return;

    // Segurança adicional na interface.
    if (!usuario || !canManage(usuario) ||
        (eventoSelecionado?.protegido_master && usuario.nivel_acesso !== 'MASTER')) {
      setErroExclusao(
        'Você não possui permissão para excluir eventos.'
      );
      return;
    }

    setExcluindoEvento(true);
    setErroExclusao('');

    try {
      const resposta = await authenticatedFetch(
        `/eventos/${eventoId}`,
        { method: 'DELETE' }
      );

      if (resposta.ok) {
        consultasAgenda.cancel();
        setCarregando(false);
        setResultadoMes(atual => atual ? { ...atual, events: atual.events.filter(
            ev =>
              Number(ev.id) !== Number(eventoId)
          ) } : null
        );
        if (carregando) void buscarEventosDoMes(mesAtual + 1, anoAtual);

        setModalDetalhesVisivel(false);
        setConfirmandoExclusao(false);
        setEventoSelecionado(null);
        setAvisoAgenda(
          'Evento excluído com sucesso!'
        );
      } else {
        const dados = await resposta
          .json()
          .catch(() => ({}));

        setErroExclusao(
          dados.erro ||
            'Não foi possível excluir o evento.'
        );
      }
    } catch {
      setErroExclusao(
        'Falha de conexão com o servidor. Tente novamente.'
      );
    } finally {
      setExcluindoEvento(false);
    }
  };

  const mesesNomes = [
    'JANEIRO',
    'FEVEREIRO',
    'MARÇO',
    'ABRIL',
    'MAIO',
    'JUNHO',
    'JULHO',
    'AGOSTO',
    'SETEMBRO',
    'OUTUBRO',
    'NOVEMBRO',
    'DEZEMBRO',
  ];

  const novoEvento = usuario && canManage(usuario) ? (
    <TouchableOpacity
      style={
        [styles.newButton, comMural && styles.botaoCompacto]
      }
      onPress={() =>
        router.push(
          '/criar-evento' as any
        )
      }
      accessibilityRole="button"
      activeOpacity={0.85}
    >
      <Ionicons
        name="add-circle-outline"
        size={22}
        color={cores.bege}
        style={{
          marginRight: 8,
        }}
      />

      <Text
        style={
          styles.newButtonText
        }
      >
        Novo Evento
      </Text>
    </TouchableOpacity>
  ) : null;

  return (
    <View style={[styles.area, comMural && styles.areaDesktop]}>
      <View style={[styles.area, comMural && styles.colunasDesktop]}>
      <View testID="painel-agenda" style={[styles.container, comMural && styles.agendaDesktop]}>
      <View style={[styles.header, comMural && styles.headerDesktop]}>
        <View style={styles.headerContent}>
          <Text accessibilityRole="header" style={styles.headerTitle}>
            Agenda
          </Text>
          <Text style={styles.headerSubtitle}>
            Acompanhe a programação da igreja
          </Text>
        </View>
        <Ionicons
          name="calendar-outline"
          size={38}
          color={cores.neutro}
          style={styles.headerIcon}
        />
      </View>

      {avisoAgenda ? (
        <View style={styles.feedbackBar}>
          <Ionicons
            name="checkmark-circle-outline"
            size={19}
            color={cores.verde}
          />

          <Text
            accessibilityRole="alert"
            style={styles.feedbackText}
          >
            {avisoAgenda}
          </Text>

          <TouchableOpacity
            accessibilityLabel="Fechar aviso"
            onPress={() =>
              setAvisoAgenda('')
            }
          >
            <Ionicons
              name="close"
              size={18}
              color={cores.verde}
            />
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={styles.painel}>
        <ScrollView
          contentContainerStyle={
            styles.scrollContent
          }
          showsVerticalScrollIndicator={false}
          scrollEnabled={
            rolagemHabilitada
          }
        >
          <View style={[styles.conteudo, webDuasColunas && styles.conteudoWeb]}>
            {/* FILTRO DE CONGREGAÇÕES */}

            <View
              style={
                [styles.filtroContainer, webDuasColunas && styles.filtroContainerWeb]
              }
            >
              <Text
                style={styles.filtroLabel}
              >
                Filtrar por congregação
              </Text>

              <TouchableOpacity
                style={
                  styles.filtroSelector
                }
                accessibilityRole="button"
                accessibilityLabel={`Filtrar por congregação. ${nomeCongregacaoFiltrada}`}
                accessibilityHint="Abre a lista de congregações"
                onPress={() =>
                  setModalFiltroVisivel(true)
                }
                activeOpacity={0.8}
              >
                <Ionicons
                  name="business-outline"
                  size={20}
                  color={cores.verde}
                />

                <Text
                  numberOfLines={1}
                  style={
                    styles.filtroTexto
                  }
                >
                  {nomeCongregacaoFiltrada}
                </Text>

                <Ionicons
                  name="chevron-down"
                  size={19}
                  color={cores.verde}
                />
              </TouchableOpacity>

              {congregacaoFiltrada !==
                null && (
                <TouchableOpacity
                  style={styles.limparFiltro}
                  accessibilityRole="button"
                  accessibilityLabel="Limpar filtro de congregação"
                  onPress={() =>
                    setCongregacaoFiltrada(
                      null
                    )
                  }
                >
                  <Ionicons
                    name="close-circle-outline"
                    size={17}
                    color={cores.verde}
                  />

                  <Text
                    style={
                      styles.limparFiltroTexto
                    }
                  >
                    Mostrar todas as congregações
                  </Text>
                </TouchableOpacity>
              )}
            </View>

            {/* No desktop, calendário à esquerda e atividades à direita. */}
            <View style={[styles.gradePrincipal, webDuasColunas && styles.gradePrincipalWeb]}>
              <View style={[styles.colunaCalendario, webDuasColunas && styles.colunaCalendarioWeb]}>
            {/* CALENDÁRIO */}

            <View
              testID="agenda-calendario"
              style={
                [styles.calendarCard, webDuasColunas && styles.calendarCardWeb]
              }
              onStartShouldSetResponderCapture={
                registrarInicioDoToque
              }
              onMoveShouldSetResponderCapture={
                deveCapturarGestoHorizontal
              }
              onResponderGrant={
                iniciarGestoHorizontal
              }
              onResponderMove={
                moverGestoHorizontal
              }
              onResponderRelease={
                concluirGestoHorizontal
              }
              onResponderTerminate={() =>
                finalizarGesto(0)
              }
              onResponderTerminationRequest={() =>
                false
              }
            >
              {hidratado ? (
                <>
              <View
                style={
                  styles.monthNavigator
                }
              >
                <TouchableOpacity
                  accessibilityLabel="Mês anterior"
                  accessibilityRole="button"
                  onPress={() =>
                    mudarMes(-1)
                  }
                  style={
                    styles.arrowButton
                  }
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name="chevron-back"
                    size={20}
                    color={cores.verde}
                  />
                </TouchableOpacity>

                <Text
                  aria-live="polite"
                  accessibilityLiveRegion="polite"
                  testID="agenda-mes"
                  style={[styles.monthTitle, webDuasColunas && styles.monthTitleWeb]}
                >
                  {mesesNomes[mesAtual]}{' '}
                  {anoAtual}
                </Text>

                <TouchableOpacity
                  accessibilityLabel="Próximo mês"
                  accessibilityRole="button"
                  onPress={() =>
                    mudarMes(1)
                  }
                  style={
                    styles.arrowButton
                  }
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name="chevron-forward"
                    size={20}
                    color={cores.verde}
                  />
                </TouchableOpacity>
              </View>

              <View
                testID="agenda-dias-semana"
                style={
                  styles.weekDaysContainer
                }
              >
                {[
                  'Dom',
                  'Seg',
                  'Ter',
                  'Qua',
                  'Qui',
                  'Sex',
                  'Sáb',
                ].map((d, index) => (
                  <Text
                    key={index}
                    style={
                      [styles.weekDayText, webDuasColunas && styles.weekDayTextWeb]
                    }
                  >
                    {d}
                  </Text>
                ))}
              </View>

              <View
                style={
                  [styles.gradeJanela, { height: alturaLinhaCalendario * semanasDoMes }]}
                onLayout={e => {
                  const l =
                    e.nativeEvent.layout.width;

                  if (
                    Math.abs(
                      l -
                        larguraCalendario
                    ) > 0.5
                  ) {
                    setLarguraCalendario(l);
                  }
                }}
              >
                <Animated.View
                  style={[
                    styles.trilho,
                    { height: alturaLinhaCalendario * LINHAS_DA_GRADE },
                    {
                      width:
                        larguraCalendario,
                      transform: [
                        {
                          translateX:
                            trilhoX,
                        },
                      ],
                    },
                  ]}
                >
                  {DESLOCAMENTOS_MESES.map(
                    deslocamento => {
                      const indice =
                        indiceAtual +
                        deslocamento;

                      return (
                        <PaginaMes
                          visivel={deslocamento === 0}
                          key={indice}
                          ano={Math.floor(
                            indice / 12
                          )}
                          mes={indice % 12}
                          eventos={
                            eventosFiltrados
                          }
                          largura={
                            larguraCalendario
                          }
                          alturaLinha={alturaLinhaCalendario}
                          esquerda={
                            (indice -
                              indiceAncora) *
                            larguraCalendario
                          }
                        />
                      );
                    }
                  )}
                </Animated.View>
              </View>
              <View style={styles.calendarLegend}>
                <View style={styles.legendItem}>
                  <View style={styles.legendToday} />
                  <Text style={styles.legendText}>Hoje</Text>
                </View>
                <View style={styles.legendItem}>
                  <View style={styles.legendEvent} />
                  <Text style={styles.legendText}>Com evento</Text>
                </View>
              </View>
                </>
              ) : (
                <ActivityIndicator accessibilityLabel="Carregando calendário" color={cores.verde} />
              )}

            </View>

            {!comMural && novoEvento}
              </View>
              <View style={[styles.colunaEventos, webDuasColunas && styles.colunaEventosWeb]}>
            {/* ATIVIDADES DO MÊS */}
            <View style={comMural && styles.tituloAtividades}>

            <Text
              style={
                [styles.sectionTitle, webDuasColunas && styles.sectionTitleWeb, comMural && styles.tituloCompacto]
              }
            >
              Atividades do Mês
            </Text>
              {comMural && novoEvento}
            </View>

            <Text style={styles.leitorTela} aria-live="polite" accessibilityLiveRegion="polite">
              {mesDaConsulta === null || erroCarregamento ? '' : carregando
                ? 'Carregando atividades do mês.'
                : 'Atividades do mês atualizadas.'}
            </Text>

            {carregando || mesDaConsulta !== indiceAtual ? (
              <ActivityIndicator
                accessibilityLabel="Carregando atividades do mês"
                size="small"
                color={cores.verde}
                style={{
                  marginTop: 20,
                }}
              />
            ) : erroCarregamento ? (
              <View
                style={styles.emptyBox}
              >
                <Ionicons
                  name="cloud-offline-outline"
                  size={40}
                  color={cores.erro}
                />

                <Text
                  accessibilityRole="alert"
                  style={styles.emptyText}
                >
                  {erroCarregamento}
                </Text>

                <TouchableOpacity
                  style={
                    styles.retryButton
                  }
                  onPress={() =>
                    void buscarEventosDoMes(
                      mesAtual + 1,
                      anoAtual
                    )
                  }
                >
                  <Text
                    style={
                      styles.retryButtonText
                    }
                  >
                    Tentar novamente
                  </Text>
                </TouchableOpacity>
              </View>
            ) : eventosDoMes.length ===
              0 ? (
              <View
                style={styles.emptyBox}
              >
                <Ionicons
                  name="calendar-outline"
                  size={40}
                  color={cores.neutro}
                />

                <Text
                  style={styles.emptyText}
                >
                  Nenhum evento cadastrado neste mês.
                </Text>
              </View>
            ) : eventosFiltrados.length ===
              0 ? (
              <View
                style={styles.emptyBox}
              >
                <Ionicons
                  name="filter-outline"
                  size={40}
                  color={cores.neutro}
                />

                <Text
                  style={styles.emptyText}
                >
                  Nenhum evento desta congregação neste mês.
                </Text>

                <TouchableOpacity
                  style={
                    styles.retryButton
                  }
                  onPress={() =>
                    setCongregacaoFiltrada(
                      null
                    )
                  }
                >
                  <Text
                    style={
                      styles.retryButtonText
                    }
                  >
                    Mostrar todas as congregações
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              eventosFiltrados.map(
                evento => {
                  const dataInicioFormatada =
                    formatarDataExibicao(
                      evento.data_inicio
                    );

                  const dataFimFormatada =
                    formatarDataExibicao(
                      evento.data_fim
                    );

                  const partesData = dataInicioFormatada.split('/');
                  const diaEvento = partesData[0] || '--';
                  const mesEvento = [
                    'JAN', 'FEV', 'MAR', 'ABR',
                    'MAI', 'JUN', 'JUL', 'AGO',
                    'SET', 'OUT', 'NOV', 'DEZ',
                  ][Number(partesData[1]) - 1] || '';
                  const eventoMultidias = Boolean(
                    dataFimFormatada &&
                    dataFimFormatada !== dataInicioFormatada
                  );

                  const periodoExibicao =
                    dataFimFormatada &&
                    dataFimFormatada !==
                      dataInicioFormatada
                      ? `${dataInicioFormatada} até ${dataFimFormatada}`
                      : dataInicioFormatada;

                  return (
                    <TouchableOpacity
                      key={evento.id}
                      accessibilityRole="button"
                      accessibilityLabel={`${evento.titulo}. ${evento.protegido_master ? 'Evento protegido. ' : ''}${periodoExibicao}. ${evento.congregacao || 'Geral'}`}
                      testID={`agenda-evento-${evento.id}`}
                      style={
                        [styles.eventCard, webDuasColunas && styles.eventCardWeb]
                      }
                      onPress={() =>
                        abrirDetalhesEvento(
                          evento
                        )
                      }
                      activeOpacity={0.8}
                    >
                      <View
                        style={
                          styles.eventCardLeft
                        }
                      >
                        <View
                          style={
                            styles.eventIconBox
                          }
                        >
                          <Text style={styles.eventDay}>
                            {diaEvento}
                          </Text>
                          <Text style={styles.eventMonth}>
                            {mesEvento}
                          </Text>
                        </View>

                        <View
                          style={
                            styles.eventCardTexts
                          }
                        >
                          <Text
                            style={
                              [styles.eventCardTitle, webDuasColunas && styles.eventCardTitleWeb]
                            }
                          >
                            {evento.protegido_master && <Ionicons name="lock-closed-outline" size={14} />}
                            {evento.protegido_master ? ' ' : ''}{evento.titulo}
                          </Text>

                          {eventoMultidias && (
                            <Text style={styles.eventPeriod}>
                              {periodoExibicao}
                            </Text>
                          )}
                          <View
                            style={
                              styles.eventMetaRow
                            }
                          >
                            <Ionicons
                              name="time-outline"
                              size={14}
                              color={
                                cores.verdeTexto
                              }
                              style={
                                styles.eventMetaIcon
                              }
                            />

                            <Text
                              style={
                                styles.eventCardDate
                              }
                            >
                              {evento.programacao?.length > 1 ? 'Horários por dia' : evento.horario || 'Horário não informado'}
                            </Text>
                          </View>

                          <View
                            style={
                              styles.eventMetaRow
                            }
                          >
                            <Ionicons
                              name="location-outline"
                              size={14}
                              color={
                                cores.verdeTexto
                              }
                              style={
                                styles.eventMetaIcon
                              }
                            />

                            <Text
                              style={
                                styles.eventCardLocation
                              }
                            >
                              {evento.congregacao ||
                                'Geral'}
                            </Text>
                          </View>
                        </View>
                      </View>

                      <Ionicons
                        name="chevron-forward"
                        size={18}
                        color={
                          cores.verdeSutil
                        }
                      />
                    </TouchableOpacity>
                  );
                }
              )
            )}
              </View>
            </View>
          </View>
        </ScrollView>
      </View>

      {/* MODAL DO FILTRO */}

      <Modal
        visible={modalFiltroVisivel}
        animationType={reduzirMovimento ? 'none' : 'fade'}
        accessibilityLabel="Filtrar por congregação"
        transparent
        onRequestClose={() =>
          setModalFiltroVisivel(false)
        }
      >
        <View
          style={
            styles.modalOverlay
          }
        >
          <View
            style={styles.modalFiltro}
          >
            <View
              style={
                styles.filtroModalHeader
              }
            >
              <Text
                style={
                  styles.filtroModalTitulo
                }
              >
                Escolha uma congregação
              </Text>

              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Fechar filtro"
                style={
                  styles.closeModalButton
                }
                onPress={() =>
                  setModalFiltroVisivel(
                    false
                  )
                }
              >
                <Ionicons
                  name="close"
                  size={20}
                  color={cores.verde}
                />
              </TouchableOpacity>
            </View>

            <Text
              style={
                styles.filtroModalDescricao
              }
            >
              O filtro será aplicado ao calendário e às atividades do mês.
            </Text>

            <ScrollView
              style={
                styles.filtroModalLista
              }
              keyboardShouldPersistTaps="handled"
            >
              <TouchableOpacity
                style={
                  styles.filtroOpcao
                }
                accessibilityRole={Platform.OS === 'web' ? 'button' : 'radio'}
                accessibilityLabel="Todas as congregações"
                {...(Platform.OS === 'web'
                  ? { 'aria-pressed': congregacaoFiltrada === null }
                  : { accessibilityState: { checked: congregacaoFiltrada === null } })}
                onPress={() => {
                  setCongregacaoFiltrada(
                    null
                  );
                  setModalFiltroVisivel(
                    false
                  );
                }}
              >
                <Ionicons
                  name={
                    congregacaoFiltrada ===
                    null
                      ? 'radio-button-on'
                      : 'radio-button-off'
                  }
                  size={21}
                  color={cores.verde}
                />

                <Text
                  style={
                    styles.filtroOpcaoTexto
                  }
                >
                  Todas as congregações
                </Text>
              </TouchableOpacity>

              {congregacoes.map(
                congregacao => (
                  <TouchableOpacity
                    key={
                      congregacao.id
                    }
                    style={
                      styles.filtroOpcao
                    }
                    accessibilityRole={Platform.OS === 'web' ? 'button' : 'radio'}
                    accessibilityLabel={congregacao.nome}
                    {...(Platform.OS === 'web'
                      ? { 'aria-pressed': congregacaoFiltrada === congregacao.id }
                      : { accessibilityState: { checked: congregacaoFiltrada === congregacao.id } })}
                    onPress={() => {
                      setCongregacaoFiltrada(
                        congregacao.id
                      );
                      setModalFiltroVisivel(
                        false
                      );
                    }}
                  >
                    <Ionicons
                      name={
                        congregacaoFiltrada ===
                        congregacao.id
                          ? 'radio-button-on'
                          : 'radio-button-off'
                      }
                      size={21}
                      color={
                        cores.verde
                      }
                    />

                    <Text
                      style={
                        styles.filtroOpcaoTexto
                      }
                    >
                      {
                        congregacao.nome
                      }
                    </Text>
                  </TouchableOpacity>
                )
              )}
            </ScrollView>

            {carregandoCongregacoes ? (
              <ActivityIndicator
                size="small"
                color={cores.verde}
                style={{
                  marginTop: 14,
                }}
              />
            ) : erroCongregacoes ? (
              <View
                style={
                  styles.filtroErro
                }
              >
                <Text
                  accessibilityRole="alert"
                  style={
                    styles.filtroErroTexto
                  }
                >
                  {
                    erroCongregacoes
                  }
                </Text>

                <TouchableOpacity
                  accessibilityRole="button"
                  onPress={() =>
                    void buscarCongregacoes()
                  }
                >
                  <Text
                    style={
                      styles.filtroTentarNovamente
                    }
                  >
                    Tentar novamente
                  </Text>
                </TouchableOpacity>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>

      {/* MODAL DE DETALHES */}

      <Modal
        visible={
          modalDetalhesVisivel
        }
        animationType={reduzirMovimento ? 'none' : Platform.OS === 'web' ? 'fade' : 'slide'}
        accessibilityLabel="Detalhes do evento"
        transparent
        onRequestClose={
          fecharDetalhes
        }
      >
        <View
          style={
            styles.modalOverlay
          }
        >
          <View
            style={
              styles.modalContent
            }
          >
            {confirmandoExclusao ? (
              <>
                <View
                  style={
                    styles.confirmacaoIcone
                  }
                >
                  <Ionicons
                    name="trash-outline"
                    size={25}
                    color={cores.erro}
                  />
                </View>

                <Text
                  style={
                    styles.modalEventTitle
                  }
                >
                  Excluir evento?
                </Text>

                <Text
                  style={
                    styles.confirmacaoMensagem
                  }
                >
                  Tem certeza que deseja excluir o evento{' '}
                  {
                    eventoSelecionado?.titulo
                  }{' '}
                  da agenda?
                </Text>

                {erroExclusao ? (
                  <Text
                    accessibilityRole="alert"
                    style={
                      styles.confirmacaoErro
                    }
                  >
                    {erroExclusao}
                  </Text>
                ) : null}

                <View
                  style={
                    styles.managementActions
                  }
                >
                  <TouchableOpacity
                    style={
                      styles.cancelButtonModal
                    }
                    onPress={
                      cancelarExclusao
                    }
                    disabled={
                      excluindoEvento
                    }
                    accessibilityRole="button"
                  >
                    <Text
                      style={
                        styles.cancelButtonText
                      }
                    >
                      Cancelar
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.deleteButtonModal,
                      excluindoEvento && {
                        opacity: 0.6,
                      },
                    ]}
                    onPress={() => {
                      if (
                        eventoSelecionado?.id !=
                        null
                      ) {
                        void excluirEvento(
                          eventoSelecionado.id
                        );
                      }
                    }}
                    disabled={
                      excluindoEvento
                    }
                    accessibilityRole="button"
                  >
                    {excluindoEvento ? (
                      <ActivityIndicator
                        color={
                          cores.branco
                        }
                      />
                    ) : (
                      <Ionicons
                        name="trash-outline"
                        size={18}
                        color={
                          cores.branco
                        }
                        style={{
                          marginRight: 8,
                        }}
                      />
                    )}

                    <Text
                      style={
                        styles.deleteButtonText
                      }
                    >
                      {excluindoEvento
                        ? 'Excluindo...'
                        : 'Excluir'}
                    </Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : (
              <>
                <TouchableOpacity
                  accessibilityLabel="Fechar detalhes"
                  accessibilityRole="button"
                  style={
                    styles.closeModalButton
                  }
                  onPress={
                    fecharDetalhes
                  }
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name="close"
                    size={20}
                    color={cores.verde}
                  />
                </TouchableOpacity>

                <Text
                  style={
                    styles.modalEventTitle
                  }
                >
                  {
                    eventoSelecionado?.titulo
                  }
                </Text>
                {eventoSelecionado?.protegido_master && (
                  <Text style={styles.modalInfoText}>
                    <Ionicons name="lock-closed-outline" size={15} />{' '}
                    Este evento é gerenciado exclusivamente pelo MASTER.
                  </Text>
                )}

                <View
                  style={
                    styles.modalInfoBox
                  }
                >
                  <View
                    style={
                      styles.modalInfoRow
                    }
                  >
                    <Ionicons
                      name="calendar-outline"
                      size={18}
                      color={
                        cores.verde
                      }
                      style={
                        styles.modalInfoIcon
                      }
                    />

                    <Text
                      style={
                        styles.modalInfoText
                      }
                    >
                      <Text
                        style={
                          styles.modalInfoLabel
                        }
                      >
                        Início:
                      </Text>{' '}
                      {formatarDataExibicao(
                        eventoSelecionado?.data_inicio
                      )}{' '}
                      às{' '}
                      {
                        eventoSelecionado?.horario
                      }
                    </Text>
                  </View>

                  <View
                    style={
                      styles.modalInfoRow
                    }
                  >
                    <Ionicons
                      name="flag-outline"
                      size={18}
                      color={
                        cores.verde
                      }
                      style={
                        styles.modalInfoIcon
                      }
                    />

                    <Text
                      style={
                        styles.modalInfoText
                      }
                    >
                      <Text
                        style={
                          styles.modalInfoLabel
                        }
                      >
                        Término:
                      </Text>{' '}
                      {formatarDataExibicao(
                        eventoSelecionado?.data_fim
                      )}
                    </Text>
                  </View>

                  <View
                    style={
                      styles.modalInfoRow
                    }
                  >
                    <Ionicons
                      name="location-outline"
                      size={18}
                      color={
                        cores.verde
                      }
                      style={
                        styles.modalInfoIcon
                      }
                    />

                    <Text
                      style={
                        styles.modalInfoText
                      }
                    >
                      <Text
                        style={
                          styles.modalInfoLabel
                        }
                      >
                        Local:
                      </Text>{' '}
                      {eventoSelecionado?.congregacao ||
                        'Geral'}
                    </Text>
                  </View>

                  {!!eventoSelecionado?.programacao?.length && (
                    <View style={{ gap: 6, marginVertical: 10 }}>
                      <Text style={styles.modalInfoLabel}>Programação</Text>
                      {(eventoSelecionado.programacao as DiaProgramado[]).map(dia => (
                        <Text key={dia.data} style={styles.modalInfoText}>
                          {rotuloDiaProgramado(dia.data)} · {dia.inicio} – {dia.termino}{dia.termina_no_dia_seguinte ? ' (dia seguinte)' : ''}
                        </Text>
                      ))}
                    </View>
                  )}

                  {eventoSelecionado?.legenda ? (
                    <View
                      style={[
                        styles.modalInfoRow,
                        {
                          marginTop: 10,
                        },
                      ]}
                    >
                      <Ionicons
                        name="document-text-outline"
                        size={18}
                        color={
                          cores.verde
                        }
                        style={
                          styles.modalInfoIcon
                        }
                      />

                      <Text
                        style={
                          styles.modalInfoText
                        }
                      >
                        <Text
                          style={
                            styles.modalInfoLabel
                          }
                        >
                          Descrição:
                        </Text>{' '}
                        {
                          eventoSelecionado?.legenda
                        }
                      </Text>
                    </View>
                  ) : null}
                </View>

                {usuario &&
                  canManage(usuario) &&
                  (usuario.nivel_acesso ===
                    'MASTER' ||
                    (usuario.nivel_acesso ===
                      'ADMIN' &&
                      !eventoSelecionado?.protegido_master &&
                      usuario.congregacao_id ===
                        eventoSelecionado?.congregacao_id)) && (
                    <View
                      style={
                        styles.managementActions
                      }
                    >
                      <TouchableOpacity
                        style={
                          styles.editButtonModal
                        }
                        onPress={() => {
                          setModalDetalhesVisivel(
                            false
                          );

                          router.push({
                            pathname:
                              '/editar-evento',
                            params: {
                              ...eventoSelecionado,
                              programacao: eventoSelecionado.programacao?.length
                                ? 'sim'
                                : undefined,
                            },
                          } as never);
                        }}
                        activeOpacity={0.85}
                      >
                        <Ionicons
                          name="create-outline"
                          size={18}
                          color={
                            cores.branco
                          }
                          style={{
                            marginRight: 8,
                          }}
                        />

                        <Text
                          style={
                            styles.deleteButtonText
                          }
                        >
                          Editar
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={
                          styles.deleteButtonModal
                        }
                        onPress={
                          confirmarExclusao
                        }
                        activeOpacity={0.85}
                      >
                        <Ionicons
                          name="trash-outline"
                          size={18}
                          color={
                            cores.branco
                          }
                          style={{
                            marginRight: 8,
                          }}
                        />

                        <Text
                          style={
                            styles.deleteButtonText
                          }
                        >
                          Excluir
                        </Text>
                      </TouchableOpacity>
                    </View>
                  )}
              </>
            )}
          </View>
        </View>
      </Modal>
      </View>
      {comMural && <View testID="painel-mural" style={styles.muralDesktop}><MuralEventos emPainel /></View>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  area: { flex: 1, minHeight: 0 },
  areaDesktop: { backgroundColor: cores.bege, paddingHorizontal: 24, paddingTop: 16 },
  colunasDesktop: { flexDirection: 'row', gap: 24, width: '100%', maxWidth: 1460, alignSelf: 'center' },
  agendaDesktop: { flex: 45, minWidth: 0, borderRadius: 18, overflow: 'hidden' },
  muralDesktop: { flex: 55, minWidth: 0, borderRadius: 18, overflow: 'hidden' },
  headerDesktop: { paddingTop: 14, paddingBottom: 14, minHeight: 84 },
  tituloAtividades: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 },
  tituloCompacto: { flex: 1, marginBottom: 0 },
  botaoCompacto: { height: 44, paddingHorizontal: 14, marginBottom: 0 },

  leitorTela: { position: 'absolute', width: 1, height: 1, overflow: 'hidden' },
  container: {
    flex: 1,
    backgroundColor: cores.verde,
  },

  header: {
    backgroundColor: cores.verde,
    paddingTop: 48,
    paddingBottom: 20,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 16,
  },

  headerContent: {
    flex: 1,
  },

  headerIcon: {
    opacity: 0.8,
  },

  headerTitle: {
    color: cores.bege,
    fontSize: 28,
    fontWeight: '700',
    letterSpacing: 0.3,
  },

  headerSubtitle: {
    color: cores.suave,
    fontSize: 13,
    lineHeight: 19,
    marginTop: 4,
  },

  feedbackBar: {
    backgroundColor: cores.suave,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 20,
    paddingVertical: 11,
  },

  feedbackText: {
    flex: 1,
    color: cores.verde,
    fontSize: 14,
    fontWeight: '600',
  },

  painel: {
    flex: 1,
    backgroundColor: cores.bege,
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    overflow: 'hidden',
  },

  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 80,
  },

  conteudo: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },

  conteudoWeb: {
    maxWidth: 1440,
  },

  filtroContainerWeb: {
    width: '100%',
    maxWidth: 510,
    marginBottom: 24,
  },

  gradePrincipal: {
    width: '100%',
  },

  gradePrincipalWeb: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 28,
  },

  colunaCalendario: {
    width: '100%',
  },

  colunaCalendarioWeb: {
    width: 'auto',
    flex: 1.07,
    minWidth: 0,
  },

  colunaEventos: {
    width: '100%',
  },

  colunaEventosWeb: {
    width: 'auto',
    flex: 0.93,
    minWidth: 0,
    padding: 22,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: cores.suave,
    backgroundColor: '#EDF1EF',
  },

  filtroContainer: {
    marginBottom: 14,
  },

  filtroLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: cores.verde,
    marginBottom: 8,
  },

  filtroSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: cores.branco,
    borderWidth: 1,
    borderColor: cores.suave,
    borderRadius: 14,
    paddingHorizontal: 14,
    minHeight: 50,
  },

  filtroTexto: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: cores.verde,
  },

  limparFiltro: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    paddingTop: 10,
    paddingBottom: 2,
  },

  limparFiltroTexto: {
    fontSize: 13,
    fontWeight: '600',
    color: cores.verdeTexto,
  },

  modalFiltro: {
    width: '100%',
    maxWidth: 450,
    maxHeight: '78%',
    backgroundColor: cores.bege,
    borderRadius: 22,
    padding: 20,
  },

  filtroModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },

  filtroModalTitulo: {
    flex: 1,
    fontSize: 18,
    fontWeight: '700',
    color: cores.verde,
  },

  filtroModalDescricao: {
    fontSize: 13,
    lineHeight: 19,
    color: cores.verdeTexto,
    marginTop: 8,
    marginBottom: 10,
  },

  filtroModalLista: {
    maxHeight: 320,
    flexShrink: 1,
  },

  filtroOpcao: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 13,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: cores.suave,
  },

  filtroOpcaoTexto: {
    flex: 1,
    fontSize: 15,
    color: cores.verde,
    fontWeight: '500',
  },

  filtroErro: {
    paddingVertical: 12,
  },

  filtroErroTexto: {
    fontSize: 13,
    color: cores.erro,
    marginBottom: 10,
  },

  filtroTentarNovamente: {
    fontSize: 14,
    fontWeight: '700',
    color: cores.verde,
  },

  calendarCard: {
    backgroundColor: cores.branco,
    padding: 14,
    borderRadius: 20,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: cores.suave,
    shadowColor: cores.verde,
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 1,
  },

  calendarCardWeb: {
    padding: 24,
    borderRadius: 22,
    marginBottom: 18,
  },

  monthTitleWeb: {
    fontSize: 19,
  },

  weekDayTextWeb: {
    fontSize: 14,
  },

  dayTextWeb: {
    fontSize: 16,
  },

  monthNavigator: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },

  monthTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: cores.verde,
    letterSpacing: 1,
  },

  arrowButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: cores.suave,
    alignItems: 'center',
    justifyContent: 'center',
  },

  weekDaysContainer: {
    flexDirection: 'row',
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: cores.suave,
    paddingBottom: 10,
  },

  weekDayText: {
    fontWeight: '600',
    color: cores.verdeTexto,
    flex: 1,
    textAlign: 'center',
    fontSize: 12,
  },

  gradeJanela: {
    height: ALTURA_LINHA * LINHAS_DA_GRADE,
    overflow: 'hidden',
  },

  trilho: {
    position: 'absolute',
    top: 0,
    left: 0,
    height: ALTURA_LINHA * LINHAS_DA_GRADE,
  },

  paginaMes: {
    position: 'absolute',
    top: 0,
  },

  linhaMes: {
    height: ALTURA_LINHA,
  },

  linhaDias: {
    flexDirection: 'row',
  },

  faixaEvento: {
    position: 'absolute',
    backgroundColor: cores.verde,
  },

  dayBox: {
    height: ALTURA_LINHA,
    justifyContent: 'center',
    alignItems: 'center',
  },

  todayOutline: {
    position: 'absolute',
    borderWidth: 2,
  },

  calendarLegend: {
    flexDirection: 'row',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 18,
    paddingTop: 12,
    marginTop: 8,
    borderTopWidth: 1,
    borderTopColor: cores.suave,
  },

  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },

  legendToday: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: cores.verde,
  },

  legendEvent: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: cores.verde,
  },

  legendText: {
    fontSize: 12,
    color: cores.verde,
  },

  dayText: {
    fontSize: 14,
    color: cores.verde,
  },

  dayTextHighlighted: {
    color: cores.bege,
    fontWeight: '700',
  },

  newButton: {
    backgroundColor: cores.verde,
    flexDirection: 'row',
    height: 48,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
    shadowColor: cores.verde,
    shadowOpacity: 0.25,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },

  newButtonText: {
    color: cores.bege,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.3,
  },

  sectionTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: cores.verde,
    marginBottom: 14,
    marginLeft: 2,
  },

  sectionTitleWeb: {
    fontSize: 21,
    marginBottom: 20,
  },

  emptyBox: {
    alignItems: 'center',
    padding: 28,
    borderRadius: 16,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: cores.neutro,
  },

  emptyText: {
    color: cores.verdeTexto,
    fontSize: 14,
    marginTop: 10,
    textAlign: 'center',
  },

  retryButton: {
    marginTop: 14,
    backgroundColor: cores.verde,
    borderRadius: 10,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },

  retryButtonText: {
    color: cores.bege,
    fontWeight: '700',
  },

  eventCard: {
    backgroundColor: cores.branco,
    padding: 12,
    borderRadius: 16,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: cores.suave,
    shadowColor: cores.verde,
    shadowOpacity: 0.05,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 1,
  },

  eventCardWeb: {
    minHeight: 106,
    padding: 20,
    marginBottom: 16,
  },

  eventCardTitleWeb: {
    fontSize: 18,
  },

  eventCardLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },

  eventIconBox: {
    width: 58,
    minHeight: 64,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: cores.suave,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },

  eventDay: {
    fontSize: 24,
    fontWeight: '700',
    color: cores.verde,
    lineHeight: 28,
  },

  eventMonth: {
    fontSize: 11,
    fontWeight: '700',
    color: cores.verde,
    letterSpacing: 0.8,
  },

  eventPeriod: {
    fontSize: 12,
    color: cores.verdeTexto,
    marginBottom: 3,
  },

  eventCardTexts: {
    flex: 1,
    minWidth: 0,
  },

  eventCardTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: cores.verde,
    marginBottom: 5,
  },

  eventMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 2,
  },

  eventMetaIcon: {
    marginRight: 6,
  },

  eventCardDate: {
    fontSize: 13,
    color: cores.verdeTexto,
    flexShrink: 1,
  },

  eventCardLocation: {
    fontSize: 13,
    color: cores.verdeTexto,
    flexShrink: 1,
  },

  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(42, 75, 76, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },

  modalContent: {
    width: '100%',
    maxWidth: 480,
    backgroundColor: cores.bege,
    borderRadius: 24,
    padding: 22,
  },

  closeModalButton: {
    alignSelf: 'flex-end',
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: cores.suave,
    alignItems: 'center',
    justifyContent: 'center',
  },

  modalEventTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: cores.verde,
    marginTop: 4,
    marginBottom: 18,
    textAlign: 'center',
  },

  modalInfoBox: {
    backgroundColor: cores.suave,
    padding: 16,
    borderRadius: 14,
    marginBottom: 20,
  },

  modalInfoRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 10,
  },

  modalInfoIcon: {
    marginRight: 10,
    marginTop: 1,
  },

  modalInfoText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 21,
    color: cores.verde,
  },

  modalInfoLabel: {
    fontWeight: '700',
  },

  managementActions: {
    flexDirection: 'row',
    gap: 10,
  },

  editButtonModal: {
    flex: 1,
    backgroundColor: cores.verde,
    height: 52,
    borderRadius: 14,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },

  deleteButtonModal: {
    flex: 1,
    backgroundColor: cores.erro,
    height: 52,
    borderRadius: 14,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },

  cancelButtonModal: {
    flex: 1,
    backgroundColor: cores.suave,
    height: 52,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },

  cancelButtonText: {
    color: cores.verde,
    fontSize: 16,
    fontWeight: '700',
  },

  confirmacaoIcone: {
    alignSelf: 'center',
    backgroundColor: '#FFE8E9',
    borderRadius: 28,
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },

  confirmacaoMensagem: {
    color: cores.verde,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 20,
  },

  confirmacaoErro: {
    color: cores.erro,
    fontSize: 14,
    marginBottom: 16,
    textAlign: 'center',
  },

  deleteButtonText: {
    color: cores.branco,
    fontSize: 16,
    fontWeight: '700',
  },
});
