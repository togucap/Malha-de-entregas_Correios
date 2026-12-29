/**
 * Registro do estado de cada processo para o painel de execuções (vista "Cruzamentos" do painel).
 * Cada processo grava o seu estado numa Propriedade do script (PAINEL_STATUS_<processo>, JSON);
 * o painel lê tudo por statusExecucoes() (ver Cadeia.gs para a cadeia e as ações do painel).
 *
 * Estados (cor da luz no painel):
 *   ''          sem registro (apagada)
 *   agendado    na fila, começa em ~1 min (azul)
 *   executando  rodando agora (laranja pulsando)
 *   aguardando  ciclo em andamento, esperando a continuação automática (laranja)
 *   ok          concluído (verde)
 *   alerta      concluído ou continuando com problema parcial (violeta)
 *   erro        parou com erro (vermelho)
 *   parado      cancelado pelo menu (apagada)
 * Horários em milissegundos (Date.now()); o painel formata.
 */

const STATUS_PREFIXO = 'PAINEL_STATUS_';
// resposta de quem não conseguiu o lock (outra execução em andamento); comparada pela cadeia
const MSG_OCUPADO = 'Há outra execução em andamento (atualização, relatórios ou importação). Tente novamente em alguns minutos.';
const PROCESSOS_PAINEL = ['cadeia', 'importacao', 'cruzamentos', 'tracking', 'json', 'trackingIn']; // trackingIn: IN, fora da cadeia (dez/2026)
const STATUS_MSG_MAX = 1500;            // tamanho máximo da mensagem guardada (limite das Propriedades: 9 KB por valor)
const STATUS_INTERVALO_PROGRESSO = 5000; // no máximo uma gravação de progresso a cada 5 s

function lerStatus_(processo) {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty(STATUS_PREFIXO + processo) || '{}') || {};
  } catch (e) {
    return {};
  }
}

// Mescla `mudancas` no estado atual do processo e grava; devolve o estado gravado.
// Falha ao gravar (cota das Propriedades) não interrompe o processo.
function gravarStatus_(processo, mudancas) {
  const s = lerStatus_(processo);
  Object.keys(mudancas).forEach(function (k) { s[k] = mudancas[k]; });
  if (typeof s.mensagem === 'string' && s.mensagem.length > STATUS_MSG_MAX) s.mensagem = s.mensagem.slice(0, STATUS_MSG_MAX) + '…';
  s.atualizadoEm = Date.now();
  try {
    PropertiesService.getScriptProperties().setProperty(STATUS_PREFIXO + processo, JSON.stringify(s));
  } catch (e) {
    console.warn('Status do painel não gravado (' + processo + '): ' + (e && e.message ? e.message : e));
  }
  return s;
}

const ESTADOS_ATIVOS = ['agendado', 'executando', 'aguardando'];
const SEM_SINAL_MS = 12 * 60 * 1000; // ativo sem gravar nada há mais tempo que isso e sem gatilho na fila = parou
// gatilhos que mantêm cada processo vivo entre execuções
const GATILHOS_DO_PROCESSO = {
  cadeia: ['continuarCadeia', 'painelIniciarCadeia'],
  cruzamentos: ['continuarCruzamentos', 'painelIniciarCruzamentos'],
  tracking: ['continuarAtualizacao', 'painelIniciarTracking'],
  trackingIn: ['continuarAtualizacaoIn', 'painelIniciarTrackingIn'],
  importacao: [],
  json: []
};

/**
 * O processo está de fato em andamento? Estado ativo e (sinal recente ou gatilho na fila).
 * A cadeia também está viva enquanto a etapa atual estiver. `nomesGatilhos` = funções com gatilho no projeto.
 */
