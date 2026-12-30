/**
 * Motor de sinais (dez/2026, pedido do usuário; mesmo padrão do HUB de outro projeto: webhook assíncrono com callback).
 *
 *   HUB (outra planilha) --sinal "relatório pronto"--> cada satélite (satelites/comum/SinalSatelite.gs)
 *   satélite gera o pacote --sinal "satélite atualizado"--> esta central (doPost abaixo)
 *   todos os satélites de SINAIS.SATELITES avisaram (e os pacotes estão em dia) --> a central inicia a cadeia completa.
 *
 * O satélite manda { acao: 'sateliteAtualizado', satelite: <SATELITE.id>, segredo, ok, msg, pacotes: [{ id, versao, linhas }] }.
 * O doPost só confere o segredo, guarda o sinal (uma propriedade por satélite: SINAL_SAT_<id>) e agenda a conferência
 * (conferirSinaisSatelites, ~1 min, gatilho de uso único vigiado pelo vigia da manutenção); responde na hora.
 *
 * Conferência (conferirSinais_): vale o sinal com ok, recebido depois da última partida pelos sinais (SINAIS_PARTIDA) e
 * há menos de VALIDADE_H horas. Falta algum: espera. Todos: confere a descrição de cada pacote (situacaoSatelite_,
 * gs/Satelites); algum não em dia (o relatório mudou de novo) ou a cadeia em andamento: fica pendente (SINAIS_ESTADO) e
 * a manutenção de 10 min (manterSinais_) agenda outra conferência; a cadeia que termina também (aoTerminarCadeiaSinais_).
 * Cadeia em andamento que começou DEPOIS de todos os sinais já usa os pacotes novos: conta como a partida.
 * Senão: grava a partida e chama executarCadeiaCompleta('sinal').
 *
 * Segurança: o segredo (SINAL_SEGREDO) fica só nas Propriedades do script da central e de cada satélite (nunca no
 * repositório); pedido sem ele é recusado. O App da Web da central atende o doPost na mesma implantação do painel
 * (reimplantar com "Nova versão" depois de copiar este arquivo).
 * Acionador de tempo de executarCadeiaCompleta, se existir, continua valendo (reserva para o dia em que um relatório
 * não chegar): não mexe nos sinais.
 */

const SINAIS = {
  ATIVO: true, // false = guarda os sinais mas não inicia a cadeia
  // id do satélite (SATELITE.id do ConfigSatelite) -> nome e pacotes que ele grava (ids de SATELITES, gs/Satelites)
  SATELITES: {
    anymarket: { nome: 'Satélite Anymarket', pacotes: ['anymarket'] },
    protocolos: { nome: 'Satélite Protocolos', pacotes: ['protocolos'] },
    correiosAssistencia: { nome: 'Satélite Correios e assistência', pacotes: ['correios', 'ordemServico', 'listaMspc'] }
  },
  VALIDADE_H: 20,                 // sinal mais velho que isso não conta (ex.: de ontem, sem o dos outros)
  PROP_SEGREDO: 'SINAL_SEGREDO',  // o mesmo texto nas Propriedades do script de cada satélite
  PROP_SINAL: 'SINAL_SAT_',       // + id: { em, ok, msg, pacotes }
  PROP_PARTIDA: 'SINAIS_PARTIDA', // { em, msg }: última cadeia iniciada pelos sinais (ou que contou como tal)
  PROP_ESTADO: 'SINAIS_ESTADO',   // { em, pendente, msg }: resultado da última conferência
  FUNCAO: 'conferirSinaisSatelites',
  ESPERA_MS: 1000,
  MAX_CORPO: 20000
};

/* ---------- Recepção (App da Web) ---------- */

