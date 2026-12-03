import { Ionicons } from '@expo/vector-icons';
import { router, Stack } from 'expo-router';
import React from 'react';
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

const cores = {
  verde: '#2A4B4C',
  bege: '#F7F5EC',
  suave: '#E2EAE9',
  branco: '#FFFFFF',
  texto: '#526767',
};

const secoes = [
  {
    titulo: 'Dados do cadastro',
    texto:
      'O cadastro solicita nome completo, CPF, telefone, e-mail, senha e congregação. ' +
      'A foto de perfil é opcional. A senha é utilizada para autenticação e não deve ser compartilhada.',
  },
  {
    titulo: 'Finalidades no aplicativo',
    texto:
      'Essas informações viabilizam a identificação da conta, a aprovação por responsáveis, ' +
      'as permissões de acesso e o funcionamento da agenda e do mural. ' +
      'As notificações do Android dependem de ativação e permissões do dispositivo.',
  },
  {
    titulo: 'Informações que exigem cuidado especial',
    texto:
      'A vinculação de uma pessoa a uma congregação pode revelar sua associação religiosa. ' +
      'Esse contexto exige cuidado reforçado com acesso, segurança e finalidade do tratamento.',
  },
  {
    titulo: 'Controle e direitos sobre os dados',
    texto:
      'Em Dados e Segurança é possível consultar dados cadastrais e alterar sua senha. ' +
      'A legislação também prevê direitos como acesso, correção e, em situações aplicáveis, exclusão de dados. ' +
      'Esta tela não envia nem processa solicitações de exclusão.',
  },
];

export default function TelaPrivacidade() {
  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.conteudo}
      showsVerticalScrollIndicator={false}
    >
      <Stack.Screen options={{ headerShown: false }} />

      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          accessibilityRole="button"
          accessibilityLabel="Voltar"
          style={styles.voltar}
        >
          <Ionicons name="arrow-back" size={23} color={cores.bege} />
        </TouchableOpacity>
        <Text accessibilityRole="header" style={styles.titulo}>
          Privacidade e dados
        </Text>
        <View style={styles.espacador} />
      </View>

      <View style={styles.painel}>
        <View style={styles.introducao}>
          <Ionicons name="shield-checkmark-outline" size={28} color={cores.verde} />
          <Text style={styles.introducaoTitulo}>Como o Agenda ADP usa seus dados</Text>
          <Text style={styles.descricao}>
            Informações iniciais sobre os dados utilizados para cadastro e acesso às funções
            do aplicativo.
          </Text>
        </View>

        {secoes.map((secao) => (
          <View key={secao.titulo} style={styles.cartao}>
            <Text accessibilityRole="header" style={styles.cartaoTitulo}>{secao.titulo}</Text>
            <Text style={styles.cartaoTexto}>{secao.texto}</Text>
          </View>
        ))}

        <View style={styles.aviso} accessibilityRole="text">
          <Ionicons name="information-circle-outline" size={23} color={cores.verde} />
          <Text style={styles.avisoTexto}>
            Este resumo não substitui a Política de Privacidade nem os Termos de Uso.
            Antes de sua publicação definitiva, esses documentos precisam identificar
            o responsável pelo tratamento, o canal de contato, as bases legais,
            os fornecedores envolvidos e os prazos de retenção.
          </Text>
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: cores.bege },
  conteudo: { paddingBottom: 36 },
  header: {
    backgroundColor: cores.verde,
    paddingTop: 50,
    paddingBottom: 20,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  voltar: { padding: 4, minHeight: 44, minWidth: 44, justifyContent: 'center' },
  titulo: { color: cores.bege, fontSize: 20, fontWeight: '700' },
  espacador: { width: 44 },
  painel: { padding: 20, width: '100%', maxWidth: 640, alignSelf: 'center' },
  introducao: { padding: 20, backgroundColor: cores.suave, borderRadius: 14, marginBottom: 16, gap: 8 },
  introducaoTitulo: { fontSize: 18, fontWeight: '700', color: cores.verde },
  descricao: { fontSize: 14, lineHeight: 21, color: cores.texto },
  cartao: { backgroundColor: cores.branco, borderRadius: 12, padding: 18, marginBottom: 12 },
  cartaoTitulo: { color: cores.verde, fontSize: 16, fontWeight: '700', marginBottom: 8 },
  cartaoTexto: { color: '#333', fontSize: 14, lineHeight: 22 },
  aviso: { flexDirection: 'row', padding: 16, backgroundColor: cores.suave, borderRadius: 12, gap: 10 },
  avisoTexto: { color: cores.verde, fontSize: 13, lineHeight: 20, flex: 1 },
});