function processoVivo_(processo, s, nomesGatilhos, todos) {
  if (ESTADOS_ATIVOS.indexOf(s.estado) < 0) return false;
  if (s.atualizadoEm && Date.now() - s.atualizadoEm <= SEM_SINAL_MS) return true;
  if ((GATILHOS_DO_PROCESSO[processo] || []).some(function (f) { return nomesGatilhos.indexOf(f) >= 0; })) return true;
  // etapa da cadeia -> processo (as duas rodadas de relatórios são o processo "cruzamentos")
  const etapa = processo === 'cadeia' ? (s.etapa === 'cruzamentosFinais' ? 'cruzamentos' : s.etapa) : '';
  if (etapa && todos && todos[etapa]) return processoVivo_(etapa, todos[etapa], nomesGatilhos);
  return false;
}

function nomesGatilhos_() {
  return ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
}

function mensagemErro_(e) {
  return String(e && e.message ? e.message : e);
}

/* ---------- Vigia dos gatilhos de uso único (dez/2026) ---------- */

/**
 * O Google às vezes atrasa (1 a 20 min, visto em 21/12/2026) ou perde os gatilhos de uso único que o script cria para
 * "continuar daqui a ~1 min" (continuações do tracking, dos relatórios e da cadeia, pedidos do painel). Perdido, o
 * gatilho continua listado no projeto e o processo parece "na fila" para sempre. O vigia roda no começo de cada
 * manutenção (manterPainelDados, a cada 10 min):
 *   1) gatilho na agenda (GATILHOS_AGENDA, gs/Planilha) atrasado mais que ATRASO_MIN: apaga e executa a função agora;
 *   2) tracking OUT/IN ou relatórios ativos, sem sinal há SEM_SINAL_MIN e sem nenhum gatilho na fila, com o ponto de
 *      retomada salvo (cursor / estado da rodada): executa a continuação agora.
 * Um processo por vez (a execução da manutenção fica com ele). As funções retomadas fazem o mesmo que o gatilho
 * faria: pegam a trava do script e, ocupada, se reagendam. O resultado fica em VIGIA_ULTIMA (painel de execuções).
 */
const VIGIA = {
  ATRASO_MIN: 10,
  AVISO_MIN: 3,       // o painel avisa o atraso a partir disso
  SEM_SINAL_MIN: 15,
  PROP_ULTIMA: 'VIGIA_ULTIMA',       // { em, msg } da última retomada
  PROP_CONFERIDO: 'VIGIA_CONFERIDO'  // ms da última conferência
};

// Funções que o vigia pode executar no lugar de um gatilho perdido (resolvidas na hora: arquivo ausente = null)
function funcoesVigiadas_() {
  return {
    continuarAtualizacao: typeof continuarAtualizacao === 'function' ? continuarAtualizacao : null,
    continuarAtualizacaoIn: typeof continuarAtualizacaoIn === 'function' ? continuarAtualizacaoIn : null,
    continuarCruzamentos: typeof continuarCruzamentos === 'function' ? continuarCruzamentos : null,
    continuarCadeia: typeof continuarCadeia === 'function' ? continuarCadeia : null,
    painelIniciarCadeia: typeof painelIniciarCadeia === 'function' ? painelIniciarCadeia : null,
    painelIniciarTracking: typeof painelIniciarTracking === 'function' ? painelIniciarTracking : null,
    painelIniciarTrackingIn: typeof painelIniciarTrackingIn === 'function' ? painelIniciarTrackingIn : null,
    painelIniciarCruzamentos: typeof painelIniciarCruzamentos === 'function' ? painelIniciarCruzamentos : null,
    regerarPainelAgendado: typeof regerarPainelAgendado === 'function' ? regerarPainelAgendado : null,
    continuarCruzamentoShopee: typeof continuarCruzamentoShopee === 'function' ? continuarCruzamentoShopee : null,
    continuarCruzamentoAmazon: typeof continuarCruzamentoAmazon === 'function' ? continuarCruzamentoAmazon : null,
    continuarCruzamentoMeli: typeof continuarCruzamentoMeli === 'function' ? continuarCruzamentoMeli : null,
    conferirSinaisSatelites: typeof conferirSinaisSatelites === 'function' ? conferirSinaisSatelites : null
  };
}

