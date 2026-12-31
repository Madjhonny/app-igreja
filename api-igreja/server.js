const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('node:crypto');
const { rateLimit } = require('express-rate-limit');
const { requestMonitoring, healthHandler, clientTelemetryHandler } = require('./services/monitoring');
const { validarProgramacao, limitesDaProgramacao, periodosOcupados, sobreposicoes, colunaProgramacao, gravarProgramacao } = require('./services/programacao-diaria');
require('dotenv').config();


const JWT_SECRET = process.env.JWT_SECRET;

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET não configurada no arquivo .env');
}

const app = express();
const allowedOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

app.disable('x-powered-by');
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));
app.use(requestMonitoring());
app.use(cors({
  origin(origin, callback) {
    // Aplicativos nativos não enviam Origin. Clientes web devem estar na allowlist.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error('Origem não permitida pelo CORS.'));
  },
}));
app.post('/telemetria', rateLimit({ windowMs: 15 * 60 * 1000, limit: 60,
  standardHeaders: 'draft-8', legacyHeaders: false }), express.json({ limit: '1kb' }), clientTelemetryHandler());
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '4mb' }));

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.LOGIN_RATE_LIMIT || 10),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: { erro: 'Muitas tentativas de login. Aguarde alguns minutos e tente novamente.' },
});
const cadastroLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.CADASTRO_RATE_LIMIT || 5),
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { erro: 'Muitos cadastros a partir deste endereço. Tente novamente mais tarde.' },
});

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODIGO_RE = /^\d{8}$/;
const senhaCabeNoBcrypt = senha => Buffer.byteLength(senha, 'utf8') <= 72;
const erroLimiteSenha = { erro: 'A senha nova pode ter até 72 bytes. Letras com acento podem ocupar mais de um byte.' };
const senhaSegura = senha => typeof senha === 'string' &&
  senha.length >= 10 && senhaCabeNoBcrypt(senha) &&
  /[A-Z]/.test(senha) && /[a-z]/.test(senha) && /\d/.test(senha);

const NOME_COOKIE_WEB = '__Host-agenda-session';
const OPCOES_COOKIE_WEB = { httpOnly: true, secure: true, sameSite: 'lax', path: '/' };
const origemWebPermitida = req => allowedOrigins.includes(req.headers.origin);
const hashCodigoSenha = (id, codigo) =>
  crypto.createHmac('sha256', JWT_SECRET).update(`${id}:${codigo}`).digest('hex');
const codigoCorreto = (hashEsperado, hashInformado) => {
  if (typeof hashEsperado !== 'string' || !/^[a-f0-9]{64}$/.test(hashEsperado)) return false;
  return crypto.timingSafeEqual(Buffer.from(hashEsperado, 'hex'), Buffer.from(hashInformado, 'hex'));
};
const solicitarSenhaLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: Number(process.env.RESET_REQUEST_RATE_LIMIT || 5),
  standardHeaders: 'draft-8', legacyHeaders: false,
  message: { erro: 'Muitas solicitações. Tente novamente mais tarde.' },
});
const redefinirSenhaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.RESET_VERIFY_RATE_LIMIT || 10),
  standardHeaders: 'draft-8', legacyHeaders: false,
  message: { erro: 'Muitas tentativas. Aguarde alguns minutos.' },
});
const alterarSenhaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { erro: 'Muitas tentativas de alteração. Aguarde alguns minutos.' },
});
const excluirContaLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5, standardHeaders: 'draft-8', legacyHeaders: false,
  keyGenerator: req => String(req.usuario.id),
  message: { erro: 'Muitas tentativas. Aguarde alguns minutos.' },
});
const RESPOSTA_RECUPERACAO = 'Se o e-mail estiver cadastrado e apto a acessar o aplicativo, enviaremos um código de recuperação.';

async function enviarCodigoRecuperacao(email, codigo) {
  const resposta = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
      'User-Agent': 'agenda-adp/1.1',
    },
    body: JSON.stringify({
      from: process.env.EMAIL_FROM,
      to: [email],
      subject: 'Agenda ADP - código para redefinir sua senha',
      text: `Seu código para redefinir a senha do Agenda ADP é: ${codigo}\n\nO código expira em 15 minutos e só pode ser usado uma vez. Se você não solicitou, ignore esta mensagem.\n\nNão compartilhe esse código.`,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!resposta.ok) throw new Error('Provedor de e-mail não aceitou a solicitação.');
}

const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const IMAGE_RE = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const MAX_IMAGE_BYTES = Number(process.env.MAX_IMAGE_BYTES || 2_000_000);

const textoValido = (value, min, max) =>
  typeof value === 'string' && value.trim().length >= min && value.trim().length <= max;
// Chaves primárias PostgreSQL SERIAL usam inteiros positivos de 32 bits.
// Evita coerção implícita de booleanos, arrays, exponenciais e valores fora do limite.
const idValido = value => {
  if (typeof value === 'number') return Number.isInteger(value) && value > 0 && value <= 2147483647;
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number(value) <= 2147483647;
};
const dataValida = value => {
  if (typeof value !== 'string' || !DATA_RE.test(value)) return false;
  const [ano, mes, dia] = value.split('-').map(Number);
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  return data.getUTCFullYear() === ano && data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
};
const imagemValida = value => {
  if (value == null || value === '') return true;
  if (typeof value !== 'string') return false;
  if (/^https:\/\/[^\s]+$/i.test(value)) return value.length <= 2048;
  const match = IMAGE_RE.exec(value);
  if (!match) return false;
  const padding = (match[2].match(/=*$/) || [''])[0].length;
  return Math.floor(match[2].length * 3 / 4) - padding <= MAX_IMAGE_BYTES;
};
const validarEvento = ({ titulo, data_inicio, data_fim, horario }) => {
  if (!textoValido(titulo, 1, 120)) return 'O título deve ter entre 1 e 120 caracteres.';
  if (!dataValida(data_inicio) || !dataValida(data_fim) || data_inicio > data_fim) {
    return 'Informe um período de datas válido.';
  }
  if (typeof horario !== 'string' || !HORA_RE.test(horario.slice(0, 5))) {
    return 'Horário inválido. Utilize HH:mm.';
  }
  return null;
};

// Namespace para serializar alterações na agenda por congregação.
// A publicação e as alterações diretas compartilham este lock transacional.
const AGENDA_LOCK_NAMESPACE = 414441;
const bloquearPlanejamento = client =>
  client.query('SELECT pg_advisory_xact_lock($1, $2)', [AGENDA_LOCK_NAMESPACE, 0]);

const bloquearAgendaDaCongregacao = async (client, ids) => {
  const ordenados = [...new Set(ids.map(Number))].sort((a, b) => a - b);
  for (const id of ordenados) {
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [AGENDA_LOCK_NAMESPACE, id]);
  }
};

const minutosDoHorario = (horario) => {
  const [horas, minutos] = String(horario).slice(0, 5).split(':').map(Number);
  return horas * 60 + minutos;
};

const eventosSobrepostos = (primeiro, segundo) => {
  if (Number(primeiro.congregacao_id) !== Number(segundo.congregacao_id)) return false;
  if (primeiro.programacao?.length || segundo.programacao?.length) {
    return sobreposicoes(primeiro, segundo).length > 0;
  }
  return (
  String(primeiro.data_inicio).slice(0, 10) <= String(segundo.data_fim).slice(0, 10) &&
  String(primeiro.data_fim).slice(0, 10) >= String(segundo.data_inicio).slice(0, 10) &&
  minutosDoHorario(primeiro.horario) < minutosDoHorario(segundo.horario) + Number(segundo.duracao_minutos || 60) &&
  minutosDoHorario(segundo.horario) < minutosDoHorario(primeiro.horario) + Number(primeiro.duracao_minutos || 60)
  );
};

// Consulta compartilhada por criação e edição direta de eventos.
// Intervalos são semiabertos: terminar às 20h não conflita com começar às 20h.
const consultarConflitosPublicados = async (client, evento, ignorarId = null) => {
  const resultado = await client.query(`
    SELECT id, titulo, data_inicio::text AS data_inicio, data_fim::text AS data_fim,
           horario::text AS horario, COALESCE(duracao_minutos, 60) AS duracao_minutos,
           congregacao_id, ${colunaProgramacao('evento', 'eventos.id')}
    FROM eventos
    WHERE congregacao_id = $1
      AND data_inicio <= $3::date + 1 AND data_fim >= $2::date - 1
      AND ($4::integer IS NULL OR id <> $4)
    ORDER BY data_inicio, horario, id
  `, [evento.congregacao_id, evento.data_inicio, evento.data_fim, ignorarId]);
  return resultado.rows.filter(candidato => sobreposicoes(evento, candidato).length > 0).slice(0, 8);
};

const respostaConflitoDireto = (conflitos) => ({
  codigo: 'CONFLITO_AGENDA',
  erro: 'Já existe um evento da mesma congregação nesse período e horário.',
  eventosConflitantes: conflitos,
  podeConfirmar: true,
});

// === CONFIGURAÇÃO DO BANCO DE DADOS ===
const pool = new Pool({
  user: process.env.DB_USER,
  host: process.env.DB_HOST,
  database: process.env.DB_NAME,
  password: process.env.DB_PASSWORD,
  port: Number(process.env.DB_PORT || 5432),

  ssl: process.env.DB_SSL === 'true'
    ? {
        rejectUnauthorized: true,
        ...(process.env.DB_SSL_CA
          ? { ca: process.env.DB_SSL_CA.replace(/\\n/g, '\n') }
          : {}),
      }
    : undefined,
});

// Desativado por padrão. Não acessa tabelas novas até migração e credenciais.
const push = process.env.PUSH_NOTIFICATIONS_ENABLED === 'true' && process.env.EXPO_PUSH_ACCESS_TOKEN && !/\s/.test(process.env.EXPO_PUSH_ACCESS_TOKEN)
  ? require('./services/push-notifications').createPushNotifications({ pool, accessToken: process.env.EXPO_PUSH_ACCESS_TOKEN }) : null;
if (push) app.use((_req, _res, next) => { push.kick(); next(); });
app.get('/health', healthHandler(pool));

async function enqueuePush(client, event) {
  if (!push) return;
  // Uma falha na fila não deve impedir a publicação de um evento válido.
  await client.query('SAVEPOINT push_enqueue');
  try { await push.enqueueEvent(client, event); }
  catch { await client.query('ROLLBACK TO SAVEPOINT push_enqueue'); console.warn('push_enqueue_failed'); }
  await client.query('RELEASE SAVEPOINT push_enqueue');
}

// Ativação explícita após migração e homologação. Sem a flag, o mural legado
// permanece inalterado, inclusive para clientes que enviam Base64.
const muralMedia = process.env.CLOUDINARY_MURAL_ENABLED === 'true'
  ? require('./services/mural-media').createMuralStorage({
      pool, media: require('./services/cloudinary-media').createCloudinaryMedia(),
    })
  : null;

const profileMedia = process.env.CLOUDINARY_PROFILE_ENABLED === 'true' ? (() => {
  const media = require('./services/cloudinary-profile-media').createCloudinaryProfileMedia();
  const { createProfileLinks, createProfileStorage } = require('./services/profile-photo-storage');
  const links = createProfileLinks({ media, jwtSecret: JWT_SECRET, origin: process.env.PROFILE_MEDIA_BASE_URL });
  return createProfileStorage({ pool, media, links });
})() : null;
const fotoParaCliente = (foto, owner, viewer) => profileMedia ? profileMedia.links.issue(foto, owner, viewer) : foto;
const perfilParaCliente = (row, viewer) => profileMedia && row ? { ...row, foto_perfil: fotoParaCliente(row.foto_perfil, row.id, viewer) } : row;
const autorParaCliente = (row, viewer) => profileMedia && row ? { ...row, autor_foto: fotoParaCliente(row.autor_foto, row.usuario_id, viewer) } : row;

async function limparMidiaOrfa() {
  const [fotos, imagens] = await Promise.allSettled([profileMedia?.listPending(), muralMedia?.listPending()]);
  const limpezas = [];
  if (fotos.status === 'fulfilled') for (const id of fotos.value ?? []) limpezas.push(profileMedia.cleanup(id));
  if (imagens.status === 'fulfilled') for (const id of imagens.value ?? []) limpezas.push(muralMedia.cleanupOne(id));
  const resultados = await Promise.allSettled(limpezas);
  if ([fotos, imagens, ...resultados].some(r => r.status === 'rejected')) {
    console.warn('Mídia órfã pendente de nova tentativa.');
  }
}
const erroFotoPerfil = (error, res) => {
  if (error?.name === 'MediaInputError') { res.status(400).json({ erro: 'Foto de perfil inválida. Atualize a sessão ou escolha outra imagem.' }); return true; }
  if (error?.name === 'MediaStorageError') { res.status(502).json({ erro: 'Não foi possível carregar ou armazenar a foto.' }); return true; }
  return false;
};

// === ROTA DE CADASTRO DE USUÁRIO ===
app.post('/cadastro', cadastroLimiter, async (req, res) => {
  try {
    const { nome_completo, senha, congregacao_id, foto_perfil } = req.body;
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const cpf = typeof req.body.cpf === 'string' ? req.body.cpf.replace(/\D/g, '') : '';
    const telefone = typeof req.body.telefone === 'string' ? req.body.telefone.replace(/\D/g, '') : '';
    if (typeof senha === 'string' && !senhaCabeNoBcrypt(senha)) return res.status(400).json(erroLimiteSenha);

    if (!textoValido(nome_completo, 3, 120) || !EMAIL_RE.test(email) || email.length > 254 ||
        !textoValido(senha, 10, 128) || !/[A-Za-zÀ-ÿ]/.test(senha) || !/\d/.test(senha) ||
        cpf.length !== 11 || telefone.length < 10 || telefone.length > 15 ||
        !idValido(congregacao_id) || !imagemValida(foto_perfil)) {
      return res.status(400).json({
        erro: 'Dados inválidos. Use senha com ao menos 10 caracteres, letras e números, além de CPF, telefone e congregação válidos.',
      });
    }

    // 1. Verifica se o email ou CPF já existem no banco
    const userExistente = await pool.query(
      'SELECT id FROM usuarios WHERE LOWER(email) = $1 OR cpf = $2 LIMIT 1',
      [email, cpf]
    );
    if (userExistente.rows.length > 0) {
      return res.status(409).json({ erro: 'Não foi possível concluir o cadastro com os dados informados.' });
    }

    // 2. Criptografa a senha antes de salvar
    const salt = await bcrypt.genSalt(10);
    const senhaHash = await bcrypt.hash(senha, salt);

    // 3. Salva no banco com o CPF, Telefone, Foto e inicializa o nome_exibicao igual ao nome_completo
    const query = `
      INSERT INTO usuarios (nome_completo, nome_exibicao, email, senha_hash, congregacao_id, cpf, telefone, foto_perfil)
      VALUES ($1, $1, $2, $3, $4, $5, $6, $7)
      RETURNING id, nome_completo, nome_exibicao, email, nivel_acesso, status_conta;
    `;
    const valores = [nome_completo, email, senhaHash, congregacao_id, cpf, telefone, foto_perfil || null];
    const resultado = profileMedia ? await profileMedia.createUser(query, valores) : await pool.query(query, valores);

    res.status(201).json({ 
      mensagem: 'Usuário cadastrado com sucesso! Aguarde aprovação do Master.', 
      usuario: resultado.rows[0] 
    });
  } catch (erro) {
    if (erroFotoPerfil(erro, res)) return;
    console.error('Erro no cadastro:', erro);
    if (erro?.code === '23505') {
      return res.status(409).json({ erro: 'Não foi possível concluir o cadastro com os dados informados.' });
    }
    if (erro?.code === '23503' || erro?.code === '23514') {
      return res.status(400).json({ erro: 'Os dados informados não são válidos.' });
    }
    res.status(500).json({ erro: 'Erro interno ao cadastrar usuário' });
  }
});

