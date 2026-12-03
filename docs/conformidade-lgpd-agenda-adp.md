# Agenda ADP — Preparação de conformidade (LGPD e transparência)

> Documento interno de planejamento. **Não é uma Política de Privacidade, um Termo de Uso ou um parecer jurídico.**
> Não fazer merge nem deploy público sem validar as informações e realizar revisão jurídica.

## Contexto verificado no código

- O registro coleta nome completo, CPF, telefone, e-mail, senha e congregação; foto de perfil é opcional.
- O aplicativo organiza acesso por papéis (MASTER, ADMIN, MEMBRO) e estados de aprovação.
- Há agenda, mural, comentários, perfis e notificações opcionais no Android.
- A associação a uma congregação pode revelar convicção ou vínculo religioso — possível dado sensível (LGPD, art. 5º, II).
- O app oferece visualização de dados cadastrais e troca de senha em **Dados e Segurança**.
- A API utiliza PostgreSQL; a infraestrutura emprega serviços externos. Identificar contratos, localização e fluxos reais antes de nomear fornecedores na política.
- Não existe, nesta alteração, aceite versionado de termos, solicitação automatizada de exclusão ou um canal verificado do controlador.

## Definições jurídicas e operacionais indispensáveis

- [ ] Identificar quem é o **controlador** dos dados (organização responsável); confirmar razão/nome, contato e demais dados juridicamente necessários. Não presumir que o desenvolvedor é o controlador.
- [ ] Definir canal efetivo de privacidade para acesso, correção, revogação quando cabível, objeções e solicitações de eliminação, com fluxo interno de atendimento.
- [ ] Inventariar dados coletados, dados de conta, CPF, associação religiosa, imagens, publicações, logs, IPs e tokens de push.
- [ ] Justificar necessidade de **CPF obrigatório**; avaliar redução de coleta e alternativas menos intrusivas.
- [ ] Definir finalidades, hipóteses legais aplicáveis e regras específicas para dados sensíveis; não assumir que checkbox genérico equivale a base legal.
- [ ] Confirmar retenção por categoria, exclusão segura, backups, logs, mídias e exceções legais; não publicar prazos inventados.
- [ ] Determinar acesso por papel e congregação, inclusive perfil público, moderação, dados de contato e exportação por administradores.
- [ ] Mapear operadores/suboperadores, contratos e transferências internacionais (Render, Neon, Expo, Cloudinary, e-mail etc., **apenas quando de fato usados**).
- [ ] Verificar regras de menores de idade e, se aplicável, fluxos próprios de autorização.
- [ ] Inventariar cookies, analytics e rastreadores web. Banner de consentimento/rejeição apenas para tecnologias não essenciais quando exigido pela base legal e pelo tratamento identificado.
- [ ] Publicar **Política de Privacidade** e **Termos de Uso** revisados, versionados, acessíveis antes do cadastro e pelo perfil; disponibilizar canal de contato real.
- [ ] Implementar registro de ciência/aceite dos Termos conforme decisão jurídica, com versão, data, prova de conteúdo e tratamento de atualizações; diferenciar ciência de termos do consentimento da LGPD.
- [ ] Avaliar consentimentos opcionais separadamente, caso surjam marketing ou rastreadores não essenciais. Não acrescentar marketing só para reproduzir o vídeo.
- [ ] Definir procedimentos de incidentes (identificação, contenção, avaliação de risco, registros, notificação). A Resolução CD/ANPD 15/2024 trata de comunicação em até 3 dias úteis para incidentes confirmados com risco ou dano relevante, respeitadas exceções aplicáveis.
- [ ] Auditar licenças de imagens, fontes, ícones, dependências e textos.
- [ ] Testar acessibilidade: leitor de tela, foco, contraste, tamanhos de texto, toque e navegação.
- [ ] Auditar mecanismos de exclusão e dependências FK; não implementar DELETE irrestrito da conta que apague inadvertidamente eventos, posts e outros conteúdos.

## Implementação incremental sugerida

1. **Agora, nesta branch:** rota informativa "Privacidade e dados", links a partir do cadastro e de Dados e Segurança; tudo marcado como informação inicial, sem simular política jurídica válida.
2. **Depois da identificação do responsável e revisão jurídica:** política e termos definitivos com versionamento.
3. **Depois da aprovação do texto:** fluxo de registro de ciência/aceite por versão no backend, migração reversível e testes automatizados.
4. **Etapa posterior:** pedidos de direitos do titular com autenticação/validação e trilha auditável, sem alterações automáticas destrutivas.
5. **Homologação:** testes web/Android, revisão com responsáveis e implantação controlada.

## O que não reproduzir literalmente do vídeo

- Prazo de arrependimento do CDC em contratação remota não é um recurso necessário para um aplicativo sem oferta comercial.
- CNPJ e endereço não devem ser inventados. Exigências de identificação dependem da natureza e operação do responsável.
- Não instalar banner de cookies sem mapear os cookies efetivamente utilizados.
- Não colocar "aceito marketing" pré-selecionado; consentimentos não essenciais precisam de tratamento específico.
- Nem todo incidente exige notificação à ANPD: avaliar os critérios do regulamento.

## Referências

- Lei nº 13.709/2018, LGPD: https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm
- ANPD — Direitos dos titulares: https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados-1/direito-dos-titulares
- ANPD — Comunicação de incidentes: https://www.gov.br/anpd/pt-br/canais_atendimento/agente-de-tratamento/comunicado-de-incidente-de-seguranca-cis
- ANPD — Guia orientativo de cookies: https://www.gov.br/anpd/pt-br/centrais-de-conteudo/materiais-educativos-e-publicacoes/guia-orientativo-cookies-e-protecao-de-dados-pessoais.pdf