function horaCurta_(ms) {
  return Utilities.formatDate(new Date(ms), Session.getScriptTimeZone(), 'HH:mm');
}

/** Devolve null (nada a fazer) ou { retomou: função, msg }. */
function vigiarProcessos_() {
  const agora = Date.now();
  const props = PropertiesService.getScriptProperties();
  try { props.setProperty(VIGIA.PROP_CONFERIDO, String(agora)); } catch (e) { /* só informativo */ }
  const funcoes = funcoesVigiadas_();
  const nomes = nomesGatilhos_();
  const agenda = lerAgendaGatilhos_();

  // gatilho que saiu da fila sem passar por removerGatilhos_ (ex.: apagado à mão, de outra conta): sai da agenda
  Object.keys(agenda).forEach(function (f) { if (nomes.indexOf(f) < 0) marcarAgendaGatilho_(f, null); });

  // 1) gatilho de uso único atrasado demais: o mais antigo primeiro
  const atrasados = Object.keys(agenda)
    .filter(function (f) { return funcoes[f] && nomes.indexOf(f) >= 0 && agora - agenda[f] > VIGIA.ATRASO_MIN * 60000; })
    .sort(function (a, b) { return agenda[a] - agenda[b]; });
  if (atrasados.length) {
    const f = atrasados[0];
    removerGatilhos_(f);
    return executarPeloVigia_(f, funcoes[f], (ROTULOS_GATILHOS[f] || f) + ': o gatilho previsto para ' + horaCurta_(agenda[f]) +
      ' não foi executado pelo Google em ' + Math.round((agora - agenda[f]) / 60000) + ' min; executado pelo vigia às ' + horaCurta_(agora) + '.');
  }

  // 2) processo ativo sem sinal e sem gatilho na fila, com ponto de retomada salvo
  const candidatos = [
    { processo: 'tracking', funcao: 'continuarAtualizacao', salvo: SEGMENTOS_TRACKING.out.cursor },
    { processo: 'trackingIn', funcao: 'continuarAtualizacaoIn', salvo: SEGMENTOS_TRACKING.in.cursor },
    { processo: 'cruzamentos', funcao: 'continuarCruzamentos', salvo: CRUZ_ESTADO_PROP }
  ];
  for (let i = 0; i < candidatos.length; i++) {
    const c = candidatos[i];
    const s = lerStatus_(c.processo);
    if (ESTADOS_ATIVOS.indexOf(s.estado) < 0 || !funcoes[c.funcao]) continue;
    if (agora - Number(s.atualizadoEm || 0) < VIGIA.SEM_SINAL_MIN * 60000) continue;
    const naFila = (GATILHOS_DO_PROCESSO[c.processo] || []).some(function (f) { return nomes.indexOf(f) >= 0; });
    if (naFila || !props.getProperty(c.salvo)) continue;
    return executarPeloVigia_(c.funcao, funcoes[c.funcao], (ROTULOS_GATILHOS[c.funcao] || c.funcao) + ': sem sinal desde ' +
      horaCurta_(s.atualizadoEm) + ' e nenhuma continuação na fila; retomado pelo vigia às ' + horaCurta_(agora) + '.');
  }
  return null;
}

function executarPeloVigia_(nome, fn, msg) {
  const registrar = function (texto) {
    try { PropertiesService.getScriptProperties().setProperty(VIGIA.PROP_ULTIMA, JSON.stringify({ em: Date.now(), msg: texto.slice(0, 1000) })); }
    catch (e) { /* só informativo */ }
  };
  console.warn('Vigia: ' + msg);
  registrar(msg); // antes de executar: se a execução cair, o painel ainda mostra a retomada
  try {
    fn();
  } catch (e) {
    registrar(msg + ' Erro: ' + mensagemErro_(e));
    console.warn('Vigia (' + nome + '): ' + mensagemErro_(e));
  }
  return { retomou: nome, msg: msg };
}