// === ROTA DE LOGIN ===
app.post('/login', loginLimiter, async (req, res) => {
  try {
    const loginWeb = req.headers['x-agenda-web-session'] === 'login';
    if (loginWeb && !origemWebPermitida(req)) return res.status(403).json({ erro: 'Origem da sessão inválida.' });
    const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const { senha } = req.body;
    if (!EMAIL_RE.test(email) || email.length > 254 || typeof senha !== 'string' || !senha || senha.length > 128) {
      return res.status(400).json({ erro: 'Informe e-mail e senha.' });
    }
    
    // 1. Busca o usuário pelo email
    const resultado = await pool.query('SELECT * FROM usuarios WHERE LOWER(email) = $1', [email]);
    if (resultado.rows.length === 0) {
      return res.status(400).json({ erro: 'Email ou senha inválidos.' });
    }
    
    const usuario = resultado.rows[0];

    // 2. Compara a senha digitada com a senha criptografada do banco
    const senhaValida = await bcrypt.compare(senha, usuario.senha_hash);
    if (!senhaValida) {
      return res.status(400).json({ erro: 'Email ou senha inválidos.' });
    }

    if (!['APROVADO', 'PENDENTE'].includes(usuario.status_conta)) {
      return res.status(403).json({ codigo: 'CONTA_SEM_ACESSO', erro: 'Sua conta não tem acesso. Procure a administração.' });
    }

    // 3. Se tudo estiver certo, gera o Token
    const webSid = loginWeb ? crypto.randomUUID() : null;
    const token = jwt.sign(
      { 
        id: usuario.id, 
        nivel_acesso: usuario.nivel_acesso, 
        status_conta: usuario.status_conta,
        congregacao_id: usuario.congregacao_id,
        token_version: Number(usuario.token_version || 0),
        ...(webSid ? { web_sid: webSid } : {}),
      }, 
      JWT_SECRET, 
      { expiresIn: '7d' }
    );

    if (loginWeb) {
      res.cookie(NOME_COOKIE_WEB, token, {
        ...OPCOES_COOKIE_WEB,
        ...(req.body.manter_conectado === true ? { maxAge: 7 * 24 * 60 * 60 * 1000 } : {}),
      });
    }
    res.set?.('Cache-Control', 'no-store');
    res.json({ 
      mensagem: 'Login realizado com sucesso!', 
      ...(webSid ? { sessao_web: webSid } : { token }),
      usuario: {
        id: usuario.id,
        nome_completo: usuario.nome_completo,
        nome_exibicao: usuario.nome_exibicao || usuario.nome_completo,
        email: usuario.email,
        nivel_acesso: usuario.nivel_acesso,
        status_conta: usuario.status_conta,
        congregacao_id: usuario.congregacao_id,
        foto_perfil: fotoParaCliente(usuario.foto_perfil, usuario.id, usuario),
        telefone: usuario.telefone,
        cpf: usuario.cpf,
        bio: usuario.bio
      }
    });
  } catch (erro) {
    console.error('Erro no login:', erro);
    res.status(500).json({ erro: 'Erro interno ao fazer login' });
  }
});

// ========================================================
// === MIDDLEWARES DE SEGURANÇA ===
// ========================================================

const verificarToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const match = typeof authHeader === 'string' && /^Bearer ([^\s]+)$/i.exec(authHeader);
  const webSid = req.headers['x-agenda-web-session'];
  const cookie = !authHeader && typeof webSid === 'string' &&
    /(?:^|;\s*)__Host-agenda-session=([A-Za-z0-9_.-]+)(?:;|$)/.exec(req.headers.cookie || '')?.[1];
  const credencial = match?.[1] || cookie;
  res.set?.('Cache-Control', 'no-store');
  if (!credencial) return res.status(401).json({ erro: 'Sessão inválida. Faça login novamente.' });
  if (cookie && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !origemWebPermitida(req)) {
    return res.status(403).json({ erro: 'Origem da sessão inválida.' });
  }
  let decodificado;
  try {
    decodificado = jwt.verify(credencial, JWT_SECRET, { algorithms: ['HS256'] });
    if (cookie ? decodificado?.web_sid !== webSid : !!decodificado?.web_sid) throw new Error('Sessão incompatível.');
    if (!decodificado || !Number.isSafeInteger(decodificado.id) || decodificado.id <= 0) throw new Error('Identidade inválida');
  } catch {
    return res.status(401).json({ erro: 'Token inválido ou expirado. Faça login novamente.' });
  }
  try {
    // Permissões atuais: revogações não dependem da expiração do token.
    const resultado = await pool.query(
      'SELECT id, nivel_acesso, status_conta, congregacao_id, token_version FROM usuarios WHERE id = $1',
      [decodificado.id]
    );
    const usuario = resultado.rows[0];
    if (!usuario) return res.status(401).json({ erro: 'Sessão inválida. Faça login novamente.' });
    if (Number(usuario.token_version || 0) !== Number(decodificado.token_version || 0)) {
      return res.status(401).json({ erro: 'Sua senha foi alterada. Entre novamente.' });
    }
    if (!['MASTER', 'ADMIN', 'MEMBRO'].includes(usuario.nivel_acesso) ||
        !['APROVADO', 'PENDENTE'].includes(usuario.status_conta)) {
      return res.status(403).json({ codigo: 'CONTA_SEM_ACESSO', erro: 'Sua conta não tem acesso. Procure a administração.' });
    }
    req.usuario = usuario;
  } catch (erro) {
    console.error('Erro ao validar sessão:', erro);
    return res.status(500).json({ erro: 'Não foi possível validar sua sessão.' });
  }
  return next();
};

const somenteGestores = (req, res, next) => {
  if (!['MASTER', 'ADMIN'].includes(req.usuario.nivel_acesso)) {
    return res.status(403).json({ erro: 'Apenas Master e administradores podem realizar esta ação.' });
  }
  return verificarAprovacao(req, res, next);
};

const verificarAprovacao = (req, res, next) => {
  if (req.usuario.status_conta !== 'APROVADO') {
    return res.status(403).json({ erro: 'Sua conta ainda não foi aprovada pelo Master.' });
  }
  return next();
};

const somenteMaster = (req, res, next) => {
  if (req.usuario.nivel_acesso !== 'MASTER') {
    return res.status(403).json({ erro: 'Acesso negado. Apenas o Master pode realizar esta ação.' });
  }
  return verificarAprovacao(req, res, next);
};

const pushLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false });
app.get('/notificacoes/congregacoes', verificarToken, verificarAprovacao, async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT c.id, c.nome,
      COALESCE(p.ativo, c.id = $2, FALSE) AS ativo
      FROM congregacoes c
      LEFT JOIN push_preferencias_congregacoes p ON p.congregacao_id = c.id AND p.usuario_id = $1
      ORDER BY c.nome, c.id`, [req.usuario.id, req.usuario.congregacao_id]);
    res.set('Cache-Control', 'private, no-store');
    return res.json(rows);
  } catch {
    return res.status(500).json({ erro: 'Não foi possível carregar as preferências de notificação.' });
  }
});

app.put('/notificacoes/congregacoes/:id', pushLimiter, verificarToken, verificarAprovacao, async (req, res) => {
  const { id } = req.params;
  const ativo = req.body?.ativo;
  if (!idValido(id) || typeof ativo !== 'boolean') {
    return res.status(400).json({ erro: 'Preferência de notificação inválida.' });
  }
  try {
    const { rowCount } = await pool.query(`INSERT INTO push_preferencias_congregacoes (usuario_id, congregacao_id, ativo)
      SELECT $1, c.id, $3 FROM congregacoes c WHERE c.id = $2
      ON CONFLICT (usuario_id, congregacao_id) DO UPDATE SET ativo = EXCLUDED.ativo`,
    [req.usuario.id, id, ativo]);
    if (!rowCount) return res.status(404).json({ erro: 'Congregação não encontrada.' });
    return res.status(204).end();
  } catch {
    return res.status(500).json({ erro: 'Não foi possível salvar a preferência de notificação.' });
  }
});

app.post('/notificacoes/dispositivo', pushLimiter, verificarToken, verificarAprovacao, async (req, res) => {
  if (!push) return res.status(503).json({ erro: 'Notificações temporariamente indisponíveis.' });
  try {
    if (!await push.register(req.usuario, req.body)) return res.status(400).json({ erro: 'Registro inválido.' });
    return res.status(204).end();
  } catch { return res.status(503).json({ erro: 'Não foi possível ativar as notificações.' }); }
});
// A chave aleatória permite revogar o dispositivo mesmo quando a sessão expirou.
app.post('/notificacoes/desativar', pushLimiter, async (req, res) => {
  if (!push) return res.status(503).json({ erro: 'Notificações temporariamente indisponíveis.' });
  try {
    if (!await push.revoke(req.body)) return res.status(400).json({ erro: 'Registro inválido.' });
    return res.status(204).end();
  } catch { return res.status(503).json({ erro: 'Não foi possível desativar as notificações.' }); }
});

// Dados atuais da sessão, sem senha/hash ou dados de outros usuários.
app.get('/sessao', verificarToken, async (req, res) => {
  try {
    const resultado = await pool.query(`
      SELECT id, nome_completo, nome_exibicao, email, nivel_acesso, status_conta,
             congregacao_id, foto_perfil, telefone, cpf, bio
      FROM usuarios WHERE id = $1
    `, [req.usuario.id]);
    if (!resultado.rowCount) return res.status(401).json({ erro: 'Sessão inválida. Faça login novamente.' });
    res.set('Cache-Control', 'no-store');
    res.json({ usuario: perfilParaCliente(resultado.rows[0], req.usuario) });
  } catch (erro) {
    console.error('Erro ao carregar sessão:', erro);
    res.status(500).json({ erro: 'Não foi possível carregar sua sessão.' });
  }
});

app.get('/conta/exclusao', verificarToken, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try {
    const { id, nivel_acesso, status_conta } = req.usuario;
    const rascunhos = await pool.query(
      'SELECT count(*)::integer AS quantidade FROM gestao_datas_rascunho WHERE master_id = $1 AND NOT publicado', [id]);
    const quantidade = rascunhos.rows[0].quantidade;
    const masters = quantidade || (nivel_acesso === 'MASTER' && status_conta === 'APROVADO')
      ? await pool.query(`SELECT id, nome_exibicao FROM usuarios
          WHERE nivel_acesso = 'MASTER' AND status_conta = 'APROVADO' AND id <> $1 ORDER BY nome_exibicao, id`, [id])
      : { rows: [] };
    return res.json({
      rascunhos: quantidade,
      ultimo_master: nivel_acesso === 'MASTER' && status_conta === 'APROVADO' && masters.rows.length === 0,
      responsaveis: quantidade ? masters.rows : [],
    });
  } catch {
    return res.status(500).json({ erro: 'Não foi possível consultar os dados para exclusão.' });
  }
});

app.post('/sessao/web/sair', verificarToken, (req, res) => {
  if (req.headers.authorization) return res.status(400).json({ erro: 'Sessão web necessária.' });
  res.clearCookie(NOME_COOKIE_WEB, OPCOES_COOKIE_WEB);
  return res.status(204).end();
});

app.delete('/conta', verificarToken, excluirContaLimiter, (req, res) =>
  excluirConta(req, res, req.usuario.id, false));

app.delete('/usuarios/:id', verificarToken, somenteMaster, excluirContaLimiter, (req, res) => {
  if (!idValido(req.params.id)) return res.status(400).json({ erro: 'Conta inválida.' });
  if (Number(req.params.id) === Number(req.usuario.id)) {
    return res.status(403).json({ erro: 'Para excluir sua própria conta, acesse Dados e Segurança.' });
  }
  return excluirConta(req, res, Number(req.params.id), true);
});

async function excluirConta(req, res, id, administrativa) {
  const { senha_atual: senha } = req.body ?? {};
  const autorId = req.usuario.id;
  const destino = administrativa ? autorId : req.body?.master_destino_id;
  if (typeof senha !== 'string' || !senha || senha.length > 128 ||
      (destino != null && (!idValido(destino) || Number(destino) === id))) {
    return res.status(400).json({ erro: 'Informe a senha atual e um responsável válido, quando necessário.' });
  }
  let client;
  let concluido = false;
  try {
    const { rows: [credencial] } = await pool.query(
      'SELECT senha_hash, token_version FROM usuarios WHERE id = $1', [autorId]);
    if (!credencial || Number(credencial.token_version) !== Number(req.usuario.token_version)) {
      return res.status(401).json({ erro: 'Sessão inválida. Entre novamente.' });
    }
    if (!await bcrypt.compare(senha, credencial.senha_hash)) {
      return res.status(400).json({ erro: 'A senha atual está incorreta.' });
    }
    client = await pool.connect();
    await client.query('BEGIN');
    await bloquearPlanejamento(client);
    await client.query('SELECT pg_advisory_xact_lock($1, $2)', [414442, 0]);
    const autor = (await client.query(`SELECT senha_hash, token_version, nivel_acesso, status_conta
      FROM usuarios WHERE id = $1 FOR UPDATE`, [autorId])).rows[0];
    if (!autor || autor.senha_hash !== credencial.senha_hash || Number(autor.token_version) !== Number(req.usuario.token_version) ||
        !['APROVADO', 'PENDENTE'].includes(autor.status_conta)) {
      return res.status(401).json({ erro: 'Sessão inválida. Entre novamente.' });
    }
    let conta = autor;
    if (administrativa) {
      if (autor.nivel_acesso !== 'MASTER' || autor.status_conta !== 'APROVADO') {
        return res.status(403).json({ erro: 'Apenas um MASTER aprovado pode excluir outra conta.' });
      }
      conta = (await client.query('SELECT nivel_acesso, status_conta FROM usuarios WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (!conta) return res.status(404).json({ erro: 'Conta não encontrada.' });
      if (conta.nivel_acesso === 'MASTER') return res.status(403).json({ erro: 'Contas MASTER são protegidas.' });
    }
    if (conta.nivel_acesso === 'MASTER' && conta.status_conta === 'APROVADO') {
      const outro = await client.query(`SELECT id FROM usuarios
        WHERE id <> $1 AND nivel_acesso = 'MASTER' AND status_conta = 'APROVADO' LIMIT 1`, [id]);
      if (!outro.rowCount) return res.status(409).json({ erro: 'Transfira a administração para outro MASTER aprovado antes de excluir a conta.' });
    }
    const rascunhos = await client.query('SELECT id FROM gestao_datas_rascunho WHERE master_id = $1 AND NOT publicado FOR UPDATE', [id]);
    if (rascunhos.rowCount) {
      const responsavel = await client.query(`SELECT id FROM usuarios
        WHERE id = $1 AND nivel_acesso = 'MASTER' AND status_conta = 'APROVADO' FOR SHARE`, [destino ?? null]);
      if (!responsavel.rowCount) return res.status(409).json({
        codigo: 'TRANSFERENCIA_NECESSARIA', erro: 'Selecione um MASTER aprovado para receber os rascunhos.',
      });
      await client.query('UPDATE gestao_datas_rascunho SET master_id = $2 WHERE master_id = $1 AND NOT publicado', [id, destino]);
    }
    await client.query('UPDATE gestao_datas_rascunho SET master_id = NULL WHERE master_id = $1 AND publicado', [id]);
    await client.query('UPDATE eventos SET criado_por_usuario_id = NULL WHERE criado_por_usuario_id = $1', [id]);
    const postsPessoais = await client.query('DELETE FROM mural_eventos WHERE usuario_id = $1 AND natureza_pessoal RETURNING id', [id]);
    await client.query('UPDATE mural_eventos SET usuario_id = NULL WHERE usuario_id = $1', [id]);
    await client.query(`DELETE FROM mural_comentario_curtidas WHERE comentario_id IN
      (SELECT id FROM mural_comentarios WHERE usuario_id = $1)`, [id]);
    await client.query(`WITH RECURSIVE ancestrais(id) AS (
      SELECT parent_id FROM mural_comentarios WHERE usuario_id IS DISTINCT FROM $1 AND parent_id IS NOT NULL
      UNION
      SELECT c.parent_id FROM mural_comentarios c JOIN ancestrais a ON c.id = a.id WHERE c.parent_id IS NOT NULL
    )
    UPDATE mural_comentarios SET usuario_id = NULL, texto = '[Comentário removido]'
      WHERE usuario_id = $1 AND id IN (SELECT id FROM ancestrais)`, [id]);
    await client.query('DELETE FROM mural_comentarios WHERE usuario_id = $1', [id]);
    const fotos = await client.query('SELECT public_id FROM profile_cloudinary_assets WHERE user_id = $1', [id]);
    await client.query('DELETE FROM usuarios WHERE id = $1', [id]);
    await client.query('COMMIT');
    concluido = true;
    if (!administrativa && !req.headers.authorization) res.clearCookie(NOME_COOKIE_WEB, OPCOES_COOKIE_WEB);
    if (profileMedia) for (const foto of fotos.rows) {
      void profileMedia.cleanup(foto.public_id).catch(() => console.warn('Foto pendente de limpeza.'));
    }
    if (postsPessoais.rowCount && muralMedia) void limparMidiaOrfa();
    return res.json({ mensagem: administrativa ? 'Conta excluída permanentemente.' : 'Sua conta foi excluída permanentemente' });
  } catch (erro) {
    if (erro?.code === 'P4100') return res.status(409).json({ erro: 'Transfira a administração para outro MASTER aprovado antes de excluir a conta.' });
    console.error('Falha ao excluir conta.');
    return res.status(500).json({ erro: 'Não foi possível excluir a conta. Tente novamente.' });
  } finally {
    if (client && !concluido) {
      try { await client.query('ROLLBACK'); } catch { console.error('Falha ao reverter exclusão de conta.'); }
    }
    client?.release();
  }
}

// === SENHAS: solicitação, redefinição e alteração autenticada ===

// Resposta genérica para não revelar se determinado e-mail existe.
app.post('/senha/solicitar-recuperacao', solicitarSenhaLimiter, async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ erro: 'Informe um e-mail válido.' });
  }
  if (!process.env.RESEND_API_KEY || !process.env.EMAIL_FROM) {
    return res.status(503).json({ erro: 'Recuperação de senha temporariamente indisponível.' });
  }
  try {
    const resultado = await pool.query(
      "SELECT id FROM usuarios WHERE LOWER(email) = $1 AND status_conta IN ('APROVADO','PENDENTE')",
      [email]
    );
    const usuario = resultado.rows[0];
    if (usuario) {
      const codigo = crypto.randomInt(0, 100000000).toString().padStart(8, '0');
      const hash = hashCodigoSenha(usuario.id, codigo);
      // Cooldown persistente por usuário: 1 envio a cada 2 minutos, inclusive entre instâncias.
      const guardado = await pool.query(`
        INSERT INTO senha_recuperacoes (usuario_id, codigo_hash, expira_em, enviado_em, tentativas)
        VALUES ($1, $2, NOW() + INTERVAL '15 minutes', NOW(), 0)
        ON CONFLICT (usuario_id) DO UPDATE
          SET codigo_hash = EXCLUDED.codigo_hash, expira_em = EXCLUDED.expira_em,
              enviado_em = EXCLUDED.enviado_em, tentativas = 0
          WHERE senha_recuperacoes.enviado_em < NOW() - INTERVAL '2 minutes'
        RETURNING usuario_id
      `, [usuario.id, hash]);
      if (guardado.rowCount) {
        try {
          await enviarCodigoRecuperacao(email, codigo);
        } catch (erroEmail) {
          // Um envio com falha não deve prender a conta no cooldown.
          await pool.query('DELETE FROM senha_recuperacoes WHERE usuario_id = $1 AND codigo_hash = $2', [usuario.id, hash]);
          console.error('Falha no envio do código de recuperação:', erroEmail.message);
        }
      }
    }
    return res.status(202).json({ mensagem: RESPOSTA_RECUPERACAO });
  } catch (erro) {
    console.error('Erro ao solicitar recuperação:', erro);
    return res.status(500).json({ erro: 'Não foi possível processar a solicitação.' });
  }
});

app.post('/senha/redefinir', redefinirSenhaLimiter, async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const { codigo, nova_senha } = req.body || {};
  if (typeof nova_senha === 'string' && !senhaCabeNoBcrypt(nova_senha)) return res.status(400).json(erroLimiteSenha);
  if (!EMAIL_RE.test(email) || email.length > 254 || typeof codigo !== 'string' ||
      !CODIGO_RE.test(codigo) || !senhaSegura(nova_senha)) {
    return res.status(400).json({ erro: 'Informe e-mail, código de 8 dígitos e nova senha com 10 caracteres, maiúscula, minúscula e número.' });
  }
  const erroCodigo = { erro: 'Código inválido ou expirado. Solicite outro código, se necessário.' };
  let client;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    const resultado = await client.query(`
      SELECT r.usuario_id, r.codigo_hash, r.expira_em, r.tentativas
      FROM senha_recuperacoes r
      JOIN usuarios u ON u.id = r.usuario_id
      WHERE LOWER(u.email) = $1 AND u.status_conta IN ('APROVADO','PENDENTE')
      FOR UPDATE OF r
    `, [email]);
    const recuperacao = resultado.rows[0];
    if (!recuperacao) {
      await client.query('ROLLBACK');
      return res.status(400).json(erroCodigo);
    }
    if (Number(recuperacao.tentativas) >= 5 || new Date(recuperacao.expira_em).getTime() <= Date.now()) {
      await client.query('DELETE FROM senha_recuperacoes WHERE usuario_id = $1', [recuperacao.usuario_id]);
      await client.query('COMMIT');
      return res.status(400).json(erroCodigo);
    }
    const hashInformado = hashCodigoSenha(recuperacao.usuario_id, codigo);
    if (!codigoCorreto(recuperacao.codigo_hash, hashInformado)) {
      await client.query('UPDATE senha_recuperacoes SET tentativas = tentativas + 1 WHERE usuario_id = $1', [recuperacao.usuario_id]);
      await client.query('COMMIT');
      return res.status(400).json(erroCodigo);
    }

    const novoHash = await bcrypt.hash(nova_senha, 12);
    await client.query('UPDATE usuarios SET senha_hash = $1, token_version = token_version + 1 WHERE id = $2',
      [novoHash, recuperacao.usuario_id]);
    await client.query('DELETE FROM senha_recuperacoes WHERE usuario_id = $1', [recuperacao.usuario_id]);
    await client.query('COMMIT');
    return res.json({ mensagem: 'Senha redefinida. Entre novamente com a nova senha.' });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Erro ao redefinir senha:', erro);
    return res.status(500).json({ erro: 'Não foi possível redefinir a senha.' });
  } finally {
    if (client) client.release();
  }
});

app.post('/senha/alterar', verificarToken, alterarSenhaLimiter, async (req, res) => {
  const { senha_atual, nova_senha } = req.body || {};
  if (typeof nova_senha === 'string' && !senhaCabeNoBcrypt(nova_senha)) return res.status(400).json(erroLimiteSenha);
  if (typeof senha_atual !== 'string' || !senha_atual || senha_atual.length > 128 || !senhaSegura(nova_senha)) {
    return res.status(400).json({ erro: 'Informe a senha atual e uma nova senha com ao menos 10 caracteres, maiúscula, minúscula e número.' });
  }
  if (senha_atual === nova_senha) return res.status(400).json({ erro: 'A nova senha deve ser diferente da atual.' });

  let client;
  try {
    const resultado = await pool.query('SELECT senha_hash FROM usuarios WHERE id = $1', [req.usuario.id]);
    if (!resultado.rowCount || !await bcrypt.compare(senha_atual, resultado.rows[0].senha_hash)) {
      return res.status(403).json({ erro: 'A senha atual está incorreta.' });
    }
    const novoHash = await bcrypt.hash(nova_senha, 12);
    client = await pool.connect();
    await client.query('BEGIN');
    // Mesma ordem de locks da redefinição: recuperação antes do usuário.
    await client.query('SELECT usuario_id FROM senha_recuperacoes WHERE usuario_id = $1 FOR UPDATE', [req.usuario.id]);
    // Impede sobrescrever uma troca concorrente e revoga as sessões anteriores.
    const atualizado = await client.query(`
      UPDATE usuarios SET senha_hash = $1, token_version = token_version + 1
      WHERE id = $2 AND senha_hash = $3 RETURNING id
    `, [novoHash, req.usuario.id, resultado.rows[0].senha_hash]);
    if (!atualizado.rowCount) {
      await client.query('ROLLBACK');
      return res.status(409).json({ erro: 'A senha foi alterada em outra sessão. Entre novamente.' });
    }
    await client.query('DELETE FROM senha_recuperacoes WHERE usuario_id = $1', [req.usuario.id]);
    await client.query('COMMIT');
    return res.json({ mensagem: 'Senha alterada. Entre novamente em todos os dispositivos.' });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    console.error('Erro ao alterar senha:', erro);
    return res.status(500).json({ erro: 'Não foi possível alterar a senha.' });
  } finally {
    client?.release();
  }
});

// ========================================================
// === ROTAS DE CONGREGAÇÕES ===
// ========================================================

app.get('/congregacoes', async (req, res) => {
  try {
    const resultado = await pool.query('SELECT id, nome FROM congregacoes ORDER BY nome ASC;');
    res.json(resultado.rows);
  } catch (erro) {
    res.status(500).json({ erro: "Erro ao buscar congregações." });
  }
});

// ========================================================
// === ROTAS DE EVENTOS (AGENDA) ===
// ========================================================
app.get('/publico/eventos', async (req, res) => {
  try {
    const { mes, ano } = req.query;

    if ((mes == null) !== (ano == null)) {
      return res.status(400).json({
        erro: 'Informe mês e ano juntos.'
      });
    }

    if (
      mes != null &&
      (
        !Number.isInteger(Number(mes)) ||
        Number(mes) < 1 ||
        Number(mes) > 12 ||
        !Number.isInteger(Number(ano)) ||
        Number(ano) < 2000 ||
        Number(ano) > 2200
      )
    ) {
      return res.status(400).json({
        erro: 'Mês ou ano inválido.'
      });
    }

    let query = `
      SELECT
        e.id,
        e.titulo,
        e.data_inicio,
        e.data_fim,
        e.horario,
        e.duracao_minutos,
        e.congregacao_id,
        e.legenda,
        e.protegido_master,
        c.nome AS congregacao,
        ${colunaProgramacao('evento', 'e.id')}
      FROM eventos e
      JOIN congregacoes c
        ON c.id = e.congregacao_id
      LEFT JOIN usuarios u
        ON u.id = e.criado_por_usuario_id
    `;

    const valores = [];

    if (mes != null) {
      query += `
        WHERE e.data_inicio <=
          (
            DATE_TRUNC('month', make_date($2, $1, 1))
            + INTERVAL '1 month - 1 day'
          )::date
        AND e.data_fim >= make_date($2, $1, 1)
      `;

      valores.push(Number(mes), Number(ano));
    }

    query += `
      ORDER BY e.data_inicio ASC, e.horario ASC
    `;

    const resultado = await pool.query(query, valores);

    res.set('Cache-Control', 'no-store');
    return res.json(resultado.rows);

  } catch (erro) {
    console.error('Erro ao consultar agenda pública:', erro);

    return res.status(500).json({
      erro: 'Não foi possível consultar a agenda.'
    });
  }
});
app.get('/eventos', verificarToken, async (req, res) => {
  try {
    const { mes, ano } = req.query;
    if ((mes == null) !== (ano == null)) {
      return res.status(400).json({ erro: 'Informe mês e ano juntos.' });
    }
    if (mes != null && (!Number.isInteger(Number(mes)) || Number(mes) < 1 || Number(mes) > 12 ||
        !Number.isInteger(Number(ano)) || Number(ano) < 2000 || Number(ano) > 2200)) {
      return res.status(400).json({ erro: 'Mês ou ano inválido.' });
    }
    let query = `
      SELECT e.*, c.nome as congregacao, COALESCE(u.nome_completo, 'Equipe Agenda ADP') as criado_por,
             ${colunaProgramacao('evento', 'e.id')}
      FROM eventos e
      JOIN congregacoes c ON e.congregacao_id = c.id
      LEFT JOIN usuarios u ON e.criado_por_usuario_id = u.id
    `;
    
    const valores = [];
    if (mes && ano) {
      query += ` WHERE e.data_inicio <=
      (DATE_TRUNC('month', make_date($2, $1, 1)) + INTERVAL '1 month - 1 day')::date AND e.data_fim >= make_date($2, $1, 1)`;
      valores.push(mes, ano);
    }

    query += ` ORDER BY e.data_inicio ASC, e.horario ASC;`;

    const resultado = await pool.query(query, valores);
    res.json(resultado.rows);
  } catch (erro) {
    console.error("Erro ao buscar eventos:", erro);
    res.status(500).json({ erro: "Erro interno no servidor" });
  }
});

app.get('/eventos/:id', verificarToken, async (req, res) => {
  const { id } = req.params;
  if (!idValido(id)) return res.status(400).json({ erro: 'Evento inválido.' });
  try {
    const resultado = await pool.query(`SELECT e.id, e.data_inicio::text, e.data_fim::text, e.congregacao_id,
      e.protegido_master, e.criado_por_usuario_id, ${colunaProgramacao('evento', 'e.id')}
      FROM eventos e WHERE e.id = $1`, [id]);
    if (!resultado.rowCount) return res.status(404).json({ erro: 'Evento não encontrado.' });
    const { criado_por_usuario_id, congregacao_id, ...evento } = resultado.rows[0];
    const aprovado = req.usuario.status_conta === 'APROVADO';
    const master = aprovado && req.usuario.nivel_acesso === 'MASTER';
    const adminDaCongregacao = aprovado && req.usuario.nivel_acesso === 'ADMIN' &&
      Number(congregacao_id) === Number(req.usuario.congregacao_id);
    return res.json({
      ...evento,
      pode_editar: master || (adminDaCongregacao && !evento.protegido_master),
      pode_proteger: master && String(criado_por_usuario_id) === String(req.usuario.id),
    });
  } catch {
    return res.status(500).json({ erro: 'Não foi possível consultar a programação.' });
  }
});

app.post('/eventos', verificarToken, somenteGestores, async (req, res) => {
  let client;
  let transacaoAberta = false;
  try {
    const { titulo, data_inicio, data_fim, horario, congregacao_id, legenda } = req.body;
    const { id: usuario_id, nivel_acesso, congregacao_id: congregacaoAdmin } = req.usuario;

    const { protegido_master } = req.body;
    if (Object.hasOwn(req.body, 'protegido_master')) {
      if (nivel_acesso !== 'MASTER') return res.status(403).json({ erro: 'Somente o MASTER pode definir a proteção.' });
      if (typeof protegido_master !== 'boolean') return res.status(400).json({ erro: 'Proteção inválida.' });
    }

    const erroValidacao = validarEvento(req.body);
    if (erroValidacao) return res.status(400).json({ erro: erroValidacao });
    if (legenda != null && !textoValido(legenda, 0, 2000)) {
      return res.status(400).json({ erro: 'A legenda deve ter no máximo 2000 caracteres.' });
    }

    const duracao = Number(req.body.duracao_minutos ?? 60);
    if (!Number.isInteger(duracao) || duracao < 15 || duracao > 1440) {
      return res.status(400).json({ erro: 'A duração deve estar entre 15 e 1440 minutos.' });
    }

    const congregacaoFinal = nivel_acesso === 'ADMIN' ? congregacaoAdmin : congregacao_id;
    if (!idValido(congregacaoFinal)) {
      return res.status(400).json({ erro: 'Selecione uma congregação válida.' });
    }

    const eventoNovo = {
      titulo: titulo.trim(), data_inicio, data_fim, horario: horario.slice(0, 5),
      duracao_minutos: duracao, congregacao_id: Number(congregacaoFinal),
    };

    client = await pool.connect();
    await client.query('BEGIN');
    transacaoAberta = true;
    await bloquearPlanejamento(client);
    await bloquearAgendaDaCongregacao(client, [congregacaoFinal]);

    const conflitos = await consultarConflitosPublicados(client, eventoNovo);
    if (conflitos.length > 0 && !(nivel_acesso === 'MASTER' && req.body.confirmar_conflito === true)) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(409).json({
        ...respostaConflitoDireto(conflitos),
        podeConfirmar: nivel_acesso === 'MASTER',
      });
    }

    const resultado = await client.query(`
      INSERT INTO eventos (titulo, data_inicio, data_fim, horario, duracao_minutos, congregacao_id, criado_por_usuario_id, legenda, protegido_master)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *;
    `, [
      eventoNovo.titulo, data_inicio, data_fim, eventoNovo.horario, duracao,
      Number(congregacaoFinal), usuario_id, legenda?.trim() || null, protegido_master ?? false,
    ]);

    await enqueuePush(client, { tipo: 'criado', after: eventoNovo });
    await client.query('COMMIT');
    transacaoAberta = false;
    push?.kick(true);
    res.status(201).json({ mensagem: 'Evento criado com sucesso!', evento: resultado.rows[0] });
  } catch (erro) {
    if (transacaoAberta && client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErro) {
        console.error('Erro ao desfazer criação de evento:', rollbackErro);
      }
    }
    console.error('Erro ao criar evento:', erro);
    res.status(500).json({ erro: 'Erro ao criar evento' });
  } finally {
    client?.release();
  }
});

app.put('/eventos/:id', verificarToken, somenteGestores, async (req, res) => {
  let client;
  let transacaoAberta = false;
  try {
    const eventoId = req.params.id;
    const { titulo, data_inicio, data_fim, congregacao_id, legenda } = req.body;
    let { horario } = req.body;
    let programacao;
    const { nivel_acesso, congregacao_id: congregacaoAdmin } = req.usuario;

    if (!idValido(eventoId)) return res.status(400).json({ erro: 'Evento inválido.' });
    const alterarProtecao = Object.hasOwn(req.body, 'protegido_master');
    const { protegido_master } = req.body;
    if (alterarProtecao) {
      if (nivel_acesso !== 'MASTER') return res.status(403).json({ erro: 'Somente o MASTER pode definir a proteção.' });
      if (typeof protegido_master !== 'boolean') return res.status(400).json({ erro: 'Proteção inválida.' });
    }
    if (Object.hasOwn(req.body, 'programacao')) {
      try {
        programacao = validarProgramacao(data_inicio, data_fim, req.body.programacao, { permitirLacunas: true });
        horario = programacao[0].inicio;
      } catch (erro) {
        if (!(erro instanceof RangeError)) throw erro;
        return res.status(400).json({ erro: erro.message });
      }
    }
    const erroValidacao = validarEvento({ titulo, data_inicio, data_fim, horario });
    if (erroValidacao) return res.status(400).json({ erro: erroValidacao });
    if (legenda != null && !textoValido(legenda, 0, 2000)) {
      return res.status(400).json({ erro: 'A legenda deve ter no máximo 2000 caracteres.' });
    }

    const congregacaoFinal = nivel_acesso === 'MASTER' ? congregacao_id : congregacaoAdmin;
    if (!idValido(congregacaoFinal)) {
      return res.status(400).json({ erro: 'Selecione uma congregação válida.' });
    }

    client = await pool.connect();
    await client.query('BEGIN');
    transacaoAberta = true;
    await bloquearPlanejamento(client);
    await bloquearAgendaDaCongregacao(client, [congregacaoFinal]);

    const eventoRes = await client.query(`SELECT eventos.*, data_inicio::text AS data_inicio, data_fim::text AS data_fim,
      ${colunaProgramacao('evento', 'eventos.id')}
      FROM eventos WHERE id = $1 FOR UPDATE`, [eventoId]);
    if (eventoRes.rowCount === 0) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(404).json({ erro: 'Evento não encontrado.' });
    }

    const eventoAtual = eventoRes.rows[0];
    if ((eventoAtual.protegido_master && nivel_acesso !== 'MASTER') ||
        (alterarProtecao && String(eventoAtual.criado_por_usuario_id) !== String(req.usuario.id))) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      const erro = nivel_acesso === 'MASTER'
        ? 'Somente o MASTER que criou o evento pode definir sua proteção.'
        : 'Este evento é gerenciado exclusivamente pelo MASTER.';
      return res.status(403).json({ erro });
    }
    if (nivel_acesso === 'ADMIN' && Number(eventoAtual.congregacao_id) !== Number(congregacaoAdmin)) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(403).json({ erro: 'Admin só pode editar eventos da sua própria congregação.' });
    }

    if (eventoAtual.programacao?.length && !programacao) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(409).json({ erro: 'Envie a programação completa para editar este evento.' });
    }
    const primeiro = programacao && periodosOcupados({ programacao })[0];
    const duracao = primeiro ? primeiro.termino - primeiro.inicio
      : Number(req.body.duracao_minutos ?? eventoAtual.duracao_minutos ?? 60);
    if (!Number.isInteger(duracao) || duracao < 15 || duracao > 1440) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(400).json({ erro: 'A duração deve estar entre 15 e 1440 minutos.' });
    }

    const eventoEditado = {
      titulo: titulo.trim(), data_inicio, data_fim, horario: horario.slice(0, 5),
      duracao_minutos: duracao, congregacao_id: Number(congregacaoFinal), programacao,
      legenda: legenda?.trim() || null,
    };
    const conflitos = await consultarConflitosPublicados(client, eventoEditado, Number(eventoId));
    if (conflitos.length > 0 && !(nivel_acesso === 'MASTER' && req.body.confirmar_conflito === true)) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(409).json({
        ...respostaConflitoDireto(conflitos),
        podeConfirmar: nivel_acesso === 'MASTER',
      });
    }

    const resultado = await client.query(`
      UPDATE eventos
      SET titulo = $1, data_inicio = $2, data_fim = $3, horario = $4,
          congregacao_id = $5, legenda = $6, duracao_minutos = $7,
          protegido_master = COALESCE($9, protegido_master)
      WHERE id = $8
      RETURNING *;
    `, [
      eventoEditado.titulo, data_inicio, data_fim, eventoEditado.horario,
      Number(congregacaoFinal), legenda?.trim() || null, duracao, eventoId, protegido_master ?? null,
    ]);

    if (programacao) {
      await client.query('DELETE FROM eventos_programacao WHERE evento_id = $1', [eventoId]);
      await gravarProgramacao(client, 'evento', eventoId, programacao);
    }
    await enqueuePush(client, { tipo: 'editado', before: eventoAtual, after: eventoEditado });
    await client.query('COMMIT');
    transacaoAberta = false;
    push?.kick(true);
    res.json({ mensagem: 'Evento atualizado com sucesso!', evento: { ...resultado.rows[0], programacao } });
  } catch (erro) {
    if (transacaoAberta && client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErro) {
        console.error('Erro ao desfazer edição de evento:', rollbackErro);
      }
    }
    console.error('Erro ao atualizar evento:', erro);
    res.status(500).json({ erro: 'Erro ao atualizar evento' });
  } finally {
    client?.release();
  }
});

app.delete('/eventos/:id', verificarToken, somenteGestores, async (req, res) => {
  let client;
  let transacaoAberta = false;
  try {
    const eventoId = req.params.id;
    const { nivel_acesso, congregacao_id: congregacaoAdmin } = req.usuario;

    if (!idValido(eventoId)) return res.status(400).json({ erro: 'Evento inválido.' });

    client = await pool.connect();
    await client.query('BEGIN');
    transacaoAberta = true;
    await bloquearPlanejamento(client);
    const eventoRes = await client.query(`SELECT eventos.*, data_inicio::text AS data_inicio, data_fim::text AS data_fim,
      ${colunaProgramacao('evento', 'eventos.id')} FROM eventos WHERE id = $1 FOR UPDATE`, [eventoId]);
    if (eventoRes.rowCount === 0) {
      return res.status(404).json({ erro: "Evento não encontrado." });
    }
    const evento = eventoRes.rows[0];

    if (nivel_acesso === 'ADMIN' && Number(evento.congregacao_id) !== Number(congregacaoAdmin)) {
      return res.status(403).json({ erro: "Você não tem permissão para excluir eventos de outra congregação." });
    }

    const excluido = await client.query(`DELETE FROM eventos WHERE id = $1 AND
      ($2 = 'MASTER' OR (congregacao_id = $3 AND NOT protegido_master))`,
      [eventoId, nivel_acesso, congregacaoAdmin ?? null]);
    if (!excluido.rowCount) {
      return res.status(403).json({ erro: 'Você não tem permissão para excluir este evento.' });
    }
    await enqueuePush(client, { tipo: 'excluido', before: evento });
    await client.query('COMMIT');
    transacaoAberta = false;
    push?.kick(true);
    res.json({ mensagem: "Evento excluído com sucesso!" });
  } catch (erro) {
    console.error("Erro ao excluir evento:", erro);
    res.status(500).json({ erro: "Erro ao excluir evento" });
  } finally {
    if (transacaoAberta && client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErro) {
        console.error('Erro ao desfazer exclusão de evento:', rollbackErro);
      }
    }
    client?.release();
  }
});

// ========================================================
// === GESTÃO DE USUÁRIOS (MASTER E ADMIN) ===
// ========================================================

app.get('/usuarios', verificarToken, somenteGestores, async (req, res) => {
  try {
    const { nivel_acesso, congregacao_id } = req.usuario;

    if (nivel_acesso === 'MEMBRO') {
      return res.status(403).json({ erro: "Acesso negado." });
    }

    const camposSensiveis = nivel_acesso === 'MASTER' ? ', u.cpf, u.telefone' : '';
    let query = `
      SELECT u.id, u.nome_completo, u.nome_exibicao, u.email, u.nivel_acesso, u.status_conta, u.foto_perfil${camposSensiveis}, c.nome as congregacao, c.id as congregacao_id
      FROM usuarios u
      JOIN congregacoes c ON u.congregacao_id = c.id
    `;

    const valores = [];

    if (nivel_acesso === 'ADMIN') {
      query += ` WHERE u.congregacao_id = $1`;
      valores.push(congregacao_id);
    }

    query += ` ORDER BY CASE WHEN u.status_conta = 'PENDENTE' THEN 1 ELSE 2 END, u.data_cadastro DESC;`;

    const resultado = await pool.query(query, valores);
    res.json(resultado.rows.map(row => perfilParaCliente(row, req.usuario)));
  } catch (erro) {
    console.error("Erro ao buscar usuários:", erro);
    res.status(500).json({ erro: "Erro interno ao buscar usuários." });
  }
});

app.put('/usuarios/:id/status', verificarToken, somenteGestores, async (req, res) => {
  try {
    const { id } = req.params;
    const { status_conta } = req.body;
    const { nivel_acesso, congregacao_id } = req.usuario;

    if (!idValido(id) || !['APROVADO', 'PENDENTE', 'RECUSADO', 'BLOQUEADO'].includes(status_conta)) {
      return res.status(400).json({ erro: 'Status de conta inválido.' });
    }
    if (String(id) === String(req.usuario.id)) {
      return res.status(403).json({ erro: 'Você não pode alterar o próprio status.' });
    }
    // Escopo também no UPDATE para evitar alteração fora da congregação.
    const resultado = await pool.query(`
      UPDATE usuarios SET status_conta = $1 WHERE id = $2
      AND ($3 = 'MASTER' OR (congregacao_id = $4 AND nivel_acesso = 'MEMBRO'))
      RETURNING id, nome_completo, nome_exibicao, email, nivel_acesso, status_conta, congregacao_id;
    `, [status_conta, id, nivel_acesso, congregacao_id]);
    if (!resultado.rowCount) {
      return res.status(404).json({ erro: 'Usuário não encontrado ou fora da sua permissão.' });
    }

    res.json({ mensagem: "Status atualizado com sucesso!", usuario: resultado.rows[0] });
  } catch (erro) {
    if (erro?.code === 'P4100') return res.status(409).json({ erro: 'É necessário manter ao menos um MASTER aprovado.' });
    console.error("Erro ao atualizar status:", erro);
    res.status(500).json({ erro: "Erro ao atualizar status do usuário." });
  }
});

app.put('/usuarios/:id/nivel', verificarToken, somenteMaster, async (req, res) => {
  try {
    const { id } = req.params;
    const { nivel_acesso } = req.body;
    
    if (!idValido(id) || !['MASTER', 'ADMIN', 'MEMBRO'].includes(nivel_acesso)) {
      return res.status(400).json({ erro: 'Nível de acesso inválido.' });
    }
    if (String(id) === String(req.usuario.id)) {
      return res.status(403).json({ erro: 'Você não pode alterar o próprio nível de acesso.' });
    }
    const query = `UPDATE usuarios SET nivel_acesso = $1 WHERE id = $2
      AND ($1 = 'MEMBRO' OR status_conta = 'APROVADO')
      RETURNING id, nome_completo, nome_exibicao, email, nivel_acesso, status_conta, congregacao_id;`;
    const resultado = await pool.query(query, [nivel_acesso, id]);
    if (!resultado.rowCount) return res.status(404).json({ erro: 'Usuário não encontrado.' });
    
    res.json({ mensagem: "Nível de acesso atualizado com sucesso!", usuario: resultado.rows[0] });
  } catch (erro) {
    if (erro?.code === 'P4100') return res.status(409).json({ erro: 'É necessário manter ao menos um MASTER aprovado.' });
    console.error("Erro ao atualizar nível:", erro);
    res.status(500).json({ erro: "Erro ao atualizar nível de acesso." });
  }
});

// Nova Rota: Alterar a congregação vinculada ao usuário (Exclusivo Master)
app.put('/usuarios/:id/congregacao', verificarToken, somenteMaster, async (req, res) => {
  try {
    const { id } = req.params;
    const { congregacao_id } = req.body;
    
    if (!idValido(id) || !idValido(congregacao_id)) {
      return res.status(400).json({ erro: 'Usuário ou congregação inválida.' });
    }
    const congCheck = await pool.query('SELECT id FROM congregacoes WHERE id = $1', [congregacao_id]);
    if (congCheck.rowCount === 0) {
      return res.status(404).json({ erro: "Congregação não encontrada." });
    }

    const query = `UPDATE usuarios SET congregacao_id = $1 WHERE id = $2 RETURNING *;`;
    const alteracao = await pool.query(query, [congregacao_id, id]);
    if (!alteracao.rowCount) return res.status(404).json({ erro: 'Usuário não encontrado.' });
    
    const usuarioAtualizado = await pool.query(`
      SELECT u.id, u.nome_completo, u.nome_exibicao, u.email, u.nivel_acesso, u.status_conta, u.cpf, u.telefone, u.foto_perfil, c.nome as congregacao, c.id as congregacao_id
      FROM usuarios u
      JOIN congregacoes c ON u.congregacao_id = c.id
      WHERE u.id = $1;
    `, [id]);

    res.json({ mensagem: "Congregação do usuário atualizada com sucesso!", usuario: perfilParaCliente(usuarioAtualizado.rows[0], req.usuario) });
  } catch (erro) {
    console.error("Erro ao atualizar congregação:", erro);
    res.status(500).json({ erro: "Erro ao atualizar congregação do usuário." });
  }
});

app.put('/usuarios/perfil', verificarToken, async (req, res) => {
  try {
    const usuario_id = req.usuario.id;
    const { nome_exibicao, bio, foto_perfil } = req.body;

    if (!textoValido(nome_exibicao, 2, 120) ||
        (bio != null && !textoValido(bio, 0, 500)) || (!imagemValida(foto_perfil) && !profileMedia?.links.reserved(foto_perfil))) {
      return res.status(400).json({ erro: 'Nome, biografia ou foto inválidos.' });
    }

    const query = `
      UPDATE usuarios 
      SET nome_exibicao = $1, bio = $2, foto_perfil = $3
      WHERE id = $4
      RETURNING id, nome_completo, nome_exibicao, email, nivel_acesso, status_conta, congregacao_id, foto_perfil, telefone, cpf, bio;
    `;
    const valores = [nome_exibicao.trim(), bio?.trim() || null, foto_perfil || null, usuario_id];
    const resultado = profileMedia ? await profileMedia.updateUser(query, valores, req.usuario) : await pool.query(query, valores);

    res.json({ 
      mensagem: "Perfil atualizado com sucesso!", 
      usuario: perfilParaCliente(resultado.rows[0], req.usuario)
    });
  } catch (erro) {
    if (erroFotoPerfil(erro, res)) return;
    console.error("Erro ao atualizar perfil:", erro);
    res.status(500).json({ erro: "Erro interno ao atualizar perfil." });
  }
});

// O link autoriza apenas uma foto, a um usuário com sessão ainda válida.
// O provedor nunca é exposto ao navegador e fotos não entram no mural público.
app.get('/usuarios/:id/foto', async (req, res) => {
  if (!profileMedia) return res.status(404).json({ erro: 'Foto não encontrada.' });
  if (!idValido(req.params.id) || !profileMedia.links.validate(req.params.id, req.query)) return res.status(403).json({ erro: 'Link de foto inválido ou expirado.' });
  try {
    const picture = await profileMedia.get(req.params.id, req.query);
    if (!picture) return res.status(404).json({ erro: 'Foto não encontrada.' });
    res.set('Content-Type', picture.mime);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('X-Robots-Tag', 'noindex');
    res.set('Cache-Control', 'private, no-store');
    return res.send(picture.bytes);
  } catch (error) {
    if (erroFotoPerfil(error, res)) return;
    return res.status(500).json({ erro: 'Erro ao carregar foto.' });
  }
});

// ========================================================
// === ROTAS DO MURAL DE EVENTOS ===
// ========================================================

// Links temporários assinados permitem que a Web e o Android carreguem fotos
// separadamente do JSON, sem expor o JWT do usuário a componentes de imagem.
// O endpoint legado continua intacto para versões anteriores do aplicativo.
const DURACAO_LINK_IMAGEM_S = 12 * 60 * 60;
const CACHE_IMAGEM_S = 30 * 60;
const assinaturaImagem = (id, expira) =>
  crypto.createHmac('sha256', JWT_SECRET).update(`mural-imagem:${id}:${expira}`).digest('hex');
const criarLinkImagem = id => {
  // Mantém a URL estável dentro da hora para aproveitar o cache dos clientes.
  const expira = (Math.floor(Date.now() / 3_600_000) * 3600) + DURACAO_LINK_IMAGEM_S;
  return `/mural/${id}/imagem?exp=${expira}&sig=${assinaturaImagem(id, expira)}`;
};
const assinaturaImagemValida = (id, expira, assinatura) => {
  if (!idValido(id) || typeof expira !== 'string' || !/^\d{10}$/.test(expira) ||
      typeof assinatura !== 'string' || !/^[a-f0-9]{64}$/.test(assinatura)) return false;
  const agora = Math.floor(Date.now() / 1000);
  const vencimento = Number(expira);
  if (vencimento <= agora || vencimento > agora + DURACAO_LINK_IMAGEM_S) return false;
  const esperado = assinaturaImagem(id, expira);
  return crypto.timingSafeEqual(Buffer.from(assinatura, 'hex'), Buffer.from(esperado, 'hex'));
};

app.post('/mural', verificarToken, somenteGestores, async (req, res) => {
  try {
    const { titulo, descricao, local, tipo_midia, midia, data_inicio, data_fim } = req.body;
    const usuario_id = req.usuario.id;
    const congregacao_id = req.usuario.congregacao_id || null; 

    if (!textoValido(titulo, 1, 120) || !dataValida(data_inicio) || !dataValida(data_fim) ||
        data_inicio > data_fim || (descricao != null && !textoValido(descricao, 0, 2000)) ||
        (local != null && !textoValido(local, 0, 180)) || tipo_midia !== 'imagem' || !midia || !imagemValida(midia)) {
      return res.status(400).json({
        erro: 'Preencha título, período e uma imagem JPEG, PNG ou WebP válida.',
      });
    }

    const query = `
      INSERT INTO mural_eventos (usuario_id, congregacao_id, titulo, descricao, local, tipo_midia, midia, data_inicio, data_fim)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *;
    `;
    const valores = [
      usuario_id,
      congregacao_id,
      titulo.trim(),
      descricao?.trim() || null,
      local?.trim() || null,
      tipo_midia,
      midia,
      data_inicio,
      data_fim,
    ];
    const resultado = muralMedia && IMAGE_RE.test(midia)
      ? await muralMedia.createPost(query, valores)
      : await pool.query(query, valores);

    res.status(201).json({ mensagem: "Post criado com sucesso!", post: resultado.rows[0] });
  } catch (erro) {
    if (erro?.name === 'MediaInputError') {
      return res.status(400).json({ erro: 'Imagem inválida ou formato não permitido.' });
    }
    if (erro?.name === 'MediaStorageError') {
      console.error('Falha no armazenamento da imagem do mural.');
      return res.status(502).json({ erro: 'Não foi possível armazenar a imagem. Tente novamente.' });
    }
    console.error("Erro ao criar post no mural:", erro?.code || erro?.name);
    res.status(500).json({ erro: "Erro interno ao criar publicação." });
  }
});

// A congregação pertence à publicação, mesmo se o autor trocar de congregação.
// A identidade pessoal fica no banco para a gestão do mural.
const vinculosSecretaria = `
  LEFT JOIN usuarios u ON u.id = m.usuario_id
  LEFT JOIN congregacoes c ON c.id = m.congregacao_id`;
const camposSecretaria = `u.nivel_acesso = 'MASTER' AS secretaria_geral,
  c.nome AS nome_congregacao`;
function assinaturaMural(post) {
  if (post.secretaria_geral) return 'Secretaria Geral';
  const nome = post.nome_congregacao?.trim();
  return nome ? `Secretaria ${nome}` : 'Equipe Agenda ADP';
}

app.get('/publico/mural', async (req, res) => {
  try {
    const query = `
      SELECT
        m.id,
        m.titulo,
        m.descricao,
        m.local,
        m.tipo_midia,
        ${camposSecretaria},
        m.data_inicio,
        m.data_fim,
        CASE
          WHEN LEFT(m.midia, 5) = 'data:'
          THEN NULL
          ELSE m.midia
        END AS midia,
        (LEFT(m.midia, 5) = 'data:') AS midia_embutida,
        (
          SELECT COUNT(*)
          FROM mural_curtidas mc
          WHERE mc.post_id = m.id
        ) AS total_curtidas
      FROM mural_eventos m
      ${vinculosSecretaria}
      WHERE m.data_fim >= CURRENT_DATE
      ORDER BY
        m.data_inicio ASC,
        m.criado_em DESC,
        m.id DESC;
    `;

    const resultado = await pool.query(query);

    const posts = resultado.rows.map(post => ({
      id: post.id,
      autor: assinaturaMural(post),
      titulo: post.titulo,
      descricao: post.descricao,
      local: post.local,
      tipo: post.tipo_midia,
      midia: post.midia_embutida
        ? criarLinkImagem(post.id)
        : post.midia,
      totalCurtidas: Number(post.total_curtidas) || 0,
      curtiuPorMim: false,
      dataInicio: post.data_inicio,
      dataFim: post.data_fim,
      comentarios: []
    }));

    res.set('Cache-Control', 'no-store');
    return res.json(posts);

  } catch (erro) {
    console.error('Erro ao consultar mural público:', erro);

    return res.status(500).json({
      erro: 'Não foi possível consultar o mural.'
    });
  }
});

app.get('/mural', verificarToken, async (req, res) => {
  try {
    const usuario_atual_id = req.usuario.id;
    const modoLeve = req.query.midia === 'link';

    // No modo leve o PostgreSQL não devolve Base64 no SELECT.
    // A forma antiga da resposta permanece disponível para clientes instalados.
    const campoMidia = modoLeve
      ? `CASE WHEN LEFT(m.midia, 5) = 'data:' THEN NULL ELSE m.midia END AS midia,
         (LEFT(m.midia, 5) = 'data:') AS midia_embutida`
      : 'm.midia';

    const query = `
      SELECT m.id, m.congregacao_id, m.titulo, m.descricao,
        m.local, m.tipo_midia, m.data_inicio, m.data_fim, ${campoMidia},
        ${camposSecretaria},
        (SELECT COUNT(*) FROM mural_curtidas mc WHERE mc.post_id = m.id) as total_curtidas,
        EXISTS (SELECT 1 FROM mural_curtidas mc WHERE mc.post_id = m.id AND mc.usuario_id = $1) as curtiu_por_mim
      FROM mural_eventos m
      ${vinculosSecretaria}
      WHERE m.data_fim >= CURRENT_DATE
      ORDER BY m.data_inicio ASC, m.criado_em DESC, m.id DESC;
    `;
    const resultado = await pool.query(query, [usuario_atual_id]);

    const posts = resultado.rows.map(post => ({
      id: post.id,
      usuario_id: null,
      congregacao_id: post.congregacao_id,
      autor: assinaturaMural(post),
      autor_foto: null,
      titulo: post.titulo,
      descricao: post.descricao,
      local: post.local,
      tipo: post.tipo_midia,
      midia: modoLeve && post.midia_embutida ? criarLinkImagem(post.id) : post.midia,
      totalCurtidas: parseInt(post.total_curtidas) || 0,
      curtiuPorMim: post.curtiu_por_mim,
      dataInicio: post.data_inicio,
      dataFim: post.data_fim,
      comentarios: []
    }));

    // Evita cache do JSON personalizado com curtidas, usuário e links de imagem.
    res.set('Cache-Control', 'private, no-store');
    res.json(posts);
  } catch (erro) {
    console.error("Erro ao buscar mural:", erro);
    res.status(500).json({ erro: "Erro interno ao buscar o mural." });
  }
});

// A URL só é emitida após uma consulta autenticada ao mural e expira em até 12h.
// Link válido concede leitura apenas da foto específica; nunca dá acesso à sessão.
app.get('/mural/:id/imagem', async (req, res) => {
  const id = req.params.id;
  if (!assinaturaImagemValida(id, req.query.exp, req.query.sig)) {
    return res.status(403).json({ erro: 'Link de imagem inválido ou expirado.' });
  }
  try {
    const resultado = await pool.query(
      'SELECT tipo_midia, midia FROM mural_eventos WHERE id = $1 AND data_fim >= CURRENT_DATE',
      [Number(id)]
    );
    if (!resultado.rowCount) return res.status(404).json({ erro: 'Imagem não encontrada.' });

    const { tipo_midia, midia } = resultado.rows[0];
    if (tipo_midia !== 'imagem' || typeof midia !== 'string') {
      return res.status(404).json({ erro: 'Imagem não encontrada.' });
    }
    const match = IMAGE_RE.exec(midia);
    if (!match || !imagemValida(midia)) {
      return res.status(404).json({ erro: 'Imagem não encontrada.' });
    }
    const mime = `image/${match[1]}`;
    const buffer = Buffer.from(match[2], 'base64');
    res.set('Content-Type', mime);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', `private, max-age=${CACHE_IMAGEM_S}`);
    res.set('Content-Length', String(buffer.byteLength));
    return res.send(buffer);
  } catch (erro) {
    console.error('Erro ao carregar imagem do mural:', erro);
    return res.status(500).json({ erro: 'Erro ao carregar imagem.' });
  }
});

app.delete('/mural/:id', verificarToken, somenteGestores, async (req, res) => {
  try {
    const post_id = req.params.id;
    const { nivel_acesso, congregacao_id } = req.usuario;

    if (!idValido(post_id)) return res.status(400).json({ erro: 'Post inválido.' });

    const postResult = await pool.query('SELECT * FROM mural_eventos WHERE id = $1', [post_id]);
    if (postResult.rowCount === 0) {
      return res.status(404).json({ erro: "Post não encontrado." });
    }
    const post = postResult.rows[0];

    const isMaster = nivel_acesso === 'MASTER';
    const isAdminDaCongregacao = nivel_acesso === 'ADMIN' && post.congregacao_id === congregacao_id;

    if (!isMaster && !isAdminDaCongregacao) {
      return res.status(403).json({ erro: "Você não tem permissão para excluir este post." });
    }

    // Só retorna IDs registrados pelo serviço, nunca derivados de URLs do usuário.
    const mediaId = muralMedia ? await muralMedia.findByPost(post_id) : null;
    await pool.query('DELETE FROM mural_eventos WHERE id = $1', [post_id]);
    if (mediaId) {
      try {
        await muralMedia.cleanupOne(mediaId, { allowRecent: true });
      } catch {
        // O post foi excluído; a FK deixou o asset registrado para limpeza posterior.
        console.error('Imagem do mural pendente de limpeza.');
      }
    }
    res.json({ mensagem: "Post excluído com sucesso!" });
  } catch (erro) {
    console.error("Erro ao excluir post:", erro);
    res.status(500).json({ erro: "Erro interno ao excluir publicação." });
  }
});

// Serializa alternâncias da mesma pessoa no mesmo alvo. O lock é adquirido
// antes da consulta de mutação para que ela veja o estado já confirmado.
async function alternarCurtida(tipo, usuarioId, alvoId) {
  const tabela = tipo === 'post' ? 'mural_curtidas' : 'mural_comentario_curtidas';
  const coluna = tipo === 'post' ? 'post_id' : 'comentario_id';
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`curtida:${tipo}:${usuarioId}:${Number(alvoId)}`]);
    const removida = await client.query(`DELETE FROM ${tabela} WHERE usuario_id = $1 AND ${coluna} = $2`, [usuarioId, alvoId]);
    if (!removida.rowCount) {
      await client.query(`INSERT INTO ${tabela} (usuario_id, ${coluna}) VALUES ($1, $2)`, [usuarioId, alvoId]);
    }
    await client.query('COMMIT');
    return !removida.rowCount;
  } catch (erro) {
    try { await client.query('ROLLBACK'); } catch { /* preserva o erro original */ }
    throw erro;
  } finally {
    client.release();
  }
}

// ========================================================
// INTERESSES PRIVADOS DO MURAL
// ========================================================

app.get('/mural/interesses', verificarToken, verificarAprovacao, async (req, res) => {
  res.set('Cache-Control', 'no-store');

  try {
    const resultado = await pool.query(`
      SELECT i.post_id
      FROM mural_interesses i
      INNER JOIN mural_eventos m ON m.id = i.post_id
      WHERE i.usuario_id = $1
        AND m.data_fim >= CURRENT_DATE
      ORDER BY i.criado_em DESC, i.post_id DESC
    `, [req.usuario.id]);

    return res.json({
      post_ids: resultado.rows.map(row => row.post_id)
    });
  } catch {
    return res.status(500).json({
      erro: 'Não foi possível consultar seus interesses.'
    });
  }
});

app.put('/mural/:id/interesse', verificarToken, verificarAprovacao, async (req, res) => {
  res.set('Cache-Control', 'no-store');

  const postId = req.params.id;

  if (!idValido(postId)) {
    return res.status(400).json({
      erro: 'Identificador de publicação inválido.'
    });
  }

  try {
    const resultado = await pool.query(`
      INSERT INTO mural_interesses (usuario_id, post_id)
      SELECT $1, m.id
      FROM mural_eventos m
      WHERE m.id = $2
        AND m.data_fim >= CURRENT_DATE
      ON CONFLICT (usuario_id, post_id)
      DO UPDATE SET post_id = EXCLUDED.post_id
      RETURNING post_id
    `, [req.usuario.id, Number(postId)]);

    if (!resultado.rowCount) {
      return res.status(404).json({
        erro: 'Publicação inexistente ou encerrada.'
      });
    }

    return res.json({
      post_id: resultado.rows[0].post_id,
      interesse: true
    });
  } catch (erro) {
    if (erro.code === '23503') {
      return res.status(404).json({
        erro: 'Publicação ou conta indisponível.'
      });
    }

    return res.status(500).json({
      erro: 'Não foi possível marcar seu interesse.'
    });
  }
});

app.delete('/mural/:id/interesse', verificarToken, verificarAprovacao, async (req, res) => {
  res.set('Cache-Control', 'no-store');

  const postId = req.params.id;

  if (!idValido(postId)) {
    return res.status(400).json({
      erro: 'Identificador de publicação inválido.'
    });
  }

  try {
    await pool.query(`
      DELETE FROM mural_interesses
      WHERE usuario_id = $1
        AND post_id = $2
    `, [req.usuario.id, Number(postId)]);

    return res.json({
      post_id: Number(postId),
      interesse: false
    });
  } catch {
    return res.status(500).json({
      erro: 'Não foi possível remover seu interesse.'
    });
  }
});


app.post('/mural/:id/curtir', verificarToken, verificarAprovacao, async (req, res) => {
  try {
    const post_id = req.params.id;
    const usuario_id = req.usuario.id;
    if (!idValido(post_id)) return res.status(400).json({ erro: 'Post inválido.' });

    const curtiu = await alternarCurtida('post', usuario_id, post_id);
    return res.json({ curtiu, mensagem: curtiu ? 'Post curtido!' : 'Curtida removida.' });
  } catch (erro) {
    console.error("Erro ao curtir post:", erro);
    if (erro?.code === '23503') return res.status(404).json({ erro: 'Post não encontrado.' });
    res.status(500).json({ erro: "Erro interno ao processar curtida." });
  }
});

app.get('/mural/:id/comentarios', verificarToken, async (req, res) => {
  try {
    const post_id = req.params.id;
    const usuario_atual_id = req.usuario.id;

    if (!idValido(post_id)) return res.status(400).json({ erro: 'Post inválido.' });

    const query = `
      SELECT 
        c.*, 
        COALESCE(u.nome_exibicao, u.nome_completo, 'Conta excluída') as autor,
        u.foto_perfil as autor_foto,
        (SELECT COUNT(*) FROM mural_comentario_curtidas mcc WHERE mcc.comentario_id = c.id) as total_curtidas,
        EXISTS (SELECT 1 FROM mural_comentario_curtidas mcc WHERE mcc.comentario_id = c.id AND mcc.usuario_id = $2) as curtiu_por_mim
      FROM mural_comentarios c
      LEFT JOIN usuarios u ON c.usuario_id = u.id
      WHERE c.post_id = $1
      ORDER BY c.criado_em ASC;
    `;
    const resultado = await pool.query(query, [post_id, usuario_atual_id]);
    res.json(resultado.rows.map(row => autorParaCliente(row, req.usuario)));
  } catch (erro) {
    console.error("Erro ao buscar comentários:", erro);
    res.status(500).json({ erro: "Erro ao carregar comentários." });
  }
});

app.post('/mural/:id/comentarios', verificarToken, verificarAprovacao, async (req, res) => {
  try {
    const post_id = req.params.id;
    const usuario_id = req.usuario.id;
    const { texto, parent_id } = req.body;

    if (!idValido(post_id) || !textoValido(texto, 1, 2000) || (parent_id != null && !idValido(parent_id))) {
      return res.status(400).json({ erro: "O comentário não pode estar vazio." });
    }

    if (parent_id != null) {
      const parent = await pool.query(
        'SELECT id FROM mural_comentarios WHERE id = $1 AND post_id = $2',
        [parent_id, post_id]
      );
      if (!parent.rowCount) {
        return res.status(400).json({ erro: 'O comentário respondido não pertence a esta publicação.' });
      }
    }

    const query = `
      INSERT INTO mural_comentarios (post_id, usuario_id, parent_id, texto)
      VALUES ($1, $2, $3, $4)
      RETURNING *;
    `;
    const resultado = await pool.query(query, [post_id, usuario_id, parent_id || null, texto.trim()]);
    
    const comentarioCriado = await pool.query(`
      SELECT c.*, COALESCE(u.nome_exibicao, u.nome_completo) as autor, u.foto_perfil as autor_foto, 0 as total_curtidas, false as curtiu_por_mim
      FROM mural_comentarios c
      JOIN usuarios u ON c.usuario_id = u.id
      WHERE c.id = $1;
    `, [resultado.rows[0].id]);

    res.status(201).json(autorParaCliente(comentarioCriado.rows[0], req.usuario));
  } catch (erro) {
    console.error("Erro ao criar comentário:", erro);
    if (erro?.code === '23503') return res.status(404).json({ erro: 'Publicação não encontrada.' });
    res.status(500).json({ erro: "Erro ao publicar comentário." });
  }
});

app.post('/comentarios/:id/curtir', verificarToken, verificarAprovacao, async (req, res) => {
  try {
    const comentario_id = req.params.id;
    const usuario_id = req.usuario.id;

    if (!idValido(comentario_id)) return res.status(400).json({ erro: 'Comentário inválido.' });
    const curtiu = await alternarCurtida('comentario', usuario_id, comentario_id);
    return res.json({ curtiu });
  } catch (erro) {
    console.error("Erro ao curtir comentário:", erro);
    if (erro?.code === '23503') return res.status(404).json({ erro: 'Comentário não encontrado.' });
    res.status(500).json({ erro: "Erro ao curtir comentário." });
  }
});

app.delete('/comentarios/:id', verificarToken, verificarAprovacao, async (req, res) => {
  try {
    const comentario_id = req.params.id;
    const { id: usuario_id, nivel_acesso } = req.usuario;

    if (!idValido(comentario_id)) {
      return res.status(400).json({ erro: 'Comentário inválido.' });
    }

    const comentarioRes = await pool.query(
      'SELECT usuario_id FROM mural_comentarios WHERE id = $1',
      [comentario_id]
    );
    if (!comentarioRes.rowCount) {
      return res.status(404).json({ erro: 'Comentário não encontrado.' });
    }

    // O autor exclui o próprio comentário; ADMIN e MASTER moderam todos os comentários.
    // Contas pendentes já são bloqueadas pelo middleware verificarAprovacao.
    const autor = Number(comentarioRes.rows[0].usuario_id) === Number(usuario_id);
    const moderador = nivel_acesso === 'MASTER' || nivel_acesso === 'ADMIN';
    if (!autor && !moderador) {
      return res.status(403).json({ erro: 'Você não tem permissão para excluir este comentário.' });
    }

    // A FK parent_same_post possui ON DELETE CASCADE: respostas descendentes e
    // curtidas relacionadas são removidas pelo PostgreSQL.
    const resultado = await pool.query(
      'DELETE FROM mural_comentarios WHERE id = $1 RETURNING id',
      [comentario_id]
    );
    if (!resultado.rowCount) {
      return res.status(404).json({ erro: 'Comentário não encontrado.' });
    }
    res.json({ mensagem: 'Comentário excluído com sucesso!' });
  } catch (erro) {
    console.error('Erro ao excluir comentário:', erro);
    res.status(500).json({ erro: 'Erro ao excluir comentário.' });
  }
});

app.get('/usuarios/:id/perfil-publico', verificarToken, async (req, res) => {
  try {
    const usuario_alvo_id = req.params.id;
    if (!idValido(usuario_alvo_id)) return res.status(400).json({ erro: 'Usuário inválido.' });
    const query = `
      SELECT id, COALESCE(nome_exibicao, nome_completo) as nome_exibicao, foto_perfil, bio 
      FROM usuarios 
      WHERE id = $1;
    `;
    const resultado = await pool.query(query, [usuario_alvo_id]);
    if (resultado.rowCount === 0) {
      return res.status(404).json({ erro: "Usuário não encontrado." });
    }
    res.json(perfilParaCliente(resultado.rows[0], req.usuario));
  } catch (erro) {
    console.error("Erro ao buscar perfil público:", erro);
    res.status(500).json({ erro: "Erro ao carregar perfil." });
  }
});

// ========================================================
// === ROTAS DE GESTÃO DE DATAS (EXCLUSIVO MASTER) ========
// ========================================================

async function salvarRascunhoComProgramacao(req, res, id = null) {
  const { titulo, data_inicio, data_fim, congregacao_id, legenda, marcador = 'NORMAL' } = req.body;
  if (!idValido(congregacao_id) || !['NORMAL', 'REVISAR', 'CONFLITO'].includes(marcador) ||
      (legenda != null && !textoValido(legenda, 0, 2000))) {
    return res.status(400).json({ erro: 'Confira a congregação, o marcador e as observações.' });
  }
  let programacao;
  try {
    programacao = validarProgramacao(data_inicio, data_fim, req.body.programacao, { permitirLacunas: id !== null });
  } catch (erro) {
    if (!(erro instanceof RangeError)) throw erro;
    return res.status(400).json({ erro: erro.message });
  }
  const horario = programacao[0].inicio;
  const erroValidacao = validarEvento({ titulo, data_inicio, data_fim, horario });
  if (erroValidacao) return res.status(400).json({ erro: erroValidacao });
  const [primeiro] = periodosOcupados({ programacao });
  const duracao = primeiro.termino - primeiro.inicio;
  const masterId = req.usuario.id;
  let client;
  let concluido = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await bloquearPlanejamento(client);
    const atual = id && (await client.query(
      'SELECT id, congregacao_id, legenda FROM gestao_datas_rascunho WHERE id = $1 AND master_id = $2 AND publicado = FALSE FOR UPDATE',
      [id, masterId])).rows[0];
    if (id && !atual) return res.status(404).json({ erro: 'Rascunho não encontrado ou já publicado.' });
    await bloquearAgendaDaCongregacao(client, atual ? [atual.congregacao_id, congregacao_id] : [congregacao_id]);
    const congregacao = (await client.query('SELECT id, nome FROM congregacoes WHERE id = $1', [congregacao_id])).rows[0];
    if (!congregacao) return res.status(404).json({ erro: 'Congregação não encontrada.' });

    const candidatos = await client.query(`
      SELECT 'rascunho' AS origem, r.id, r.titulo, r.marcador, c.nome AS congregacao,
             r.data_inicio::text, r.data_fim::text, r.horario::text, r.duracao_minutos,
             ${colunaProgramacao('rascunho', 'r.id')}
      FROM gestao_datas_rascunho r
      JOIN congregacoes c ON c.id = r.congregacao_id
      WHERE r.master_id = $1 AND NOT r.publicado AND ($4::integer IS NULL OR r.id <> $4)
        AND r.data_inicio <= $3::date + 1 AND r.data_fim >= $2::date - 1
      UNION ALL
      SELECT 'evento', e.id, e.titulo, e.marcador, c.nome,
             e.data_inicio::text, e.data_fim::text, e.horario::text, e.duracao_minutos,
             ${colunaProgramacao('evento', 'e.id')}
      FROM eventos e
      JOIN congregacoes c ON c.id = e.congregacao_id
      WHERE e.data_inicio <= $3::date + 1 AND e.data_fim >= $2::date - 1
      ORDER BY origem, id
    `, [masterId, data_inicio, data_fim, id]);
    const conflitos = candidatos.rows.flatMap(evento => {
      const periodos = sobreposicoes({ programacao }, evento);
      return periodos.length ? [{ ...evento, periodos }] : [];
    });
    const confirmacao = crypto.createHmac('sha256', JWT_SECRET).update(JSON.stringify({
      masterId, id, congregacao_id, programacao, conflitos,
    })).digest('hex');
    if (conflitos.length && req.body.confirmacao_conflitos !== confirmacao) {
      return res.status(409).json({
        codigo: 'CONFLITOS_PROGRAMACAO', confirmacao, conflitos,
        erro: 'Conflito de horários identificado.',
      });
    }
    const marcadores = conflitos.length ? req.body.marcadores_conflitos ?? {} : {};
    if (typeof marcadores !== 'object' || Array.isArray(marcadores) ||
        Object.keys(marcadores).some(chave => !conflitos.some(evento => chave === evento.origem + ':' + evento.id)) ||
        Object.values(marcadores).some(valor => !['NORMAL', 'REVISAR', 'CONFLITO'].includes(valor))) {
      return res.status(400).json({ erro: 'Marcadores de confirmação inválidos.' });
    }
    const parametros = [titulo.trim(), data_inicio, data_fim, horario, duracao, congregacao_id,
      marcador,
      Object.hasOwn(req.body, 'legenda') ? legenda?.trim() || null : atual?.legenda ?? null, masterId];
    const resultado = id
      ? await client.query(`UPDATE gestao_datas_rascunho
          SET titulo = $1, data_inicio = $2, data_fim = $3, horario = $4, duracao_minutos = $5,
              congregacao_id = $6, marcador = $7, legenda = $8
          WHERE master_id = $9 AND id = $10 RETURNING *`, [...parametros, id])
      : await client.query(`INSERT INTO gestao_datas_rascunho
          (titulo, data_inicio, data_fim, horario, duracao_minutos, congregacao_id, marcador, legenda, master_id)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`, parametros);
    const evento = resultado.rows[0];
    if (id) await client.query('DELETE FROM gestao_datas_programacao WHERE rascunho_id = $1', [id]);
    await gravarProgramacao(client, 'rascunho', evento.id, programacao);
    for (const conflito of conflitos) {
      const novoMarcador = marcadores[conflito.origem + ':' + conflito.id];
      if (!novoMarcador || novoMarcador === conflito.marcador) continue;
      const alterado = conflito.origem === 'rascunho'
        ? await client.query('UPDATE gestao_datas_rascunho SET marcador = $1 WHERE id = $2 AND master_id = $3 AND NOT publicado',
          [novoMarcador, conflito.id, masterId])
        : await client.query('UPDATE eventos SET marcador = $1 WHERE id = $2', [novoMarcador, conflito.id]);
      if (alterado.rowCount !== 1) throw new Error('O evento conflitante foi alterado.');
    }
    await client.query('COMMIT');
    concluido = true;
    return res.status(id ? 200 : 201).json({
      evento: { ...evento, congregacao: congregacao.nome, programacao }, marcadores,
    });
  } catch (erro) {
    console.error('Erro ao salvar rascunho com programação:', erro);
    return res.status(500).json({ erro: 'Erro ao salvar atividade.' });
  } finally {
    if (client && !concluido) {
      try { await client.query('ROLLBACK'); } catch (erro) { console.error('Erro ao reverter rascunho:', erro); }
    }
    client?.release();
  }
}

app.get('/gestao-datas', verificarToken, somenteMaster, async (req, res) => {
  try {
    const master_id = req.usuario.id;
    const query = `
      SELECT g.*, c.nome as congregacao, ${colunaProgramacao('rascunho', 'g.id')}
      FROM gestao_datas_rascunho g
      JOIN congregacoes c ON g.congregacao_id = c.id
      WHERE g.master_id = $1 AND g.publicado = FALSE
      ORDER BY g.data_inicio ASC, g.horario ASC;
    `;
    const resultado = await pool.query(query, [master_id]);
    res.json(resultado.rows);
  } catch (erro) {
    console.error("Erro ao buscar rascunhos de gestão de datas:", erro);
    res.status(500).json({ erro: "Erro ao carregar rascunhos." });
  }
});


app.post('/gestao-datas', verificarToken, somenteMaster, async (req, res) => {
  if (Object.hasOwn(req.body ?? {}, 'programacao')) return salvarRascunhoComProgramacao(req, res);
  try {
    const master_id = req.usuario.id;
    const {
      titulo,
      data_inicio,
      data_fim,
      horario,
      duracao_minutos = 60,
      congregacao_id,
      legenda,
      marcador
    } = req.body;

    if (!titulo?.trim() || !data_inicio || !data_fim ||
        !horario || !congregacao_id) {
      return res.status(400).json({
        erro: "Preencha todos os campos obrigatórios."
      });
    }

    if (data_inicio > data_fim) {
      return res.status(400).json({
        erro: "A data final não pode ser anterior à data inicial."
      });
    }

    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(horario)) {
      return res.status(400).json({
        erro: "Horário inválido. Utilize HH:mm."
      });
    }

    const duracao = Number(duracao_minutos);
    if (!Number.isInteger(duracao) || duracao < 15 || duracao > 1440) {
      return res.status(400).json({
        erro: "A duração deve estar entre 15 e 1440 minutos."
      });
    }

    const marcadorPermitido = ['NORMAL', 'REVISAR', 'CONFLITO'];

    if (legenda != null && !textoValido(legenda, 0, 2000)) {
      return res.status(400).json({ erro: 'As observações internas devem ter no máximo 2000 caracteres.' });
    }

    if (marcador && !marcadorPermitido.includes(marcador)) {
      return res.status(400).json({
        erro: "Marcador inválido."
      });
    }

    const congregacao = await pool.query(
      'SELECT id FROM congregacoes WHERE id = $1',
      [congregacao_id]
    );

    if (congregacao.rowCount === 0) {
      return res.status(404).json({
        erro: "Congregação não encontrada."
      });
    }

    // Verifica sobreposição de datas e horários
    // tanto no planejamento quanto na agenda publicada.
    const conflito = await pool.query(`
      SELECT titulo, data_inicio, data_fim, horario, origem
      FROM (
        SELECT
          titulo,
          data_inicio,
          data_fim,
          horario::time AS horario,
          COALESCE(duracao_minutos, 60) AS duracao_minutos,
          'PLANEJAMENTO' AS origem
        FROM gestao_datas_rascunho
        WHERE congregacao_id = $1
          AND publicado = FALSE
          AND data_inicio <= $3
          AND data_fim >= $2

        UNION ALL

        SELECT
          titulo,
          data_inicio,
          data_fim,
          horario,
          COALESCE(duracao_minutos, 60) AS duracao_minutos,
          'AGENDA PUBLICADA' AS origem
        FROM eventos
        WHERE congregacao_id = $1
          AND data_inicio <= $3
          AND data_fim >= $2
      ) AS eventos_conflitantes
      WHERE EXTRACT(EPOCH FROM horario::time) < EXTRACT(EPOCH FROM $4::time) + $5 * 60
        AND EXTRACT(EPOCH FROM horario::time) + duracao_minutos * 60 > EXTRACT(EPOCH FROM $4::time)
      LIMIT 5;
    `, [congregacao_id, data_inicio, data_fim, horario, duracao]);

    const conflitoDetectado = conflito.rowCount > 0;

    let marcadorFinal = marcador || 'NORMAL';

    // Conflito tem prioridade sobre os demais marcadores.
    if (conflitoDetectado) {
      marcadorFinal = 'CONFLITO';
    }

    const resultado = await pool.query(`
      INSERT INTO gestao_datas_rascunho
      (
        master_id,
        titulo,
        data_inicio,
        data_fim,
        horario,
        duracao_minutos,
        congregacao_id,
        legenda,
        marcador
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING *;
    `, [
      master_id,
      titulo.trim(),
      data_inicio,
      data_fim,
      horario,
      duracao,
      congregacao_id,
      legenda || null,
      marcadorFinal
    ]);

    res.status(201).json({
      mensagem: conflitoDetectado
        ? "Evento salvo, mas foi identificado um conflito."
        : "Evento adicionado ao planejamento!",
      conflitoDetectado,
      eventosConflitantes: conflito.rows,
      evento: resultado.rows[0]
    });

  } catch (erro) {
    console.error("Erro ao salvar evento:", erro);
    res.status(500).json({
      erro: "Erro ao salvar evento no planejamento."
    });
  }
});


app.put('/gestao-datas/:id', verificarToken, somenteMaster, async (req, res) => {
  if (Object.hasOwn(req.body ?? {}, 'programacao')) {
    if (!idValido(req.params.id)) return res.status(400).json({ erro: 'Rascunho inválido.' });
    return salvarRascunhoComProgramacao(req, res, req.params.id);
  }
  let client;
  let transacaoAberta = false;
  try {
    const { id } = req.params;
    const { titulo, data_inicio, data_fim, horario, duracao_minutos, congregacao_id, marcador, legenda } = req.body || {};
    const master_id = req.usuario.id;
    if (!idValido(id) || !idValido(congregacao_id)) {
      return res.status(400).json({ erro: 'Evento ou congregação inválidos.' });
    }
    const erroValidacao = validarEvento({ titulo, data_inicio, data_fim, horario });
    if (erroValidacao || !HORA_RE.test(horario)) {
      return res.status(400).json({ erro: erroValidacao || 'Horário inválido. Utilize HH:mm.' });
    }
    const duracao = Number(duracao_minutos);
    if (!Number.isInteger(duracao) || duracao < 15 || duracao > 1440) {
      return res.status(400).json({ erro: 'A duração deve estar entre 15 e 1440 minutos.' });
    }
    if (!['NORMAL', 'REVISAR', 'CONFLITO'].includes(marcador)) {
      return res.status(400).json({ erro: 'Marcador inválido.' });
    }
    if (legenda != null && !textoValido(legenda, 0, 2000)) {
      return res.status(400).json({ erro: 'A descrição deve ter no máximo 2000 caracteres.' });
    }

    client = await pool.connect();
    await client.query('BEGIN');
    transacaoAberta = true;
    await bloquearPlanejamento(client);
    // Mesma ordem de bloqueio da publicação: primeiro o rascunho, depois a congregação.
    const atual = await client.query(
      `SELECT id, congregacao_id, ${colunaProgramacao('rascunho', 'gestao_datas_rascunho.id')}
       FROM gestao_datas_rascunho WHERE id = $1 AND master_id = $2 AND publicado = FALSE FOR UPDATE`,
      [id, master_id]
    );
    if (!atual.rowCount) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(404).json({ erro: 'Rascunho não encontrado ou já publicado.' });
    }
    if (atual.rows[0].programacao?.length) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(409).json({ erro: 'Envie a programação completa para editar esta atividade.' });
    }
    await bloquearAgendaDaCongregacao(client, [atual.rows[0].congregacao_id, congregacao_id]);
    const congregacao = await client.query('SELECT id, nome FROM congregacoes WHERE id = $1', [congregacao_id]);
    if (!congregacao.rowCount) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(404).json({ erro: 'Congregação não encontrada.' });
    }
    const conflitosRascunho = await client.query(`
      SELECT id, titulo FROM gestao_datas_rascunho
      WHERE congregacao_id = $1 AND publicado = FALSE AND id <> $6
        AND data_inicio <= $3::date AND data_fim >= $2::date
        AND EXTRACT(EPOCH FROM horario::time) < EXTRACT(EPOCH FROM $4::time) + $5 * 60
        AND EXTRACT(EPOCH FROM horario::time) + COALESCE(duracao_minutos, 60) * 60 > EXTRACT(EPOCH FROM $4::time)
      LIMIT 5;
    `, [congregacao_id, data_inicio, data_fim, horario, duracao, id]);
    const conflitosPublicados = await consultarConflitosPublicados(client, {
      congregacao_id, data_inicio, data_fim, horario, duracao_minutos: duracao,
    });
    const conflitoDetectado = conflitosRascunho.rowCount > 0 || conflitosPublicados.length > 0;
    const resultado = await client.query(`
      UPDATE gestao_datas_rascunho
      SET titulo = $1, data_inicio = $2, data_fim = $3, horario = $4,
          duracao_minutos = $5, congregacao_id = $6, marcador = $7,
          legenda = CASE WHEN $10::boolean THEN $11::text ELSE legenda END
      WHERE id = $8 AND master_id = $9 AND publicado = FALSE
      RETURNING *;
    `, [titulo.trim(), data_inicio, data_fim, horario, duracao, congregacao_id,
      conflitoDetectado ? 'CONFLITO' : marcador, id, master_id,
      Object.prototype.hasOwnProperty.call(req.body, 'legenda'), legenda?.trim() || null]);
    await client.query('COMMIT');
    transacaoAberta = false;
    return res.json({ conflitoDetectado, evento: { ...resultado.rows[0], congregacao: congregacao.rows[0].nome } });
  } catch (erro) {
    if (transacaoAberta && client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErro) { console.error('Erro no rollback:', rollbackErro); }
    }
    console.error('Erro ao editar rascunho:', erro);
    return res.status(500).json({ erro: 'Não foi possível editar o rascunho.' });
  } finally {
    client?.release();
  }
});

app.put('/gestao-datas/:id/marcador', verificarToken, somenteMaster, async (req, res) => {
  try {
    const { id } = req.params;
    const { marcador } = req.body;
    const master_id = req.usuario.id;

    if (!idValido(id) || !['NORMAL', 'REVISAR', 'CONFLITO'].includes(marcador)) {
      return res.status(400).json({ erro: 'Marcador inválido.' });
    }

    const query = `
      UPDATE gestao_datas_rascunho 
      SET marcador = $1 
      WHERE id = $2 AND master_id = $3 
      RETURNING *;
    `;
    const resultado = await pool.query(query, [marcador, id, master_id]);
    if (resultado.rowCount === 0) {
      return res.status(404).json({ erro: "Evento não encontrado." });
    }

    res.json({ mensagem: "Marcador atualizado com sucesso!", evento: resultado.rows[0] });
  } catch (erro) {
    console.error("Erro ao atualizar marcador:", erro);
    res.status(500).json({ erro: "Erro ao atualizar marcador." });
  }
});

app.delete('/gestao-datas/:id/programacao/:data', verificarToken, somenteMaster, async (req, res) => {
  const { id, data } = req.params;
  if (!idValido(id) || !dataValida(data)) return res.status(400).json({ erro: 'Atividade ou data inválida.' });
  let client;
  let confirmado = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    await bloquearPlanejamento(client);
    const { rows: [rascunho] } = await client.query(`
      SELECT r.id, c.nome AS congregacao, ${colunaProgramacao('rascunho', 'r.id')}
      FROM gestao_datas_rascunho r JOIN congregacoes c ON c.id = r.congregacao_id
      WHERE r.id = $1 AND r.master_id = $2 AND NOT r.publicado FOR UPDATE OF r
    `, [id, req.usuario.id]);
    if (!rascunho?.programacao?.some(dia => dia.data === data)) {
      return res.status(404).json({ erro: 'Dia programado não encontrado neste rascunho.' });
    }
    if (rascunho.programacao.length === 1) {
      return res.status(409).json({ erro: 'Para excluir o último dia, remova a atividade inteira.' });
    }
    const programacao = rascunho.programacao.filter(dia => dia.data !== data);
    const limites = limitesDaProgramacao(programacao);
    await client.query('DELETE FROM gestao_datas_programacao WHERE rascunho_id = $1 AND data = $2', [id, data]);
    const { rows: [evento] } = await client.query(`
      UPDATE gestao_datas_rascunho SET data_inicio = $2, data_fim = $3, horario = $4, duracao_minutos = $5
      WHERE id = $1 RETURNING *
    `, [id, limites.inicio, limites.fim, limites.horario, limites.duracao]);
    await client.query('COMMIT');
    confirmado = true;
    return res.json({ evento: { ...evento, congregacao: rascunho.congregacao, programacao } });
  } catch (erro) {
    console.error('Erro ao excluir dia da programação:', erro);
    return res.status(500).json({ erro: 'Não foi possível excluir este dia.' });
  } finally {
    if (client && !confirmado) {
      try { await client.query('ROLLBACK'); } catch { console.error('Erro ao reverter exclusão de dia.'); }
    }
    client?.release();
  }
});

app.delete('/gestao-datas/:id', verificarToken, somenteMaster, async (req, res) => {
  try {
    const { id } = req.params;
    const master_id = req.usuario.id;

    if (!idValido(id)) return res.status(400).json({ erro: 'Item inválido.' });
    const resultado = await pool.query(
      'DELETE FROM gestao_datas_rascunho WHERE id = $1 AND master_id = $2 RETURNING id',
      [id, master_id]
    );
    if (!resultado.rowCount) return res.status(404).json({ erro: 'Item não encontrado.' });
    res.json({ mensagem: "Item removido do planejamento." });
  } catch (erro) {
    console.error("Erro ao excluir item do planejamento:", erro);
    res.status(500).json({ erro: "Erro ao excluir evento." });
  }
});

app.post('/gestao-datas/publicar', verificarToken, somenteMaster, async (req, res) => {
  let client;
  let transacaoAberta = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transacaoAberta = true;
    await bloquearPlanejamento(client);

    const master_id = req.usuario.id;
    const confirmarConflitos = req.body?.confirmar_conflitos === true;

    // Bloqueia os rascunhos até o fim da publicação para impedir duplicação.
    const rascunhosRes = await client.query(`
      SELECT r.id, r.titulo, r.data_inicio::text AS data_inicio, r.data_fim::text AS data_fim,
             r.horario::text AS horario, r.duracao_minutos, r.congregacao_id,
             r.marcador, c.nome AS congregacao, ${colunaProgramacao('rascunho', 'r.id')}
      FROM gestao_datas_rascunho r
      JOIN congregacoes c ON c.id = r.congregacao_id
      WHERE r.master_id = $1 AND r.publicado = FALSE
      ORDER BY r.id FOR UPDATE OF r;
    `, [master_id]);

    if (rascunhosRes.rowCount === 0) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(400).json({ erro: 'Não há eventos pendentes para publicar.' });
    }

    const rascunhos = rascunhosRes.rows;
    await bloquearAgendaDaCongregacao(client, rascunhos.map(r => r.congregacao_id));

    const inicio = rascunhos.reduce((min, r) => r.data_inicio < min ? r.data_inicio : min, rascunhos[0].data_inicio);
    const fim = rascunhos.reduce((max, r) => r.data_fim > max ? r.data_fim : max, rascunhos[0].data_fim);
    const congregacoes = [...new Set(rascunhos.map(r => Number(r.congregacao_id)))];
    const publicadosRes = await client.query(`
      SELECT e.id, e.titulo, e.data_inicio::text AS data_inicio, e.data_fim::text AS data_fim,
             e.horario::text AS horario, COALESCE(e.duracao_minutos, 60) AS duracao_minutos,
             e.congregacao_id, c.nome AS congregacao, ${colunaProgramacao('evento', 'e.id')}
      FROM eventos e
      JOIN congregacoes c ON c.id = e.congregacao_id
      WHERE e.congregacao_id = ANY($1::integer[])
        AND e.data_inicio <= $3::date + 1 AND e.data_fim >= $2::date - 1;
    `, [congregacoes, inicio, fim]);

    const conflitos = [];
    const idsComConflitos = new Set();

    const detalharConflito = (rascunho, relacionado, origem) => ({
      rascunho_id: rascunho.id,
      titulo: rascunho.titulo,
      data_inicio: rascunho.data_inicio,
      data_fim: rascunho.data_fim,
      horario: rascunho.horario,
      duracao_minutos: rascunho.duracao_minutos || 60,
      congregacao: rascunho.congregacao,
      evento_conflitante: relacionado.titulo,
      evento_conflitante_data_inicio: relacionado.data_inicio,
      evento_conflitante_data_fim: relacionado.data_fim,
      evento_conflitante_horario: relacionado.horario,
      evento_conflitante_duracao_minutos: relacionado.duracao_minutos || 60,
      origem,
    });

    for (const rascunho of rascunhos) {
      for (const publicado of publicadosRes.rows) {
        if (!eventosSobrepostos(rascunho, publicado)) continue;
        idsComConflitos.add(rascunho.id);
        conflitos.push(detalharConflito(rascunho, publicado, 'AGENDA PUBLICADA'));
      }
    }

    // Também valida eventos dentro do mesmo lote, antes de inserir qualquer registro.
    for (let i = 0; i < rascunhos.length; i++) {
      for (let j = i + 1; j < rascunhos.length; j++) {
        const a = rascunhos[i];
        const b = rascunhos[j];
        if (!eventosSobrepostos(a, b)) continue;
        idsComConflitos.add(a.id);
        idsComConflitos.add(b.id);
        conflitos.push(detalharConflito(a, b, 'PLANEJAMENTO'));
      }
    }

    const revisar = rascunhos.filter(r => r.marcador === 'REVISAR').length;
    const marcadosConflito = rascunhos.filter(r => r.marcador === 'CONFLITO').length;
    const resumo = {
      revisar,
      marcadosConflito,
      eventosEmConflito: idsComConflitos.size,
      sobreposicoesEncontradas: conflitos.length,
    };

    // Marcadores são avisos manuais; conflito real é sempre recalculado no servidor.
    if ((revisar > 0 || marcadosConflito > 0 || conflitos.length > 0) && !confirmarConflitos) {
      await client.query('ROLLBACK');
      transacaoAberta = false;
      return res.status(409).json({
        codigo: 'CONFIRMACAO_CONFLITOS_NECESSARIA',
        erro: 'Há eventos com conflito ou pendentes de revisão. O MASTER deve confirmar a publicação.',
        resumo,
        conflitos: conflitos.slice(0, 8),
      });
    }

    for (const rascunho of rascunhos) {
      const publicado = await client.query(`
        INSERT INTO eventos (titulo, data_inicio, data_fim, horario, duracao_minutos, congregacao_id, criado_por_usuario_id, legenda, marcador)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id;
      `, [
        rascunho.titulo,
        rascunho.data_inicio,
        rascunho.data_fim,
        rascunho.horario,
        rascunho.duracao_minutos || 60,
        rascunho.congregacao_id,
        master_id,
        // Observações são privadas do planejamento, inclusive na publicação excepcional.
        null,
        rascunho.marcador,
      ]);
      if (rascunho.programacao?.length) {
        await gravarProgramacao(client, 'evento', publicado.rows[0].id, rascunho.programacao);
      }
    }

    await client.query(
      'UPDATE gestao_datas_rascunho SET publicado = TRUE WHERE master_id = $1 AND id = ANY($2::integer[]) AND publicado = FALSE',
      [master_id, rascunhos.map(r => r.id)]
    );

    await enqueuePush(client, { tipo: 'publicados', eventos: rascunhos });
    await client.query('COMMIT');
    transacaoAberta = false;
    push?.kick(true);
    res.json({
      mensagem: 'Todos os eventos foram publicados com sucesso na Agenda geral!',
      quantidadePublicada: rascunhos.length,
      confirmacaoExcepcional: confirmarConflitos,
    });
  } catch (erro) {
    if (transacaoAberta && client) {
      try { await client.query('ROLLBACK'); } catch (rollbackErro) {
        console.error('Erro ao desfazer publicação:', rollbackErro);
      }
    }
    console.error('Erro na publicação em lote:', erro);
    res.status(500).json({ erro: 'Erro ao publicar eventos na Agenda.' });
  } finally {
    client?.release();
  }
});

app.use((erro, _req, res, next) => {
  if (erro?.type === 'entity.too.large') {
    return res.status(413).json({ erro: 'O conteúdo enviado excede o limite permitido.' });
  }
  if (erro instanceof SyntaxError && 'body' in erro) {
    return res.status(400).json({ erro: 'JSON inválido.' });
  }
  if (erro?.message === 'Origem não permitida pelo CORS.') {
    return res.status(403).json({ erro: erro.message });
  }
  return next(erro);
});

const iniciarServidor = async () => {
  try {
    await pool.query('SELECT 1');

    const PORT = process.env.PORT || 3000;

    const server = app.listen(PORT, () => {
      console.log(`✅ Servidor rodando na porta ${server.address().port}!`);
    });
    if (profileMedia || muralMedia) {
      const limpeza = setInterval(() => { void limparMidiaOrfa(); }, 15 * 60 * 1000);
      limpeza.unref();
      server.once('close', () => clearInterval(limpeza));
    }

  } catch (erro) {
    console.error('❌ Não foi possível conectar ao banco. Execute npm run db:migrate:', erro);
    process.exit(1);
  }
};

iniciarServidor();

