import { useAgendaComMural } from '@/hooks/use-agenda-com-mural';
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { Tabs, useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useReducedMotion } from '@/hooks/use-reduced-motion';

const VERDE = '#2A4B4C';
const BEGE = '#F7F5EC';
const CINZA = '#5F6965';
const DURACAO_TRANSICAO = 270;
const LARGURA_INDICADOR = 32;
const suavizacao = Easing.inOut(Easing.cubic);
const usarDriverNativo = Platform.OS !== 'web';
const ordemAbas = ['agenda', 'explore', 'perfil'] as const;
type NomeAba = (typeof ordemAbas)[number];
type NomeIcone = keyof typeof Ionicons.glyphMap;

// Conserva a barra padrão do Expo Router (tema, acessibilidade e fullscreen).
// O indicador animado é apenas um fundo do tabBar, não um novo BottomTabBar.
const DirecaoTransicao = createContext(0);

function IconeAba({ nome, cor, selecionado, reduzirMovimento }: { nome: NomeIcone; cor: string; selecionado: boolean; reduzirMovimento: boolean }) {
  const direcao = useContext(DirecaoTransicao);
  const [deslocamento] = useState(() => new Animated.Value(0));
  const selecionadoAnterior = useRef(selecionado);

  useEffect(() => {
    if (selecionado && !selecionadoAnterior.current) {
      deslocamento.stopAnimation();
      deslocamento.setValue(reduzirMovimento ? 0 : direcao * 8);
      Animated.timing(deslocamento, {
        toValue: 0,
        duration: reduzirMovimento ? 0 : DURACAO_TRANSICAO,
        easing: suavizacao,
        useNativeDriver: usarDriverNativo,
      }).start();
    } else if (!selecionado) {
      deslocamento.stopAnimation();
      deslocamento.setValue(0);
    }
    selecionadoAnterior.current = selecionado;
  }, [deslocamento, direcao, reduzirMovimento, selecionado]);

  return (
    <Animated.View style={{ transform: [{ translateX: deslocamento }] }}>
      <Ionicons name={nome} size={24} color={cor} />
    </Animated.View>
  );
}

function FundoBarraAnimado({ indiceAtual, reduzirMovimento, comMural }: { indiceAtual: number; reduzirMovimento: boolean; comMural: boolean }) {
  const { bottom } = useSafeAreaInsets();
  const [largura, setLargura] = useState(0);
  const [progresso] = useState(() => new Animated.Value(indiceAtual));
  const indiceAnteriorRef = useRef(indiceAtual);

  useEffect(() => {
    if (indiceAnteriorRef.current === indiceAtual) return;
    indiceAnteriorRef.current = indiceAtual;
    progresso.stopAnimation();
    Animated.timing(progresso, {
      toValue: indiceAtual,
      duration: reduzirMovimento ? 0 : DURACAO_TRANSICAO,
      easing: suavizacao,
      useNativeDriver: usarDriverNativo,
    }).start();
  }, [progresso, indiceAtual, reduzirMovimento]);

  const posicoes = comMural ? [0, 1] : [0, 1, 2];
  const centros = posicoes.map((_, indice) =>
    (indice + 0.5) * largura / posicoes.length - LARGURA_INDICADOR / 2,
  );

  return (
    <View
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
      onLayout={evento => {
        const proximaLargura = evento.nativeEvent.layout.width;
        if (Math.abs(proximaLargura - largura) > 1) setLargura(proximaLargura);
      }}
    >
      {largura > 0 && (
        <Animated.View
          style={[
            styles.indicadorAtivo,
            {
              bottom: bottom + 2,
              transform: [{
                translateX: progresso.interpolate({
                  inputRange: posicoes,
                  outputRange: centros,
                  extrapolate: 'clamp',
                }),
              }],
            },
          ]}
        />
      )}
    </View>
  );
}

export default function TabLayout() {
  const { width: larguraTela } = useWindowDimensions();
  const reduzirMovimento = useReducedMotion();
  const segmentos = useSegments();
  const nomeAtual = segmentos[segmentos.length - 1] as NomeAba | undefined;
  const comMural = useAgendaComMural();
  const posicao = comMural ? Number(nomeAtual === 'perfil') : ordemAbas.indexOf(nomeAtual as NomeAba);
  const indiceAtual = posicao >= 0 ? posicao : 0;
  // Padrão de estado derivado: atualiza a direção antes de renderizar os ícones.
  // Evita acessar refs durante o render (React Compiler / Expo lint).
  const [transicao, setTransicao] = useState({ indice: indiceAtual, direcao: 0 });
  if (transicao.indice !== indiceAtual) {
    setTransicao({ indice: indiceAtual, direcao: Math.sign(indiceAtual - transicao.indice) });
  }

  const abas = (
    <DirecaoTransicao.Provider value={transicao.direcao}>
      <Tabs
        screenOptions={{
          tabBarActiveTintColor: VERDE,
          tabBarInactiveTintColor: CINZA,
          headerShown: false,
          tabBarStyle: { backgroundColor: BEGE },
          tabBarBackground: () => <FundoBarraAnimado comMural={comMural} indiceAtual={indiceAtual} reduzirMovimento={reduzirMovimento} />,
          // Transição carrossel: direção baseada na ordem das abas.
          transitionSpec: {
            animation: 'timing',
            config: { duration: reduzirMovimento ? 0 : DURACAO_TRANSICAO, easing: suavizacao },
          },
          sceneStyleInterpolator: ({ current }) => ({
            sceneStyle: {
              transform: [{
                translateX: current.progress.interpolate({
                  inputRange: [-1, 0, 1],
                  outputRange: [-larguraTela, 0, larguraTela],
                }),
              }],
            },
          }),
        }}
      >
        <Tabs.Screen
          name="agenda"
          options={{
            title: comMural ? 'Agenda e Eventos' : 'Agenda',
            tabBarAccessibilityLabel: comMural ? 'Agenda e Eventos' : 'Agenda',
            tabBarIcon: ({ color, focused }) =>
              <IconeAba nome="calendar" cor={typeof color === 'string' ? color : CINZA} selecionado={focused} reduzirMovimento={reduzirMovimento} />,
          }}
        />
        <Tabs.Screen
          name="explore"
          options={{
            href: comMural ? null : undefined,
            title: 'Eventos',
            tabBarAccessibilityLabel: 'Eventos',
            tabBarIcon: ({ color, focused }) =>
              <IconeAba nome="megaphone" cor={typeof color === 'string' ? color : CINZA} selecionado={focused} reduzirMovimento={reduzirMovimento} />,
          }}
        />
        <Tabs.Screen
          name="perfil"
          options={{
            title: 'Perfil',
            tabBarAccessibilityLabel: 'Perfil',
            tabBarIcon: ({ color, focused }) =>
              <IconeAba nome="person" cor={typeof color === 'string' ? color : CINZA} selecionado={focused} reduzirMovimento={reduzirMovimento} />,
          }}
        />
      </Tabs>
    </DirecaoTransicao.Provider>
  );

  // Na web, a transformação das abas fora de cena não deve alargar a página.
  return Platform.OS === 'web' ? <View style={styles.areaAbasWeb}>{abas}</View> : abas;
}

const styles = StyleSheet.create({
  areaAbasWeb: { flex: 1, overflow: 'hidden' },
  indicadorAtivo: {
    position: 'absolute',
    left: 0,
    width: LARGURA_INDICADOR,
    height: 3,
    borderRadius: 3,
    backgroundColor: VERDE,
  },
});