// Painel de execuções: gatilhos atrasados (agenda) e a última ação do vigia
function lerVigia_(nomes, fuso) {
  const props = PropertiesService.getScriptProperties();
  const agora = Date.now();
  const agenda = lerAgendaGatilhos_();
  const texto = function (ms) { return Utilities.formatDate(new Date(ms), fuso, 'HH:mm'); };
  const atrasos = Object.keys(agenda)
    .filter(function (f) { return agora - agenda[f] >= VIGIA.AVISO_MIN * 60000; })
    .sort(function (a, b) { return agenda[a] - agenda[b]; })
    .map(function (f) {
      return { funcao: f, rotulo: ROTULOS_GATILHOS[f] || f, previstaTexto: texto(agenda[f]), minutos: Math.round((agora - agenda[f]) / 60000),
        naLista: nomes.indexOf(f) >= 0 };
    });
  let ultima = null;
  try { ultima = JSON.parse(props.getProperty(VIGIA.PROP_ULTIMA) || 'null'); } catch (e) { ultima = null; }
  const conferido = Number(props.getProperty(VIGIA.PROP_CONFERIDO) || 0);
  return {
    atrasos: atrasos,
    atrasoMin: VIGIA.ATRASO_MIN,
    intervaloMin: typeof MANUTENCAO !== 'undefined' ? MANUTENCAO.MIN : 10,
    conferido: conferido || null,
    conferidoTexto: conferido ? Utilities.formatDate(new Date(conferido), fuso, 'dd/MM HH:mm') : '',
    ultima: ultima && ultima.em ? { msg: ultima.msg, emTexto: Utilities.formatDate(new Date(ultima.em), fuso, 'dd/MM HH:mm') } : null
  };
}

/* ---------- Tracking (chamadas por atualizar_, em Planilha.gs) ---------- */

let statusTrackingExec_ = null; // estado desta execução: { processo, ciclo, base (feitas do ciclo no início), ultimaGravacao }

/**
 * Início de uma execução da atualização. novoCiclo = começa da primeira linha (sem cursor).
 * pendentes = linhas que ainda serão consultadas no ciclo (a partir do cursor). nota = complemento da mensagem.
 * O ciclo (com as linhas já feitas) é gravado junto com o progresso a cada lote (statusTrackingProgresso_): se o
 * Apps Script encerrar a execução à força, a seguinte continua da contagem certa. Devolve o aviso de execução
 * anterior interrompida (estado ainda "executando" ao começar esta) ou ''.
 * processo: 'tracking' (OUT, padrão) ou 'trackingIn' (IN); as funções seguintes usam o desta execução.
 */
function statusTrackingInicio_(novoCiclo, pendentes, reprocessar, origem, nota, processo) {
  const proc = processo || 'tracking';
  const anterior = lerStatus_(proc);
  const ciclo = novoCiclo || !anterior.ciclo
    ? { inicio: Date.now(), feitas: 0, reprocessar: !!reprocessar, origem: origem || 'menu' }
    : anterior.ciclo;
  // só uma execução do tracking roda por vez (trava do script): "executando" aqui = a anterior não chegou ao fim
  const interrompida = anterior.estado === 'executando' && anterior.execucaoInicio
    ? 'A execução anterior (iniciada às ' + Utilities.formatDate(new Date(anterior.execucaoInicio), Session.getScriptTimeZone(), 'HH:mm') +
      ') foi encerrada pelo Apps Script antes do fim (provável tempo máximo de execução); retomada do último lote gravado.'
    : '';
  if (interrompida) ciclo.interrupcoes = (ciclo.interrupcoes || 0) + 1;
  statusTrackingExec_ = { processo: proc, ciclo: ciclo, base: ciclo.feitas || 0, ultimaGravacao: Date.now() };
  gravarStatus_(proc, {
    estado: 'executando',
    ciclo: ciclo,
    execucaoInicio: Date.now(),
    proxima: null,
    progresso: { feitas: ciclo.feitas, restantes: pendentes },
    mensagem: (novoCiclo ? 'Ciclo iniciado' : 'Continuando o ciclo') + ': ' + pendentes + ' linha(s) a consultar.' + (nota || '') +
      (interrompida ? ' ' + interrompida : '')
  });
  return interrompida;
}

