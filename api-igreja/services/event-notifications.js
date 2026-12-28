// Conteúdo público da agenda apenas; nunca inclui legenda, dados de conta ou tokens.
const date = value => String(value).slice(0, 10);
const br = value => date(value).split('-').reverse().join('/');
const hour = value => String(value).slice(0, 5);
const clean = value => String(value ?? '').replace(/\s+/g, ' ').trim();
const limit = (value, size) => {
  const chars = Array.from(value);
  return chars.length <= size ? value : chars.slice(0, size - 1).join('') + '…';
};
const name = event => limit(clean(event.titulo), 120);
const range = event => date(event.data_inicio) === date(event.data_fim)
  ? br(event.data_inicio) : br(event.data_inicio) + ' a ' + br(event.data_fim);
const end = event => {
  const [h, m] = hour(event.horario).split(':').map(Number);
  const total = h * 60 + m + Number(event.duracao_minutos ?? 60);
  return [Math.floor(total / 60) % 24, total % 60].map(n => String(n).padStart(2, '0')).join(':')
    + (total >= 1440 ? ' (dia seguinte)' : '');
};
const dailyEnd = day => hour(day.termino) + (day.termina_no_dia_seguinte ? ' (dia seguinte)' : '');
const daily = event => new Map((event.programacao || []).map(day => [date(day.data), {
  inicio: hour(day.inicio), termino: dailyEnd(day),
}]));
const dailyText = day => day.inicio + '–' + day.termino;
function schedule(event) {
  const days = [...daily(event)].sort(([a], [b]) => a.localeCompare(b));
  if (days.length) {
    return range(event) + '. ' + days.map(([d, p]) => br(d) + ': ' + dailyText(p)).join('; ');
  }
  return range(event) + ', início às ' + hour(event.horario) + ', término às ' + end(event);
}
function changeList(before, after) {
  const changes = [];
  if (range(before) !== range(after)) changes.push('Data: ' + range(before) + ' → ' + range(after));
  const a = daily(before), b = daily(after);
  if (!a.size && !b.size) {
    if (hour(before.horario) !== hour(after.horario)) changes.push('Início: ' + hour(before.horario) + ' → ' + hour(after.horario));
    if (end(before) !== end(after)) changes.push('Término: ' + end(before) + ' → ' + end(after));
  } else {
    // Eventos sem programação explícita repetem o horário em todo o intervalo.
    const onDay = (event, map, day) => map.size ? map.get(day)
      : day >= date(event.data_inicio) && day <= date(event.data_fim)
        ? { inicio: hour(event.horario), termino: end(event) } : undefined;
    // A conversão de programação também pode remover dias que não estavam na lista explícita.
    if (Boolean(a.size) !== Boolean(b.size)) changes.push('Programação diária alterada');
    for (const day of [...new Set([...a.keys(), ...b.keys()])].sort()) {
      const old = onDay(before, a, day), next = onDay(after, b, day);
      if (!old) changes.push(br(day) + ': incluído ' + dailyText(next));
      else if (!next) changes.push(br(day) + ': retirado da programação');
      else {
        const parts = [];
        if (old.inicio !== next.inicio) parts.push('início ' + old.inicio + ' → ' + next.inicio);
        if (old.termino !== next.termino) parts.push('término ' + old.termino + ' → ' + next.termino);
        if (parts.length) changes.push(br(day) + ': ' + parts.join(', '));
      }
    }
  }
  if (clean(before.titulo) !== clean(after.titulo)) changes.push('Título: ' + name(before) + ' → ' + name(after));
  if ((before.legenda ?? '') !== (after.legenda ?? '')) changes.push('Descrição atualizada');
  return changes;
}
function message(id, title, body) {
  return { ids: [Number(id)], title, body: Array.from(body).length > 450 ? limit(body, 428) + ' Confira a Agenda.' : body };
}
function eventNotifications({ tipo, before, after, eventos = [] }) {
  const created = e => message(e.congregacao_id, 'Novo evento', name(e) + ': ' + schedule(e) + '.');
  if (tipo === 'criado') return [created(after)];
  if (tipo === 'excluido') return [message(before.congregacao_id, 'Evento cancelado', name(before) + ' (' + range(before) + ', início às ' + hour(before.horario) + ') foi cancelado.')];
  if (tipo === 'publicados') {
    const groups = new Map();
    for (const e of eventos) {
      const id = Number(e.congregacao_id);
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(e);
    }
    return [...groups].map(([id, group]) => group.length === 1 ? created(group[0])
      : message(id, 'Novos eventos', group.length + ' eventos publicados: ' + group.map(e => name(e) + ' (' + range(e) + ')').join('; ') + '.'));
  }
  if (tipo === 'editado') {
    const changes = changeList(before, after);
    if (Number(before.congregacao_id) !== Number(after.congregacao_id)) {
      return [
        message(before.congregacao_id, 'Evento transferido', name(before) + ' foi transferido para outra congregação e saiu desta agenda.'),
        message(after.congregacao_id, 'Evento transferido', name(after) + ' passou a fazer parte desta agenda. ' + schedule(after) + '.'),
      ];
    }
    if (changes.length) return [message(after.congregacao_id, 'Evento atualizado', name(after) + ': ' + changes.join('; ') + '.')];
  }
  return [];
}
module.exports = { eventNotifications };