function doPost(e) {
  let r;
  try {
    r = receberSinal_(e);
  } catch (err) {
    r = { status: 'Erro na recepção: ' + mensagemErro_(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

function receberSinal_(e) {
  const corpo = e && e.postData ? String(e.postData.contents || '') : '';
  if (!corpo || corpo.length > SINAIS.MAX_CORPO) return { status: 'Pedido vazio ou grande demais.' };
  let d;
  try { d = JSON.parse(corpo); } catch (err) { return { status: 'JSON inválido.' }; }
  if (!d || d.acao !== 'sateliteAtualizado') return { status: 'Ação não reconhecida' };

  const props = PropertiesService.getScriptProperties();
  const segredo = props.getProperty(SINAIS.PROP_SEGREDO);
  if (!segredo) return { status: 'Recusado: a central ainda não tem o SINAL_SEGREDO nas Propriedades do script.' };
  if (String(d.segredo || '') !== segredo) {
    console.warn('Sinal recusado: segredo diferente do SINAL_SEGREDO da central.');
    return { status: 'Recusado: segredo diferente do da central.' };
  }
  const id = String(d.satelite || '');
  const cfg = SINAIS.SATELITES[id];
  if (!cfg) return { status: 'Recusado: satélite desconhecido (' + id.slice(0, 60) + '); confira SINAIS.SATELITES (gs/Sinais).' };

  const pacotes = (Array.isArray(d.pacotes) ? d.pacotes : []).slice(0, 10).map(function (p) {
    return { id: String(p && p.id || '').slice(0, 60), versao: String(p && p.versao || '').slice(0, 30), linhas: Number(p && p.linhas) || 0 };
  });
  const sinal = { em: Date.now(), ok: d.ok !== false, msg: String(d.msg || '').slice(0, 500), pacotes: pacotes };
  props.setProperty(SINAIS.PROP_SINAL + id, JSON.stringify(sinal)); // uma propriedade por satélite: sinais simultâneos não se perdem
  console.log('Sinal do ' + cfg.nome + ' (' + (sinal.ok ? 'ok' : 'com erro') + '): ' + sinal.msg);
  if (!SINAIS.ATIVO) return { status: 'Recebido (sinais desligados na central: a cadeia não é iniciada).' };

  const lock = LockService.getUserLock(); // separada da trava do script (o tracking a segura por minutos)
  if (lock.tryLock(5000)) {
    try { agendarGatilho_(SINAIS.FUNCAO, SINAIS.ESPERA_MS); } finally { lock.releaseLock(); }
  } else {
    marcarSinaisPendentes_('Sinal do ' + cfg.nome + ' recebido; conferência na próxima manutenção.');
  }
  return { status: 'Recebido com sucesso. A central confere os satélites em ~1 min.' };
}

/* ---------- Conferência e partida da cadeia ---------- */

// Gatilho de uso único (agendado pelo doPost, pela manutenção ou pelo fim da cadeia)
function conferirSinaisSatelites(e) {
  removerGatilhos_(SINAIS.FUNCAO, e && e.triggerUid);
  const lock = LockService.getUserLock();
  if (!lock.tryLock(30000)) { // outra conferência (ou um doPost) em andamento
    agendarGatilho_(SINAIS.FUNCAO, 60000);
    return;
  }
  try {
    console.log(conferirSinais_().msg);
  } finally {
    lock.releaseLock();
  }
}

function lerJsonSinal_(prop) {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(prop) || 'null'); } catch (e) { return null; }
}

// Sinal de cada satélite e se ele vale para a próxima partida
function sinaisAtuais_() {
  const partida = lerJsonSinal_(SINAIS.PROP_PARTIDA) || {};
  const desde = Number(partida.em || 0);
  const limite = Date.now() - SINAIS.VALIDADE_H * 3600000;
  return {
    partida: partida,
    lista: Object.keys(SINAIS.SATELITES).map(function (id) {
      const s = lerJsonSinal_(SINAIS.PROP_SINAL + id);
      const novo = !!(s && s.em > desde);
      // usado: sinal que entrou na última partida (até VALIDADE_H antes dela), enquanto a partida tiver menos de VALIDADE_H
      const usado = !!(s && s.ok && !novo && desde && desde - s.em <= SINAIS.VALIDADE_H * 3600000 && desde >= limite);
      return { id: id, nome: SINAIS.SATELITES[id].nome, sinal: s, novo: novo, usado: usado,
        valido: !!(s && s.ok && novo && s.em >= limite), vencido: !!(s && s.ok && novo && s.em < limite) };
    })
  };
}

function gravarEstadoSinais_(pendente, msg) {
  try {
    PropertiesService.getScriptProperties().setProperty(SINAIS.PROP_ESTADO, JSON.stringify({ em: Date.now(), pendente: !!pendente, msg: String(msg).slice(0, 2000) }));
  } catch (e) { /* só diagnóstico */ }
  return { pendente: !!pendente, msg: msg };
}

function marcarSinaisPendentes_(msg) { return gravarEstadoSinais_(true, msg); }

/** Devolve { pendente, iniciou, msg }. */
function conferirSinais_() {
  if (!SINAIS.ATIVO) return gravarEstadoSinais_(false, 'Sinais desligados (SINAIS.ATIVO = false).');
  const a = sinaisAtuais_();
  const faltam = a.lista.filter(function (x) { return !x.valido; });
  if (faltam.length) {
    return gravarEstadoSinais_(false, 'Aguardando o sinal de: ' + faltam.map(function (x) {
      return x.nome + (x.sinal && x.novo && !x.sinal.ok ? ' (avisou com erro: ' + x.sinal.msg + ')' : x.vencido ? ' (sinal com mais de ' + SINAIS.VALIDADE_H + ' h)' : '');
    }).join(', ') + '.');
  }

  // todos avisaram: os pacotes precisam estar em dia (o relatório pode ter mudado de novo depois do sinal)
  try { CacheService.getScriptCache().remove(SATELITES_PAINEL.CACHE); } catch (e) { /* o painel relê em até 10 min */ }
  const atrasados = [];
  a.lista.forEach(function (x) {
    SINAIS.SATELITES[x.id].pacotes.forEach(function (pid) {
      if (!SATELITES[pid] || SATELITES[pid].fonte !== 'satelite') return; // desligado: a central lê o relatório
      const s = situacaoSatelite_(pid);
      if (s.estado !== 'ok') atrasados.push(s.nome + ' (' + s.titulo + ')');
    });
  });
  if (atrasados.length) {
    return marcarSinaisPendentes_('Todos os satélites avisaram, mas ainda não em dia: ' + atrasados.join('; ') + '. A central confere de novo na manutenção (10 min).');
  }

  const maisNovo = Math.max.apply(null, a.lista.map(function (x) { return x.sinal.em; }));
  const c = lerStatus_('cadeia');
  const todos = {};
  PROCESSOS_PAINEL.forEach(function (p) { todos[p] = lerStatus_(p); });
  if (c.estado === 'executando' && processoVivo_('cadeia', c, nomesGatilhos_(), todos)) {
    if (Number(c.inicio || 0) > maisNovo) { // começou depois de todos os sinais: já usa os pacotes novos
      gravarPartidaSinais_(Number(c.inicio), 'cadeia em andamento iniciada depois dos sinais');
      return gravarEstadoSinais_(false, 'Todos os satélites avisaram; a cadeia em andamento (iniciada em ' + quandoSinal_(c.inicio) + ') já usa os pacotes novos.');
    }
    return marcarSinaisPendentes_('Todos os satélites avisaram e estão em dia; há uma cadeia em andamento (etapa ' + c.etapa + '): a nova começa quando ela terminar.');
  }

  const anterior = a.partida;
  const agora = Date.now(); // a cadeia importa os protocolos nesta mesma execução (minutos): vale a hora da partida
  gravarPartidaSinais_(agora, 'sinais de ' + a.lista.map(function (x) { return x.nome + ' ' + quandoSinal_(x.sinal.em); }).join(', '));
  const msg = executarCadeiaCompleta('sinal');
  if (/^Já existe uma cadeia/.test(msg)) { // corrida com outra partida: desfaz e espera
    PropertiesService.getScriptProperties().setProperty(SINAIS.PROP_PARTIDA, JSON.stringify(anterior || {}));
    return marcarSinaisPendentes_('Todos os satélites avisaram; ' + msg + ' A nova começa quando ela terminar.');
  }
  const r = gravarEstadoSinais_(false, 'Todos os satélites avisaram e estão em dia: cadeia iniciada em ' + quandoSinal_(agora) + '. ' + msg);
  r.iniciou = true;
  return r;
}

function gravarPartidaSinais_(em, msg) {
  PropertiesService.getScriptProperties().setProperty(SINAIS.PROP_PARTIDA, JSON.stringify({ em: em, msg: String(msg).slice(0, 1000) }));
}

function quandoSinal_(ms) {
  return Utilities.formatDate(new Date(Number(ms)), Session.getScriptTimeZone(), 'dd/MM HH:mm');
}

/* ---------- Ganchos (manutenção, fim da cadeia) ---------- */

// manterPainelDados (10 min): conferência pendente (pacote ainda não em dia, cadeia em andamento) -> agenda outra
function manterSinais_() {
  const est = lerJsonSinal_(SINAIS.PROP_ESTADO);
  if (!est || !est.pendente) return;
  if (nomesGatilhos_().indexOf(SINAIS.FUNCAO) >= 0) return; // já na fila (atraso: o vigia executa)
  agendarGatilho_(SINAIS.FUNCAO, SINAIS.ESPERA_MS);
}

// Fim da cadeia (avancarCadeia_): havia sinais esperando a cadeia terminar -> confere em ~1 min
function aoTerminarCadeiaSinais_() {
  try { manterSinais_(); } catch (e) { console.warn('Sinais (fim da cadeia): ' + mensagemErro_(e)); }
}

/* ---------- Painel e diagnóstico ---------- */

// statusExecucoes().sinais: um item por satélite esperado + a última conferência e a última partida
function lerSinaisPainel_() {
  const a = sinaisAtuais_();
  const est = lerJsonSinal_(SINAIS.PROP_ESTADO) || {};
  const configurado = !!PropertiesService.getScriptProperties().getProperty(SINAIS.PROP_SEGREDO);
  return {
    ativo: SINAIS.ATIVO,
    configurado: configurado,
    lista: a.lista.map(function (x) {
      const s = x.sinal;
      let estado = '', texto = 'Aguardando o sinal' + (a.partida.em ? ' (depois da partida de ' + quandoSinal_(a.partida.em) + ')' : '') + '.';
      if (x.valido) { estado = 'ok'; texto = 'Sinal recebido em ' + quandoSinal_(s.em) + (s.msg ? ': ' + s.msg : '.'); }
      else if (x.usado) { estado = 'ok'; texto = 'Sinal de ' + quandoSinal_(s.em) + ' usado na cadeia iniciada em ' + quandoSinal_(a.partida.em) + '. O próximo sinal conta para a próxima cadeia.'; }
      else if (s && x.novo && !s.ok) { estado = 'erro'; texto = 'Avisou com erro em ' + quandoSinal_(s.em) + ': ' + s.msg; }
      else if (x.vencido) { estado = 'alerta'; texto = 'Sinal de ' + quandoSinal_(s.em) + ' com mais de ' + SINAIS.VALIDADE_H + ' h: não conta.'; }
      return { id: x.id, nome: x.nome, estado: estado, texto: texto, ultimoTexto: s ? 'Último sinal: ' + quandoSinal_(s.em) + '.' : 'Nenhum sinal recebido ainda.' };
    }),
    partidaTexto: a.partida.em ? quandoSinal_(a.partida.em) : '',
    partidaMsg: a.partida.msg || '',
    conferidoTexto: est.em ? quandoSinal_(est.em) : '',
    pendente: !!est.pendente,
    msg: est.msg || ''
  };
}

// Menu "Conferir satélites" (gs/Satelites) e editor
function resumoSinais_() {
  const r = lerSinaisPainel_();
  return ['Sinais' + (r.ativo ? '' : ' (desligados)') + (r.configurado ? '' : ' — falta SINAL_SEGREDO nas Propriedades do script') + ':']
    .concat(r.lista.map(function (s) { return s.nome + ': ' + s.texto; }))
    .concat([r.msg ? 'Última conferência (' + r.conferidoTexto + '): ' + r.msg : 'Nenhuma conferência ainda.',
      r.partidaTexto ? 'Última cadeia pelos sinais: ' + r.partidaTexto + '.' : 'Nenhuma cadeia iniciada pelos sinais ainda.'])
    .join(' ');
}

function situacaoSinais() {
  const msg = resumoSinais_();
  console.log(msg);
  return msg;
}