// Depois de cada lote gravado (com intervalo mínimo entre gravações, salvo `forcar`); grava também o ciclo
function statusTrackingProgresso_(feitasExecucao, restantes, forcar) {
  const ex = statusTrackingExec_;
  if (!ex) return;
  if (!forcar && Date.now() - ex.ultimaGravacao < STATUS_INTERVALO_PROGRESSO) return;
  ex.ultimaGravacao = Date.now();
  ex.ciclo.feitas = ex.base + feitasExecucao;
  gravarStatus_(ex.processo, { ciclo: ex.ciclo, progresso: { feitas: ex.ciclo.feitas, restantes: restantes } });
}

/**
 * Fim de uma execução. estado: 'ok' (ciclo completo), 'aguardando' (continua sozinho),
 * 'alerta' (Rastro recusou ou falha de comunicação; nova tentativa agendada).
 */
function statusTrackingFim_(estado, mensagem, feitasExecucao, restantes, esperaMs) {
  const ex = statusTrackingExec_;
  const proc = ex ? ex.processo : 'tracking';
  const ciclo = ex ? ex.ciclo : (lerStatus_(proc).ciclo || { inicio: Date.now(), feitas: 0 });
  ciclo.feitas = ex ? ex.base + feitasExecucao : (ciclo.feitas || 0) + feitasExecucao;
  const agora = Date.now();
  const mudancas = {
    estado: estado,
    ciclo: ciclo,
    execucaoFim: agora,
    progresso: { feitas: ciclo.feitas, restantes: restantes },
    proxima: esperaMs ? agora + esperaMs : null,
    mensagem: mensagem
  };
  if (estado === 'ok') {
    mudancas.ultimaConclusao = agora;
    mudancas.ultimaConclusaoMensagem = mensagem;
  }
  gravarStatus_(proc, mudancas);
  statusTrackingExec_ = null;
}

/* ---------- Leitura para o painel ---------- */

/**
 * Chamada pelo painel (google.script.run). Tudo já pronto para a tela; horários em ms
 * e também em texto "dd/MM/yyyy HH:mm" (fuso do script).
 */
