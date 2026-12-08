export type DiaProgramado = {
  data: string;
  inicio: string;
  termino: string;
  termina_no_dia_seguinte: boolean;
};

export function deslocarData(data: string, dias: number) {
  const dia = new Date(data + 'T00:00:00Z');
  dia.setUTCDate(dia.getUTCDate() + dias);
  return dia.toISOString().slice(0, 10);
}

export function ajustarProgramacao(inicio: string, fim: string, dias: DiaProgramado[], padrao: Omit<DiaProgramado, 'data'>, diasExcluidos?: ReadonlySet<string>) {
  const existentes = new Map(dias.map(dia => [dia.data, dia]));
  const resultado: DiaProgramado[] = [];
  for (let data = inicio; data <= fim; data = deslocarData(data, 1)) {
    const existente = existentes.get(data);
    if (existente || !diasExcluidos?.has(data)) resultado.push(existente ?? { ...padrao, data });
    if (data === fim) break;
  }
  return resultado;
}

export function diasSemProgramacao(inicio: string, fim: string, dias: DiaProgramado[]) {
  const existentes = new Set(dias.map(dia => dia.data));
  const ausentes = new Set<string>();
  for (let data = inicio; data && data <= fim; data = deslocarData(data, 1)) {
    if (!existentes.has(data)) ausentes.add(data);
    if (data === fim) break;
  }
  return ausentes;
}

export function minutosDoDia(hora: string) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) return NaN;
  const [h, m] = hora.split(':').map(Number);
  return h * 60 + m;
}

export function duracaoProgramada(dia: DiaProgramado) {
  return minutosDoDia(dia.termino) - minutosDoDia(dia.inicio) + (dia.termina_no_dia_seguinte ? 1440 : 0);
}

export function trechosNoDia(programacao: DiaProgramado[], data: string) {
  const anterior = deslocarData(data, -1);
  return programacao.flatMap((dia) => {
    if (dia.data === data) {
      const duracao = dia.termina_no_dia_seguinte ? 1440 - minutosDoDia(dia.inicio) : duracaoProgramada(dia);
      return [{ dataOrigem: dia.data, horario: dia.inicio, duracao }];
    }
    if (dia.data === anterior && dia.termina_no_dia_seguinte && dia.termino !== '00:00') {
      return [{ dataOrigem: dia.data, horario: '00:00', duracao: minutosDoDia(dia.termino) }];
    }
    return [];
  });
}

export function rotuloDiaProgramado(data: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC',
  }).format(new Date(data + 'T00:00:00Z'));
}
