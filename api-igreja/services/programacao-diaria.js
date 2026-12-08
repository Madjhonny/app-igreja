const MINUTOS_DIA = 1440;
const MS_DIA = 86_400_000;

function diaCivil(data) {
  if (typeof data !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(data)) return NaN;
  const instante = Date.parse(data + 'T00:00:00Z');
  if (!Number.isFinite(instante) || new Date(instante).toISOString().slice(0, 10) !== data) return NaN;
  return instante / MS_DIA;
}

function minutos(hora) {
  if (typeof hora !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) return NaN;
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

function validarProgramacao(dataInicio, dataFim, programacao, { permitirLacunas = false } = {}) {
  const primeiroDia = diaCivil(dataInicio);
  const ultimoDia = diaCivil(dataFim);
  if (!Number.isFinite(primeiroDia) || !Number.isFinite(ultimoDia) || ultimoDia < primeiroDia) {
    throw new RangeError('Informe um intervalo de datas válido.');
  }
  if (!Array.isArray(programacao) || !programacao.length ||
      (!permitirLacunas && programacao.length !== ultimoDia - primeiroDia + 1)) {
    throw new RangeError('Informe os horários de todos os dias do intervalo.');
  }
  const dias = new Set();
  return programacao.map(periodo => {
    const dia = diaCivil(periodo?.data);
    if (!Number.isFinite(dia) || dia < primeiroDia || dia > ultimoDia || dias.has(dia)) {
      throw new RangeError('Cada dia do evento deve aparecer uma única vez na programação.');
    }
    dias.add(dia);
    const inicio = minutos(periodo.inicio);
    const termino = minutos(periodo.termino);
    const noturno = periodo.termina_no_dia_seguinte ?? false;
    const duracao = termino - inicio + (noturno ? MINUTOS_DIA : 0);
    if (typeof noturno !== 'boolean' || !Number.isFinite(duracao) || duracao < 15 || duracao >= MINUTOS_DIA) {
      throw new RangeError(`Informe horários válidos para ${periodo.data}, com duração mínima de 15 minutos.`);
    }
    if (noturno && dia === ultimoDia) {
      throw new RangeError('Estenda o intervalo para incluir o dia seguinte ao término da atividade.');
    }
    return {
      data: periodo.data,
      inicio: periodo.inicio,
      termino: periodo.termino,
      termina_no_dia_seguinte: noturno,
    };
  }).sort((a, b) => a.data.localeCompare(b.data));
}

function limitesDaProgramacao(programacao) {
  const primeiro = programacao[0];
  const ultimo = programacao.at(-1);
  const [periodo] = periodosOcupados({ programacao: [primeiro] });
  const diaFinal = diaCivil(ultimo.data) + Number(ultimo.termina_no_dia_seguinte);
  return {
    inicio: primeiro.data,
    fim: new Date(diaFinal * MS_DIA).toISOString().slice(0, 10),
    horario: primeiro.inicio,
    duracao: periodo.termino - periodo.inicio,
  };
}

function periodosOcupados(evento) {
  if (evento.programacao?.length) {
    return evento.programacao.map(p => {
      const dia = diaCivil(p.data) * MINUTOS_DIA;
      return {
        inicio: dia + minutos(p.inicio.slice(0, 5)),
        termino: dia + minutos(p.termino.slice(0, 5)) + (p.termina_no_dia_seguinte ? MINUTOS_DIA : 0),
      };
    });
  }
  const inicio = minutos(evento.horario?.slice(0, 5));
  const primeiroDia = diaCivil(evento.data_inicio);
  const ultimoDia = diaCivil(evento.data_fim || evento.data_inicio);
  if (!Number.isFinite(inicio) || !Number.isFinite(primeiroDia) || !Number.isFinite(ultimoDia)) return [];
  const periodos = [];
  for (let dia = primeiroDia; dia <= ultimoDia; dia += 1) {
    const inicioAbsoluto = dia * MINUTOS_DIA + inicio;
    periodos.push({ inicio: inicioAbsoluto, termino: inicioAbsoluto + Number(evento.duracao_minutos ?? 60) });
  }
  return periodos;
}

function sobreposicoes(primeiro, segundo) {
  const intervalos = [];
  const outros = periodosOcupados(segundo).sort((a, b) => a.inicio - b.inicio);
  let primeiroPossivel = 0;
  for (const a of periodosOcupados(primeiro).sort((a, b) => a.inicio - b.inicio)) {
    while (outros[primeiroPossivel]?.termino <= a.inicio) primeiroPossivel++;
    for (let i = primeiroPossivel; i < outros.length && outros[i].inicio < a.termino; i++) {
      const b = outros[i];
      const inicio = Math.max(a.inicio, b.inicio);
      const termino = Math.min(a.termino, b.termino);
      if (inicio < termino) intervalos.push({ inicio, termino, duracao_minutos: termino - inicio });
    }
  }
  return intervalos.sort((a, b) => a.inicio - b.inicio);
}

const tabelas = {
  rascunho: ['gestao_datas_programacao', 'rascunho_id'],
  evento: ['eventos_programacao', 'evento_id'],
};

function colunaProgramacao(tipo, id) {
  const [tabela, chave] = tabelas[tipo];
  return `(SELECT jsonb_agg(jsonb_build_object(
    'data', p.data::text, 'inicio', left(p.inicio::text, 5),
    'termino', left(p.termino::text, 5),
    'termina_no_dia_seguinte', p.termina_no_dia_seguinte
  ) ORDER BY p.data) FROM ${tabela} p WHERE p.${chave} = ${id}) AS programacao`;
}

async function gravarProgramacao(client, tipo, id, programacao) {
  const [tabela, chave] = tabelas[tipo];
  await client.query(`INSERT INTO ${tabela} (${chave}, data, inicio, termino, termina_no_dia_seguinte)
    SELECT $1, data, inicio, termino, termina_no_dia_seguinte
    FROM jsonb_to_recordset($2::jsonb)
      AS periodo(data date, inicio time, termino time, termina_no_dia_seguinte boolean)`,
  [id, JSON.stringify(programacao)]);
}

module.exports = { validarProgramacao, limitesDaProgramacao, periodosOcupados, sobreposicoes, colunaProgramacao, gravarProgramacao };