function statusExecucoes() {
  const props = PropertiesService.getScriptProperties().getProperties();
  const fuso = Session.getScriptTimeZone();
  const agora = Date.now();
  const texto = function (ms) { return ms ? Utilities.formatDate(new Date(ms), fuso, 'dd/MM/yyyy HH:mm') : ''; };

  const processos = {};
  PROCESSOS_PAINEL.forEach(function (p) {
    let s = {};
    try { s = JSON.parse(props[STATUS_PREFIXO + p] || '{}') || {}; } catch (e) { /* registro corrompido: sem dados */ }
    ['inicio', 'fim', 'execucaoInicio', 'execucaoFim', 'ultimaConclusao', 'proxima', 'atualizadoEm'].forEach(function (k) {
      if (s[k]) s[k + 'Texto'] = texto(s[k]);
    });
    if (s.ciclo && s.ciclo.inicio) s.ciclo.inicioTexto = texto(s.ciclo.inicio);
    processos[p] = s;
  });

  // relatórios do Drive na ordem de CRUZAMENTOS (com os que nunca rodaram)
  const reg = processos.cruzamentos.relatorios || {};
  processos.cruzamentos.lista = CRUZAMENTOS.map(function (c) {
    const r = reg[c.id] || {};
    return { id: c.id, arquivo: c.arquivo, rotulo: c.rotulo || c.arquivo, aposTracking: !!c.aposTracking, estado: r.estado || '', mensagem: r.mensagem || '', progresso: r.progresso,
      fimTexto: texto(r.fim), fim: r.fim || null };
  });
  processos.importacao.arquivo = IMPORTACAO_PROTOCOLOS.arquivo;
  processos.json.arquivo = PAYLOAD_TRACKING.ARQUIVO;

  // gatilhos do projeto (os de uso único mostram o que está na fila)
  const contagem = {};
  ScriptApp.getProjectTriggers().forEach(function (t) {
    const f = t.getHandlerFunction();
    const tipo = String(t.getEventType());
    const chave = f + '|' + tipo;
    contagem[chave] = contagem[chave] || { funcao: f, tipo: tipo, rotulo: ROTULOS_GATILHOS[f] || f, qtd: 0 };
    contagem[chave].qtd++;
  });
  const acionadores = Object.keys(contagem).map(function (k) { return contagem[k]; });
  const nomes = acionadores.map(function (a) { return a.funcao; });

  // execução que parou de dar sinal (encerrada à força, sem gatilho de retomada): vira alerta
  const vivos = {};
  PROCESSOS_PAINEL.forEach(function (p) { vivos[p] = processoVivo_(p, processos[p], nomes, processos); });
  PROCESSOS_PAINEL.forEach(function (p) {
    const s = processos[p];
    if (ESTADOS_ATIVOS.indexOf(s.estado) < 0 || vivos[p]) return;
    s.semSinal = true;
    s.estadoOriginal = s.estado;
    s.estado = 'alerta';
    s.mensagem = 'Sem sinal desde ' + texto(s.atualizadoEm) + ' e nenhuma continuação agendada. ' + (s.mensagem || '');
  });

  // gatilhos de uso único atrasados (o Google ainda não executou) e o vigia que os retoma (dez/2026)
  let vigia = null;
  try {
    vigia = lerVigia_(nomes, fuso);
    vigia.atrasos.forEach(function (a) {
      PROCESSOS_PAINEL.forEach(function (p) {
        if ((GATILHOS_DO_PROCESSO[p] || []).indexOf(a.funcao) >= 0 && !processos[p].atraso) processos[p].atraso = a;
      });
    });
  } catch (e) {
    console.warn('Vigia (painel): ' + mensagemErro_(e));
  }

  return {
    agora: agora,
    agoraTexto: Utilities.formatDate(new Date(agora), fuso, 'dd/MM/yyyy HH:mm:ss'),
    processos: processos,
    acionadores: acionadores,
    vigia: vigia,
    pendentes: lerPendentesTracking_(), // consultas pendentes na base, OUT e IN (dez/2026)
    satelites: lerSatelitesPainel_(),   // luz por satélite (fase 4, dez/2026; gs/Satelites)
    sinais: lerSinaisPainelSeguro_(),   // sinais dos satélites e partida da cadeia (dez/2026; gs/Sinais)
    emAndamento: PROCESSOS_PAINEL.some(function (p) { return vivos[p]; })
  };
}

// Situação dos satélites para o painel (cache de 10 min em gs/Satelites); Satelites antigo = { ausente }; erro = { erro }
function lerSatelitesPainel_() {
  try {
    return typeof situacaoSatelites_ === 'function' ? situacaoSatelites_(false) : { ausente: true };
  } catch (e) {
    console.warn('Satélites (painel): ' + mensagemErro_(e));
    return { erro: mensagemErro_(e) };
  }
}

// Sinais dos satélites para o painel (gs/Sinais); sem o script = null (o cartão não mostra a seção); erro = { erro }
function lerSinaisPainelSeguro_() {
  try {
    return typeof lerSinaisPainel_ === 'function' ? lerSinaisPainel_() : null;
  } catch (e) {
    console.warn('Sinais (painel): ' + mensagemErro_(e));
    return { erro: mensagemErro_(e) };
  }
}

// Nome amigável dos gatilhos na lista "Acionadores" do painel
const ROTULOS_GATILHOS = {
  atualizarAutorizacoes: 'Atualização de tracking (+ JSON)',
  executarCadeiaCompleta: 'Cadeia completa (protocolos → Anymarket → tracking → OS/MSPC → Pedido → JSON)',
  continuarAtualizacao: 'Continuação do tracking (uso único)',
  atualizarTrackingIn: 'Atualização de tracking do IN',
  continuarAtualizacaoIn: 'Continuação do tracking do IN (uso único)',
  painelIniciarTrackingIn: 'Tracking do IN pedido pelo painel (uso único)',
  manterPainelIn: 'Manutenção antiga do painel IN (apaga-se sozinha; agora junto com a do painel)',
  regerarPainelAgendado: 'Regeneração dos dados do painel (uso único)',
  continuarCruzamentos: 'Continuação dos relatórios (uso único)',
  continuarCadeia: 'Próxima etapa da cadeia (uso único)',
  conferirSinaisSatelites: 'Conferência dos sinais dos satélites (uso único)',
  painelIniciarCadeia: 'Cadeia pedida pelo painel (uso único)',
  painelIniciarTracking: 'Tracking pedido pelo painel (uso único)',
  painelIniciarCruzamentos: 'Relatórios pedidos pelo painel (uso único)',
  gerarPayloadTracking: 'Geração do Payload_Tracking',
  importarRetornoExtensao: 'Importação do Retorno_Extensão_Shopee',
  importarRetornoExtensaoAmazon: 'Importação do Retorno_Extensão_Amazon',
  importarRetornoExtensaoMeli: 'Importação do Retorno_Extensão_Meli',
  continuarCruzamentoShopee: 'Continuação do cruzamento Pedido (Shopee) (uso único)',
  continuarCruzamentoAmazon: 'Continuação do cruzamento Pedido (Amazon) (uso único)',
  continuarCruzamentoMeli: 'Continuação do cruzamento Pedido (Mercado Livre) (uso único)',
  manterPainelDados: 'Manutenção do painel + vigia dos processos (a cada 10 min)'
};

/* ---------- Consultas pendentes na base (dez/2026) ---------- */

// { em, origem, out, in, colunaParceiro } com out/in = { total, correios, jadlog, semProtocolo }
const PROP_PENDENTES_TRACKING = 'TRACKING_PENDENTES';
const ORIGENS_PENDENTES = { trackingOut: 'no fim do tracking OUT', trackingIn: 'no fim do tracking IN', painel: 'pelo painel', menu: 'pelo menu' };

/**
 * Quantas linhas da base ainda precisam de tracking: código consultável (autorização de 10, rastreio de 13 ou
 * Jadlog de 14), Status tracking sem status finalizador (statusFinalizado_: vazio, "Erro…" e "Não entregue"
 * contam como pendentes), não finalizadas manualmente no painel e não recebidas (bipadas na vista Recebimento;
 * d.recebidos de codigosRecebidosSeguro_). Separadas em OUT (com Parceiro_Nome) e IN (sem; sem a coluna, tudo é IN).
 * É o tamanho do próximo ciclo completo de cada tracking.
 * d = { codigos, status, protocolos, parceiros, fuso, manuais, convertidos, recebidos } (colunas já lidas: [[valor]]).
 */
function contarPendentesTracking_(d) {
  const vazio = function () { return { total: 0, correios: 0, jadlog: 0, semProtocolo: 0 }; };
  const r = { out: vazio(), in: vazio(), colunaParceiro: !!d.parceiros };
  for (let i = 0; i < d.codigos.length; i++) {
    const tipo = classificarCodigo_(d.codigos[i][0]);
    const jadlog = tipo === TIPO_CODIGO.JADLOG;
    if (!jadlog && tipo !== TIPO_CODIGO.AUTORIZACAO && tipo !== TIPO_CODIGO.RASTREIO) continue;
    if (statusFinalizado_(d.status[i][0])) continue;
    const protocolo = d.protocolos ? d.protocolos[i][0] : '';
    if (d.manuais && protocolo !== '' && d.manuais[chavePainel_(protocolo, d.fuso)]) continue;
    if (d.recebidos && linhaRecebida_(d.recebidos, d.codigos[i][0], d.convertidos ? d.convertidos[i][0] : '')) continue;
    const comParceiro = d.parceiros && String(d.parceiros[i][0] == null ? '' : d.parceiros[i][0]).trim() !== '';
    const s = comParceiro ? r.out : r.in;
    s.total++;
    if (jadlog) s.jadlog++; else s.correios++;
    if (!codigoIntelipost_(protocolo)) s.semProtocolo++; // sem Protocolo: fora da consulta pela Intelipost
  }
  return r;
}

function gravarPendentesTracking_(r, origem) {
  r.em = Date.now();
  r.origem = origem || '';
  try { PropertiesService.getScriptProperties().setProperty(PROP_PENDENTES_TRACKING, JSON.stringify(r)); } catch (e) { /* só informativo */ }
  return r;
}

function lerPendentesTracking_() {
  try {
    const r = JSON.parse(PropertiesService.getScriptProperties().getProperty(PROP_PENDENTES_TRACKING) || 'null');
    if (r && r.em) {
      r.emTexto = Utilities.formatDate(new Date(r.em), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm');
      r.origemTexto = ORIGENS_PENDENTES[r.origem] || r.origem || '';
    }
    return r;
  } catch (e) {
    return null;
  }
}

// Lê a base (só leitura, sem trava) e grava a contagem. Painel: botão "Contar agora"; menu Correios.
function contarConsultasPendentes(origem) {
  const cfg = CONFIG.PLANILHA;
  const aba = obterAba_();
  const total = aba.getLastRow() - cfg.LINHA_CABECALHO;
  const vazio = { total: 0, correios: 0, jadlog: 0, semProtocolo: 0 };
  if (total <= 0) {
    gravarPendentesTracking_({ out: vazio, in: vazio, colunaParceiro: !!indiceColuna_(aba, cfg.COL_PARCEIRO) }, origem || 'painel');
    return lerPendentesTracking_();
  }
  const codigos = lerColunaOpcional_(aba, cfg.COL_CODIGO, total);
  if (!codigos) throw new Error('Coluna "' + cfg.COL_CODIGO + '" não encontrada na aba "' + aba.getName() + '".');
  const protocolos = lerColunaOpcional_(aba, cfg.COL_PROTOCOLO, total);
  let manuais = {};
  try { manuais = protocolos ? protocolosFinalizadosManualmente_() : {}; } catch (e) { /* sem a aba Estado_Manual */ }
  gravarPendentesTracking_(contarPendentesTracking_({
    codigos: codigos,
    status: lerColunaOpcional_(aba, cfg.COL_STATUS, total) || codigos.map(function () { return ['']; }),
    protocolos: protocolos,
    parceiros: lerColunaOpcional_(aba, cfg.COL_PARCEIRO, total),
    fuso: aba.getParent().getSpreadsheetTimeZone(),
    manuais: manuais,
    convertidos: lerColunaOpcional_(aba, cfg.COL_CONVERTIDO, total),
    recebidos: typeof codigosRecebidosSeguro_ === 'function' ? codigosRecebidosSeguro_() : null
  }), origem || 'painel');
  return lerPendentesTracking_();
}

function textoPendentes_(r) {
  const n = function (x) { return Number(x || 0).toLocaleString('pt-BR'); };
  const parte = function (nome, s) {
    return nome + ': ' + n(s.total) + ' (' + n(s.correios) + ' Correios, ' + n(s.jadlog) + ' Jadlog' +
      (s.semProtocolo ? '; ' + n(s.semProtocolo) + ' sem Protocolo' : '') + ')';
  };
  return 'Consultas pendentes na base: ' + n(r.out.total + r.in.total) + ' no total. ' + parte('OUT', r.out) + '. ' + parte('IN', r.in) + '.' +
    (r.colunaParceiro ? '' : ' Coluna "' + CONFIG.PLANILHA.COL_PARCEIRO + '" não encontrada: tudo contado como IN.');
}

function menuContarPendentes() {
  const ss = SpreadsheetApp.getActive();
  try {
    ss.toast(textoPendentes_(contarConsultasPendentes('menu')), 'Correios', 20);
  } catch (e) {
    ss.toast('Erro: ' + mensagemErro_(e), 'Correios', 15);
  }
}
