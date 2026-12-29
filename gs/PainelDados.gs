/**
 * Dados do painel (telas Acompanhamento - OUT e Shopee) acoplados à planilha:
 *
 *   Painel_JSON (aba oculta)          A1 = meta { versao, geradoEm, ultimoNum, pedacos, tamanho, ... };
 *                                     A2… = o JSON das telas, comprimido (gzip) em base64, em pedaços
 *                                     ("P" + até 45 mil caracteres; o "P" evita que o Sheets leia "=…" como fórmula).
 *   Registro_Alteracoes (aba oculta)  uma linha por alteração depois do JSON: nº, quando, conjunto (base|retorno|manual|atendimento|
 *                                     retornoAmazon|atendimentoAmazon|retornoMeli|atendimentoMeli|conferido), ação (gravar|remover),
 *                                     chave (Protocolo / Pedido_Shopee / Pedido_Amazon / Pedido_Meli), dados (registro
 *                                     completo da linha, em JSON), origem (tracking|edicao).
 *
 * Quem grava:
 * - lote do tracking e edição manual (onEdit) -> Registro_Alteracoes (chega aos painéis em até 30 s);
 * - importação de protocolos, Retorno_Extensão_Shopee/Amazon/Meli, cruzamentos e fim de cada execução do tracking ->
 *   regerarPainelDados_ (lê a base uma vez, grava o JSON novo e limpa o registro já incluído);
 * - acionador manterPainelDados (a cada 10 min, dez/2026): vigia dos processos parados e regeneração quando há pendência,
 *   registro grande ou JSON com mais de 3 h (MANUTENCAO).
 * Quem lê: painelDadosSincronizar (navegador, a cada 30 s; js/DadosPainel). A versão do JSON e o último nº do
 * registro ficam nas Propriedades do script: a conferência "mudou algo?" não lê a planilha.
 *
 * Conteúdo do JSON: linhas da aba base com Parceiro_Nome (as colunas da tela Acompanhamento - OUT, já em texto;
 * Assistencia_Tecnica como Sim/Não), menos os finalizados com Data Ocorrencia de mais de 25 dias (contados em
 * totais), exceto Shopee ainda sem "Sim" na Entrada_Lista (pendência do operacional); e as abas Retorno_Extensão_Shopee
 * (antes Retorno_Extensão), Retorno_Extensão_Amazon (seção "retornoAmazon", dez/2026: mesmo JSON, mesma sincronização) e
 * Retorno_Extensão_Meli (seção "retornoMeli", vista MELI, dez/2026).
 * As regras de tela (status finais, colunas do quadro Shopee...) vão em config; a tela aplica.
 * Travas: quem regera ou grava a base segura a trava do script (minutos); gravar no registro e nas abas
 * das ações manuais usa a trava curta do documento (comTravaRegistro_), para o painel funcionar durante
 * a atualização.
 */

const PAINEL_DADOS = {
  ABA_JSON: 'Painel_JSON',
  ABA_REGISTRO: 'Registro_Alteracoes',
  CABECALHO_REGISTRO: ['nº', 'quando', 'conjunto', 'ação', 'chave', 'dados', 'origem'],
  DIAS_FINALIZADOS: 25,
  PARCEIROS_SEM_CORTE: ['SHOPEE'], // entregues (statusEntregue_) sem "Sim" na Entrada_Lista continuam (pendência do operacional); AMAZON não (decisão dez/2026); expirado/cancelado sai aos 25 dias em todos
  // DataProtocoloAbertura (dez/2026): cruzada com os cartões "Em transporte" da Shopee (js/DadosPainel)
  COLUNAS_RETORNO: ['Pedido_Shopee', 'Pedido', 'situacao', 'prazo', 'origem', 'statusSolicitacao', 'contestacao', 'link', 'DataProtocoloAbertura'],
  // Retorno_Extensão_Amazon (dez/2026; vista Amazon): a primeira coluna é a chave; Pedido vem do cruzamento com o Anymarket
  COLUNAS_RETORNO_AMAZON: ['Pedido_Amazon', 'Pedido', 'noPayloadTracking', 'linkAmazon', 'statusDevolucao', 'observacaoStatus'],
  // Retorno_Extensão_Meli (dez/2026; vista MELI): Pedido vem do cruzamento com o Anymarket
  COLUNAS_RETORNO_MELI: ['Pedido_Meli', 'Pedido', 'noPayloadTracking', 'linkMeli', 'statusDevolucao', 'lista', 'prazo', 'diasParaVencer'],
  // aba Base_Transportadora (coletas das transportadoras; gs/Transportadora): cartões dos kanbans dos marketplaces
  COLUNAS_TRANSPORTADORA: ['Pedido', 'Parceiro', 'parceiro_pedido', 'Transportadora', 'NF Coleta', 'Data Solicitada', 'Previsão de coleta', 'Data Coleta', 'Status'],
  PEDACO: 45000,              // caracteres por célula (limite do Sheets: 50 mil)
  MAX_LINHAS_EDICAO: 300,     // edição maior que isso (ex.: colar um bloco) pede regeneração em vez de registrar linha a linha
  VERSAO_PROP: 'PAINEL_JSON_VERSAO',
  INCLUIDO_PROP: 'PAINEL_JSON_ULTIMO_NUM', // último nº do registro já dentro do JSON
  SEQ_PROP: 'PAINEL_REG_SEQ',              // último nº usado no registro (nunca volta)
  PENDENTE_PROP: 'PAINEL_JSON_PENDENTE',   // mudança que não entrou no registro: regerar na manutenção
  DURACAO_PROP: 'PAINEL_JSON_DURACAO_MS',  // quanto levou a última regeneração (o tracking só regera se couber no tempo)
  CACHE: 'PAINEL_JSON_',                   // prefixo das chaves no CacheService (o IN usa outro: gs/PainelIn)
  MANUTENCAO: 'manterPainelDados', // acionador recorrente (MANUTENCAO.MIN, a cada 10 min desde dez/2026)
  CACHE_TTL_S: 6 * 60 * 60,
  FORMATO: 1,
  // versão do conteúdo do JSON (dez/2026: 2 = com a vista Amazon; 3 = coluna Pedido na Retorno_Extensão_Amazon; 4 = observacaoStatus;
  // 5 = config.entrega: expirado/cancelado direto para Finalizados; 6 = conferido, marca da coluna Em transporte; 7 = config.amazon.finalizaEntregue, entregue da Amazon só finaliza com assistência;
  // 8 = seção transportadora, coletas das transportadoras nos kanbans; 9 = vista MELI, seções retornoMeli/atendimentoMeli). O navegador (js/DadosPainel, CODIGO_DADOS) pede
  // painelDadosAtualizarFormato quando recebe dados de um código menor (gerados por um PainelDados antigo)
  CODIGO: 9
};

/* ---------- Chamadas do painel (google.script.run) ---------- */

/**
 * Conferência do navegador (a cada 30 s ou no botão Atualizar). Devolve JSON em texto:
 *   { tipo: 'nada', versao, ultimoNum }
 *   { tipo: 'alteracoes', versao, ultimoNum, alteracoes: [[nº, conjunto, ação, chave, dados], …] }
 *   { tipo: 'completo', versao, ultimoNum, meta, dados (base64 gzip), alteracoes }
 */
function painelDadosSincronizar(versaoCliente, ultimoNumCliente) {
  // o armazenamento do Google às vezes falha por instantes (DEADLINE_EXCEEDED): tenta de novo antes de desistir
  return comNovaTentativa_(function () { return sincronizarPainel_(versaoCliente, ultimoNumCliente); });
}

function sincronizarPainel_(versaoCliente, ultimoNumCliente) {
  const props = PropertiesService.getScriptProperties();
  let versao = props.getProperty(PAINEL_DADOS.VERSAO_PROP);
  if (!versao) { // primeira vez: monta o JSON agora
    regerarPainelDadosComTrava_('primeiro acesso', 30000);
    versao = props.getProperty(PAINEL_DADOS.VERSAO_PROP);
    if (!versao) throw new Error('Os dados do painel ainda estão sendo preparados. Tente de novo em instantes.');
  }
  const seq = Number(props.getProperty(PAINEL_DADOS.SEQ_PROP) || 0);

  if (String(versaoCliente || '') !== versao) {
    const snap = lerJsonPainel_(versao);
    return JSON.stringify({
      tipo: 'completo', versao: snap.meta.versao, ultimoNum: seq, meta: snap.meta, dados: snap.dados,
      alteracoes: lerAlteracoesRapido_(snap.meta.ultimoNum, seq)
    });
  }
  if (Number(ultimoNumCliente || 0) < seq) {
    return JSON.stringify({ tipo: 'alteracoes', versao: versao, ultimoNum: seq, alteracoes: lerAlteracoesRapido_(Number(ultimoNumCliente || 0), seq) });
  }
  return JSON.stringify({ tipo: 'nada', versao: versao, ultimoNum: seq });
}

/**
 * Chamada pelo navegador quando os dados recebidos são de um PainelDados antigo (sem a vista Amazon): regera
 * na hora, se ainda for preciso. Devolve JSON { ok, regerado, msg } — msg com o resumo ou o motivo do erro
 * (ex.: outro processo segurando a trava), que a tela mostra. Se esta função não existir no servidor, o
 * navegador sabe que o PainelDados que atende o painel é o antigo.
 */
function painelDadosAtualizarFormato() {
  try {
    const aba = obterAbaPainel_(PAINEL_DADOS.ABA_JSON, null);
    let meta = {};
    try { meta = JSON.parse(String(aba.getRange(1, 1).getValue() || '{}')); } catch (e) { meta = {}; }
    if (Number(meta.codigo || 0) >= PAINEL_DADOS.CODIGO) {
      return JSON.stringify({ ok: true, regerado: false, msg: 'Os dados já são da versão atual (gerados em ' + meta.geradoEm + ').' });
    }
    return JSON.stringify({ ok: true, regerado: true, msg: regerarPainelDadosComTrava_('dados de versão antiga (painel)', 25000) });
  } catch (e) {
    return JSON.stringify({ ok: false, regerado: false, msg: mensagemErro_(e) });
  }
}

/** Para rodar no editor (Executar): mostra no registro o que o painel precisa e regera os dados. */
function diagnosticarPainel() {
  const linhas = [];
  [['script Amazon (KANBAN_AMAZON)', typeof KANBAN_AMAZON], ['script RetornoExtensao (RETORNO_EXTENSAO_AMAZON)', typeof RETORNO_EXTENSAO_AMAZON],
    ['script EstadoManual (ATENDIMENTO_AMAZON)', typeof ATENDIMENTO_AMAZON], ['script Meli (KANBAN_MELI)', typeof KANBAN_MELI],
    ['script RetornoExtensao (RETORNO_EXTENSAO_MELI)', typeof RETORNO_EXTENSAO_MELI], ['script EstadoManual (ATENDIMENTO_MELI)', typeof ATENDIMENTO_MELI]].forEach(function (p) {
    linhas.push(p[0] + ': ' + (p[1] === 'undefined' ? 'FALTANDO ou versão antiga' : 'ok'));
  });
  const abaAmazon = typeof RETORNO_EXTENSAO_AMAZON === 'undefined' ? null : obterAbaRetornoExtensao_(true, RETORNO_EXTENSAO_AMAZON);
  linhas.push('aba Retorno_Extensão_Amazon: ' + (abaAmazon ? Math.max(0, abaAmazon.getLastRow() - 1) + ' linha(s)' : 'não existe (rode "Importar Retorno_Extensão (Amazon)")'));
  const abaMeli = typeof RETORNO_EXTENSAO_MELI === 'undefined' ? null : obterAbaRetornoExtensao_(true, RETORNO_EXTENSAO_MELI);
  linhas.push('aba Retorno_Extensão_Meli: ' + (abaMeli ? Math.max(0, abaMeli.getLastRow() - 1) + ' linha(s)' : 'não existe (rode "Importar Retorno_Extensão (Meli)")'));
  try {
    const meta = JSON.parse(String(obterAbaPainel_(PAINEL_DADOS.ABA_JSON, null).getRange(1, 1).getValue() || '{}'));
    linhas.push('Painel_JSON atual: gerado em ' + meta.geradoEm + ', código ' + (meta.codigo || 'antigo') + (meta.erroAmazon ? ', erro Amazon: ' + meta.erroAmazon : '') + (meta.erroMeli ? ', erro MELI: ' + meta.erroMeli : ''));
  } catch (e) {
    linhas.push('Painel_JSON atual: ilegível (' + mensagemErro_(e) + ')');
  }
  try {
    linhas.push('Regeneração: ' + regerarPainelDadosComTrava_('diagnóstico', 30000));
  } catch (e) {
    linhas.push('Regeneração FALHOU: ' + mensagemErro_(e) + (e && e.stack ? '\n' + e.stack : ''));
  }
  const texto = linhas.join('\n');
  console.log(texto);
  return texto;
}

// Navegador sem DecompressionStream: o servidor devolve o JSON já descomprimido
function painelDadosTexto() {
  return comNovaTentativa_(textoPainel_);
}

function textoPainel_() {
  const versao = PropertiesService.getScriptProperties().getProperty(PAINEL_DADOS.VERSAO_PROP);
  if (!versao) throw new Error('Os dados do painel ainda não foram gerados.');
  const snap = lerJsonPainel_(versao);
  return Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(snap.dados), 'application/x-gzip')).getDataAsString('UTF-8');
}

/**
 * Erros passageiros do armazenamento do Google (Propriedades, Cache, leitura da planilha): "DEADLINE_EXCEEDED",
 * "erro no servidor durante a leitura do armazenamento", "Service invoked too many times" etc. Tenta de novo
 * (até 3 vezes, esperando 0,5 s e 1 s); outros erros sobem na hora.
 */
function comNovaTentativa_(fn, vezes) {
  const total = vezes || 3;
  let ultimo = null;
  for (let i = 0; i < total; i++) {
    try {
      return fn();
    } catch (e) {
      ultimo = e;
      if (!erroPassageiro_(e) || i === total - 1) throw e;
      Utilities.sleep(500 * (i + 1));
    }
  }
  throw ultimo;
}

function erroPassageiro_(e) {
  return /DEADLINE_EXCEEDED|armazenamento|storage|too many times|muitas vezes|timed? ?out|tempo limite|try again|tente novamente|internal error|erro interno|unexpected error|erro inesperado/i
    .test(mensagemErro_(e));
}

/* ---------- Menu e acionador ---------- */

function menuRegerarPainelDados() {
  const ss = SpreadsheetApp.getActive();
  ss.toast('Regerando os dados do painel...', 'Correios', 10);
  try {
    ss.toast(regerarPainelDadosComTrava_('menu', 30000), 'Correios', 20);
  } catch (e) {
    ss.toast(mensagemErro_(e), 'Correios – erro', 30);
  }
}

/**
 * Manutenção (dez/2026): o acionador recorrente de manterPainelDados roda a cada MANUTENCAO.MIN (10) min. Antes eram
 * dois acionadores de 30 min (manterPainelDados + manterPainelIn), que regeravam o JSON a cada alteração do registro.
 * - vigia (vigiarProcessos_, gs/StatusExecucoes): primeiro, toda vez; se retomar um processo, esta execução fica com ele;
 * - índice do Recebimento: no máximo a cada INDICE_MIN; triados e coletas (outras planilhas): a cada ORIGENS_MIN;
 * - Painel_JSON e Painel_JSON_IN (precisaRegerarPainel_): na hora com pendência (mudança fora do registro); com
 *   alterações só no registro (os painéis já as recebem em até 30 s), quando passarem de REGISTRO_MAX ou o JSON tiver
 *   mais de REGERAR_HORAS.
 */
const MANUTENCAO = {
  MIN: 10,
  PROP_MIN: 'PAINEL_MANUTENCAO_MIN',       // intervalo do acionador criado (troca o de 30 min antigo)
  PROP_ULTIMAS: 'PAINEL_MANUTENCAO_ULTIMAS', // { tarefa: ms } da última vez que cada tarefa rodou
  INDICE_MIN: 30,
  ORIGENS_MIN: 60,
  REGISTRO_MAX: 2000,
  REGERAR_HORAS: 3
};

function manterPainelDados() {
  let vigia = null;
  try {
    if (typeof vigiarProcessos_ === 'function') vigia = vigiarProcessos_();
  } catch (e) {
    console.warn('Vigia: ' + mensagemErro_(e));
  }
  try { garantirManutencaoPainel_(); } catch (e) { console.warn('Acionador da manutenção: ' + mensagemErro_(e)); }
  if (vigia && vigia.retomou) return; // esta execução foi usada para retomar o processo parado
  // sinais dos satélites (gs/Sinais): conferência pendente (pacote ainda não em dia, cadeia em andamento) -> agenda outra
  try {
    if (typeof manterSinais_ === 'function') manterSinais_();
  } catch (e) {
    console.warn('Sinais dos satélites: ' + mensagemErro_(e));
  }

  const props = PropertiesService.getScriptProperties();
  let ultimas = {};
  try { ultimas = JSON.parse(props.getProperty(MANUTENCAO.PROP_ULTIMAS) || '{}') || {}; } catch (e) { ultimas = {}; }
  const vence = function (tarefa, minutos) {
    if (Date.now() - Number(ultimas[tarefa] || 0) < minutos * 60000 - 30000) return false;
    ultimas[tarefa] = Date.now();
    return true;
  };
  const indice = vence('indice', MANUTENCAO.INDICE_MIN);
  const origens = vence('origens', MANUTENCAO.ORIGENS_MIN);
  if (indice || origens) {
    try { props.setProperty(MANUTENCAO.PROP_ULTIMAS, JSON.stringify(ultimas)); } catch (e) { /* roda de novo na próxima */ }
  }
  // índice do Recebimento (gs/Recebimento) usa esta mesma manutenção (sem acionador próprio)
  if (indice) {
    try {
      if (typeof manterIndiceRecebimento_ === 'function') manterIndiceRecebimento_();
    } catch (e) {
      console.warn('Manutenção do índice do recebimento: ' + mensagemErro_(e));
    }
  }
  if (origens) {
    // coletas das transportadoras (gs/Transportadora): confere a versão da planilha de origem e, se mudou, importa e regera
    try {
      if (typeof manterTransportadora_ === 'function') manterTransportadora_();
    } catch (e) {
      console.warn('Manutenção da Base_Transportadora: ' + mensagemErro_(e));
    }
    // triados da Lista MSPC da vista Pendências (gs/Pendencias): lê as linhas novas do histórico de triagem
    // (a própria tela Pendências também confere a cada 2 min enquanto está aberta)
    try {
      if (typeof manterTriados_ === 'function') manterTriados_();
    } catch (e) {
      console.warn('Manutenção dos triados: ' + mensagemErro_(e));
    }
  }
  if (precisaRegerarPainel_(PAINEL_DADOS)) {
    try {
      console.log(regerarPainelDadosComTrava_('manutenção', 1000));
    } catch (e) {
      console.warn('Manutenção dos dados do painel: ' + mensagemErro_(e)); // ocupado: fica para a próxima
    }
  }
  // tela IN (gs/PainelIn): mesma manutenção desde dez/2026 (antes acionador próprio manterPainelIn)
  if (typeof PAINEL_IN !== 'undefined' && typeof regerarPainelInComTrava_ === 'function' && precisaRegerarPainel_(PAINEL_IN)) {
    try {
      console.log(regerarPainelInComTrava_('manutenção', 1000));
    } catch (e) {
      console.warn('Manutenção dos dados do painel IN: ' + mensagemErro_(e));
    }
  }
}

/**
 * dados: PAINEL_DADOS ou PAINEL_IN. Sem JSON: o OUT gera (primeiro uso); o IN só depois da primeira abertura da tela.
 * Pendência = mudança que não passou pelo registro (cruzamentos, importação, registro ocupado): regera já.
 * Só registro fora do JSON: os painéis já aplicam essas alterações; regera quando forem muitas ou o JSON estiver velho.
 */
function precisaRegerarPainel_(dados) {
  const props = PropertiesService.getScriptProperties();
  const versao = props.getProperty(dados.VERSAO_PROP);
  if (!versao) return dados === PAINEL_DADOS;
  if (props.getProperty(dados.PENDENTE_PROP)) return true;
  const fora = Number(props.getProperty(dados.SEQ_PROP) || 0) - Number(props.getProperty(dados.INCLUIDO_PROP) || 0);
  if (fora <= 0) return false;
  return fora >= MANUTENCAO.REGISTRO_MAX || Date.now() - Number(versao) >= MANUTENCAO.REGERAR_HORAS * 3600000;
}

/**
 * Regeneração numa execução própria (dez/2026): quem não tem tempo para regerar (ex.: fim de uma rodada de
 * cruzamentos) agenda esta função em ~1 min, em vez de esperar a manutenção. Trava ocupada (ex.: a
 * cadeia seguiu para o tracking): fica pendente e quem estiver com a trava, ou a manutenção, regera.
 * Gatilho próprio: não mexe no acionador recorrente de manterPainelDados.
 */
function regerarPainelAgendado(e) {
  removerGatilhos_('regerarPainelAgendado', e && e.triggerUid);
  try {
    console.log(regerarPainelDadosComTrava_('regeneração agendada', 5000));
  } catch (err) {
    console.warn('Regeneração agendada do Painel_JSON: ' + mensagemErro_(err) + ' Fica para a manutenção.');
    marcarPainelPendente_();
  }
}

function agendarRegeneracaoPainel_() {
  try {
    agendarGatilho_('regerarPainelAgendado', 60 * 1000);
  } catch (e) {
    console.warn('Regeneração do Painel_JSON não agendada (' + mensagemErro_(e) + '); fica para a manutenção.');
  }
}

function regerarPainelDadosComTrava_(motivo, esperaMs) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(esperaMs)) throw new Error(MSG_OCUPADO);
  try {
    return regerarPainelDados_(motivo);
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Regeneração do JSON ---------- */

// Para quem já grava na planilha: falha aqui nunca interrompe quem chamou (fica pendente para a manutenção)
/**
 * Regeneração adiada (dez/2026): a etapa de importação da cadeia chama várias importações seguidas (protocolos,
 * Retorno_Extensão Shopee/Amazon/Meli), e cada uma regerava o Painel_JSON (~1 min cada). Dentro de
 * comRegeneracaoAdiada_ elas só anotam o motivo (e marcam pendente, para a manutenção regerar se a execução cair);
 * no fim, uma regeneração só.
 */
let regeneracaoAdiada_ = null; // null = regera na hora; lista = motivos anotados

function comRegeneracaoAdiada_(fn) {
  const anterior = regeneracaoAdiada_;
  regeneracaoAdiada_ = [];
  let motivos;
  try {
    return fn();
  } finally {
    motivos = regeneracaoAdiada_;
    regeneracaoAdiada_ = anterior;
    if (motivos.length) {
      try {
        console.log(regerarPainelDadosComTrava_(motivos.join(', '), 10000));
      } catch (e) {
        console.warn('Painel_JSON não regerado (' + motivos.join(', ') + '): ' + mensagemErro_(e) + ' Fica para a manutenção.');
        marcarPainelPendente_();
      }
    }
  }
}

function regerarPainelDadosSeguro_(motivo) {
  if (regeneracaoAdiada_) {
    if (regeneracaoAdiada_.indexOf(motivo) < 0) regeneracaoAdiada_.push(motivo);
    marcarPainelPendente_();
    return null;
  }
  try {
    const msg = regerarPainelDados_(motivo);
    console.log(msg);
    return msg;
  } catch (e) {
    console.warn('Painel_JSON não regerado (' + motivo + '): ' + mensagemErro_(e));
    marcarPainelPendente_();
    return null;
  }
}

/** Monta e grava o JSON das telas. Quem chama já tem a trava do script. Devolve o resumo. */
function regerarPainelDados_(motivo) {
  const inicio = Date.now();
  const props = PropertiesService.getScriptProperties();
  const seq = Number(props.getProperty(PAINEL_DADOS.SEQ_PROP) || 0); // com a trava, ninguém registra durante a montagem

  const dados = montarJsonPainel_();
  const texto = JSON.stringify(dados);
  const b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(texto, 'application/json')).getBytes());
  const pedacos = [];
  for (let i = 0; i < b64.length; i += PAINEL_DADOS.PEDACO) pedacos.push(b64.slice(i, i + PAINEL_DADOS.PEDACO));
  const meta = {
    versao: String(Date.now()), geradoEm: dados.geradoEm, ultimoNum: seq, pedacos: pedacos.length, tamanho: b64.length,
    bytesJson: texto.length, linhasBase: dados.base.linhas.length, linhasRetorno: dados.retorno.linhas.length,
    codigo: PAINEL_DADOS.CODIGO, linhasRetornoAmazon: dados.retornoAmazon ? dados.retornoAmazon.linhas.length : 0, erroAmazon: dados.erroAmazon || '',
    linhasRetornoMeli: dados.retornoMeli ? dados.retornoMeli.linhas.length : 0, erroMeli: dados.erroMeli || '',
    linhasTransportadora: dados.transportadora.linhas.length, motivo: motivo || ''
  };

  // grava o bloco novo por cima e só depois limpa o que sobrou (quem lê no meio vê o bloco antigo ou o novo)
  const aba = obterAbaPainel_(PAINEL_DADOS.ABA_JSON, null);
  const bloco = [[JSON.stringify(meta)]].concat(pedacos.map(function (p) { return ['P' + p]; }));
  garantirLinhas_(aba, bloco.length);
  aba.getRange(1, 1, bloco.length, 1).setValues(bloco);
  if (aba.getLastRow() > bloco.length) aba.getRange(bloco.length + 1, 1, aba.getLastRow() - bloco.length, 1).clearContent();

  // tira do registro o que já entrou (falhar aqui não atrapalha: o navegador só aplica nº acima do JSON).
  // Cede a vez (dez/2026): trava ocupada por uma ação do painel → fica para a próxima regeneração
  try {
    comTravaRegistro_(TRAVA_REGISTRO.ESPERA_FUNDO_MS, function () { limparRegistroPainel_(seq); }, 'Limpeza do registro (regeneração do painel)');
  } catch (e) {
    console.warn('Registro_Alteracoes não limpo (fica para a próxima regeneração): ' + mensagemErro_(e));
  }
  guardarJsonNoCache_(meta, pedacos);
  props.setProperties({ [PAINEL_DADOS.VERSAO_PROP]: meta.versao, [PAINEL_DADOS.INCLUIDO_PROP]: String(seq), [PAINEL_DADOS.DURACAO_PROP]: String(Date.now() - inicio) });
  props.deleteProperty(PAINEL_DADOS.PENDENTE_PROP);
  try { garantirManutencaoPainel_(); } catch (e) { console.warn('Acionador manterPainelDados não criado: ' + mensagemErro_(e)); }

  return 'Painel_JSON regerado (' + (motivo || '-') + '): ' + meta.linhasBase + ' linha(s) da base + ' + meta.linhasRetorno +
    ' da Retorno_Extensão_Shopee + ' + meta.linhasRetornoAmazon +
    ' da Retorno_Extensão_Amazon' + (dados.erroAmazon ? ' (vista Amazon sem dados: ' + dados.erroAmazon + ')' : '') +
    ' + ' + meta.linhasRetornoMeli + ' da Retorno_Extensão_Meli' + (dados.erroMeli ? ' (vista MELI sem dados: ' + dados.erroMeli + ')' : '') +
    ' + ' + meta.linhasTransportadora + ' da Base_Transportadora' + (dados.erroTransportadora ? ' (' + dados.erroTransportadora + ')' : '') +
    ', ' + Math.round(b64.length / 1024) + ' KB em ' + pedacos.length + ' célula(s), ' +
    dados.totais.finalizadosFora + ' finalizado(s) antigo(s) só no total, em ' + ((Date.now() - inicio) / 1000).toFixed(1) + ' s.';
}

/** O JSON das telas (lê a base e as abas de retorno uma vez). */
function montarJsonPainel_() {
  const aba = obterAba_();
  const fuso = aba.getParent().getSpreadsheetTimeZone();
  const ctx = contextoBasePainel_(aba);
  const sec = secaoBasePainel_(aba, ctx, fuso);
  const linhas = sec.linhas, fora = sec.fora, foraPorParceiro = sec.foraPorGrupo, duplicidades = sec.duplicidades, noPainel = sec.noPainel;
  const manual = {};
  Object.keys(ctx.manual).forEach(function (k) { manual[k] = publicoManual_(ctx.manual[k]); });
  const atendimento = {};
  const mapaAtendimento = lerAtendimentoShopee_().mapa;
  Object.keys(mapaAtendimento).forEach(function (k) { atendimento[k] = publicoAtendimento_(mapaAtendimento[k]); });

  // conferido (coluna "Em transporte" dos kanbans; gs/EstadoManual): só dos protocolos que estão no painel
  // EstadoManual antigo (sem lerConferidos_) ou erro na aba: painel segue sem as marcas, com aviso no registro
  const conferido = {};
  let mapaConferido = {};
  try {
    if (typeof lerConferidos_ !== 'function') throw new Error('script EstadoManual de versão antiga (sem lerConferidos_)');
    mapaConferido = lerConferidos_().mapa;
  } catch (e) {
    console.warn('Painel_JSON: conferidos não lidos: ' + (e && e.message ? e.message : e));
  }
  Object.keys(mapaConferido).forEach(function (k) {
    if (noPainel[k]) conferido[k] = { situacao: mapaConferido[k].situacao, por: mapaConferido[k].por, em: mapaConferido[k].em };
  });

  const retorno = secaoRetornoPainel_(RETORNO_EXTENSAO, PAINEL_DADOS.COLUNAS_RETORNO, fuso);
  // Amazon: problema aqui (ex.: script Amazon/EstadoManual/RetornoExtensao faltando ou antigo) não derruba o painel inteiro
  const amazon = secaoAmazonPainel_(fuso);
  const meli = secaoMeliPainel_(fuso); // vista MELI (dez/2026): mesma proteção
  const transportadora = secaoTransportadoraPainel_(fuso);

  return {
    formato: PAINEL_DADOS.FORMATO,
    codigo: PAINEL_DADOS.CODIGO,
    geradoEm: Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm'),
    diasFinalizados: PAINEL_DADOS.DIAS_FINALIZADOS,
    config: {
      finais: STATUS_FINAIS,
      marcaExpirado: MARCA_RASTREIO_EXPIRADO,
      entrega: STATUS_ENTREGA, // finalizador que vai para "Entregue" nos kanbans; os demais vão para "Finalizados"
      rotulos: ROTULOS_ACOMPANHAMENTO_OUT,
      kanban: KANBAN_SHOPEE,
      pendente: REGRA_PENDENTE_SHOPEE,
      parceiroShopee: PARCEIRO_SHOPEE,
      amazon: amazon.config, // vista Amazon (gs/Amazon); null se a seção falhou
      meli: meli.config      // vista MELI (gs/Meli); null se a seção falhou
    },
    base: { colunas: COLUNAS_ACOMPANHAMENTO_OUT, chave: 'Protocolo', linhas: linhas },
    retorno: retorno.secao,
    retornoAmazon: amazon.retorno,
    erroAmazon: amazon.erro,    // '' ou o motivo de a vista Amazon estar sem dados (a tela mostra)
    retornoMeli: meli.retorno,
    erroMeli: meli.erro,
    transportadora: transportadora.secao, // aba Base_Transportadora inteira (coletas; chave Pedido)
    erroTransportadora: transportadora.erro,
    manual: manual,             // { PROTOCOLO: { situacao, por, em } } (gs/EstadoManual)
    atendimento: atendimento,   // { PEDIDO_SHOPEE: { situacao, comentario, por, em } } (tick do Pendente; gs/EstadoManual)
    atendimentoAmazon: amazon.atendimento, // { PEDIDO_AMAZON: { situacao, comentario, por, em } } (tick do Pendente da Amazon)
    atendimentoMeli: meli.atendimento,     // { PEDIDO_MELI: { … } } (tick do Pendente do Mercado Livre)
    conferido: conferido,       // { PROTOCOLO: { situacao, por, em } } (marca "Conferido" da coluna Em transporte)
    duplicidades: duplicidades, // { PROTOCOLO: outro protocolo do mesmo Pedido já resolvido }
    totais: { finalizadosFora: fora, finalizadosForaPorParceiro: foraPorParceiro },
    faltando: {
      base: COLUNAS_ACOMPANHAMENTO_OUT.filter(function (_, k) { return ctx.pos[k] < 0; }),
      retorno: retorno.faltando,
      retornoAmazon: amazon.faltando,
      retornoMeli: meli.faltando,
      transportadora: transportadora.faltando
    }
  };
}

/**
 * Linhas da base de um segmento (ctx.segmento: OUT = com Parceiro_Nome, IN = sem; gs/PainelIn) para o JSON:
 * { linhas, fora (finalizados antigos, só no total), foraPorGrupo (por parceiro no OUT, por transporte no IN),
 *   duplicidades: { PROTOCOLO: outro protocolo do mesmo Pedido já resolvido }, noPainel: { PROTOCOLO: true },
 *   entreguesSemLista, finalizadosForaDevolucoes (IN: antigos que seriam da coluna Finalizados da Devoluções) }.
 * A duplicidade olha a base inteira (o protocolo resolvido pode ser do outro segmento).
 */
function secaoBasePainel_(aba, ctx, fuso) {
  const limite = Date.now() - PAINEL_DADOS.DIAS_FINALIZADOS * 864e5;
  const linhas = [];
  const foraPorGrupo = {};
  let fora = 0;
  // duplicidade: mesmo Pedido em outro protocolo já resolvido (entregue com "Sim" na Entrada_Lista, ou finalizado manualmente)
  const resolvidoPorPedido = {};
  const candidatos = [];
  const noPainel = {}; // protocolos com linha no JSON (o conferido só vai para esses)
  let entreguesSemLista = 0; // IN: entregues ainda sem Lista MSPC (vista Devoluções), mantidos mesmo antigos
  let finalizadosForaDevolucoes = 0; // IN: antigos da coluna Finalizados da Devoluções (entregue com "Sim" ou manual)
  if (ctx.total) {
    aba.getRange(2, 1, ctx.total, ctx.largura).getValues().forEach(function (r) {
      const s = situacaoNoPainel_(r, ctx, limite);
      const chave = ctx.iChave < 0 ? '' : chavePainel_(r[ctx.iChave], fuso);
      const pedido = ctx.iPedido < 0 ? '' : chavePainel_(r[ctx.iPedido], fuso);
      const resolvido = !!(chave && ctx.manual[chave]) ||
        (ctx.iStatus >= 0 && ctx.iLista >= 0 && normalizarTexto_(r[ctx.iLista]) === 'sim' && statusFinalizado_(r[ctx.iStatus]));
      if (resolvido && chave && pedido && !resolvidoPorPedido[pedido]) resolvidoPorPedido[pedido] = chave;
      // encerrado sem entrega (expirado, cancelado…): já está em Finalizados, nada a resolver
      const semEntrega = ctx.iStatus >= 0 && statusFinalizado_(r[ctx.iStatus]) && !statusEntregue_(r[ctx.iStatus]);
      if (s === 'incluir') {
        linhas.push(registroBasePainel_(r, ctx, fuso));
        if (chave) noPainel[chave] = true;
        if (ctx.segmento === 'in' && entregueSemListaPainel_(r, ctx)) entreguesSemLista++;
        if (!resolvido && !semEntrega && chave && pedido) candidatos.push([chave, pedido]);
      } else if (s === 'antigo') {
        fora++;
        const g = grupoDaLinhaPainel_(r, ctx);
        foraPorGrupo[g] = (foraPorGrupo[g] || 0) + 1;
        if (ctx.segmento === 'in' && ((chave && ctx.manual[chave]) ||
          (ctx.iStatus >= 0 && statusEntregue_(r[ctx.iStatus]) && !entregueSemListaPainel_(r, ctx)))) finalizadosForaDevolucoes++;
      }
    });
  }
  const duplicidades = {};
  candidatos.forEach(function (c) {
    const outro = resolvidoPorPedido[c[1]];
    if (outro && outro !== c[0]) duplicidades[c[0]] = outro;
  });
  return { linhas: linhas, fora: fora, foraPorGrupo: foraPorGrupo, duplicidades: duplicidades, noPainel: noPainel,
    entreguesSemLista: entreguesSemLista, finalizadosForaDevolucoes: finalizadosForaDevolucoes };
}

// Grupo do total dos finalizados antigos (respeita o filtro da tela): parceiro no OUT, transporte no IN
function grupoDaLinhaPainel_(r, ctx) {
  if (ctx.segmento === 'in') return transportePainel_(ctx.iCodigo < 0 ? '' : r[ctx.iCodigo]);
  return String(r[ctx.iParceiro]).trim();
}

// Transporte da linha (tela IN, dez/2026): pela "Autorização Postagem" (Classificador.gs) — 14 dígitos = Jadlog;
// autorização (10) ou rastreio (13) = Correios; outro formato ou vazio = '' ("(vazio)" no filtro)
function transportePainel_(codigo) {
  const tipo = classificarCodigo_(codigo);
  if (tipo === TIPO_CODIGO.JADLOG) return 'Jadlog';
  if (tipo === TIPO_CODIGO.AUTORIZACAO || tipo === TIPO_CODIGO.RASTREIO) return 'Correios';
  return '';
}

/* ---------- Busca nos finalizados antigos (sob demanda) ---------- */

const BUSCA_ANTIGOS = {
  // mesmas colunas da pesquisa da tela Acompanhamento - OUT (js/TelaAcompanhamento, BUSCA)
  CAMPOS: ['Pedido', 'Autorização Postagem', 'Código convertido', 'Parceiro_Nome', 'Pedido_Parceiro'],
  LIMITE: 300,
  MINIMO: 3,
  // consulta em massa (lista de pedidos): só Pedido e Pedido_Parceiro, valor exato
  CAMPOS_LISTA: ['Pedido', 'Pedido_Parceiro'],
  LIMITE_LISTA: 1000,
  // tela Acompanhamento - IN (js/TelaAcompanhamento, opções da tela IN): sem as colunas de parceiro
  CAMPOS_IN: ['Pedido', 'Autorização Postagem', 'Código convertido'],
  CAMPOS_LISTA_IN: ['Pedido']
};

/**
 * Chamada pela tela Acompanhamento - OUT (google.script.run): procura o termo (parte do texto, sem acento/
 * maiúsculas) nos finalizados que ficaram fora do Painel_JSON pelo corte de 25 dias. Só lê a base (sem trava).
 * Lista de pedidos (consulta em massa, termosMassaPainel_): valor exato no Pedido ou no Pedido_Parceiro, até LIMITE_LISTA.
 * Devolve JSON em texto: { linhas: [registro nas colunas do painel], total, limite, manuais: { PROTOCOLO: … } }.
 */
function painelBuscarAntigos(termo) {
  return buscarAntigosPainel_(termo, 'out');
}

// segmento: 'out' (Acompanhamento - OUT) ou 'in' (Acompanhamento - IN; painelBuscarAntigosIn em gs/PainelIn)
function buscarAntigosPainel_(termo, segmento) {
  const ehIn = segmento === 'in';
  const colunas = ehIn ? COLUNAS_ACOMPANHAMENTO_IN : COLUNAS_ACOMPANHAMENTO_OUT;
  const alvo = normalizarBuscaPainel_(termo);
  const lista = termosMassaPainel_(termo); // lista de pedidos: valor exato no Pedido ou no Pedido_Parceiro
  if (!lista && alvo.length < BUSCA_ANTIGOS.MINIMO) {
    throw new Error('Digite pelo menos ' + BUSCA_ANTIGOS.MINIMO + ' caracteres para buscar nos finalizados antigos.');
  }
  const aba = obterAba_();
  const fuso = aba.getParent().getSpreadsheetTimeZone();
  const ctx = contextoBasePainel_(aba, segmento);
  const limite = Date.now() - PAINEL_DADOS.DIAS_FINALIZADOS * 864e5;
  const campos = (ehIn ? BUSCA_ANTIGOS.CAMPOS_IN : BUSCA_ANTIGOS.CAMPOS).map(function (c) { return colunas.indexOf(c); }).filter(function (i) { return i >= 0; });
  const iProt = colunas.indexOf('Protocolo');
  const camposLista = (ehIn ? BUSCA_ANTIGOS.CAMPOS_LISTA_IN : BUSCA_ANTIGOS.CAMPOS_LISTA).map(function (c) { return colunas.indexOf(c); }).filter(function (i) { return i >= 0; });
  const conjunto = {};
  (lista || []).forEach(function (t) { conjunto[t] = true; });
  // confere só as colunas pesquisadas (texto como na tela) antes de montar a linha inteira (no IN são dezenas de milhares
  // de finalizados antigos; formatar as datas de todos levava segundos)
  const celula = function (r, k) {
    if (ctx.calculada && ctx.calculada[k]) return transportePainel_(ctx.iCodigo < 0 ? '' : r[ctx.iCodigo]);
    const i = ctx.pos[k];
    return i < 0 ? '' : valorParaTela_(r[i], fuso, ctx.soData[k]);
  };
  const passa = lista
    ? function (r) { return camposLista.some(function (k) { return conjunto[chaveMassaPainel_(celula(r, k))]; }); }
    : function (r) { return normalizarBuscaPainel_(campos.map(function (k) { return celula(r, k); }).join(' ')).indexOf(alvo) >= 0; };
  const maximo = lista ? BUSCA_ANTIGOS.LIMITE_LISTA : BUSCA_ANTIGOS.LIMITE;
  const linhas = [];
  const manuais = {};
  let total = 0;
  if (ctx.total) {
    aba.getRange(2, 1, ctx.total, ctx.largura).getValues().forEach(function (r) {
      if (!passa(r) || situacaoNoPainel_(r, ctx, limite) !== 'antigo') return;
      total++;
      if (linhas.length >= maximo) return;
      const reg = registroBasePainel_(r, ctx, fuso);
      linhas.push(reg);
      const chave = iProt >= 0 ? String(reg[iProt]).trim().toUpperCase() : '';
      if (chave && ctx.manual[chave]) manuais[chave] = publicoManual_(ctx.manual[chave]);
    });
  }
  return JSON.stringify({ linhas: linhas, total: total, limite: maximo, manuais: manuais });
}

/**
 * Consulta em massa (mesma regra de js/ConsultaMassa): 2 ou mais termos separados por linha, vírgula, ponto e
 * vírgula, tabulação ou espaço, e (havendo vírgula/ponto e vírgula) ou todos com algum número. Devolve os termos
 * (chaveMassaPainel_, sem repetir) ou null (pesquisa comum, parte do texto).
 */
function termosMassaPainel_(texto) {
  const t = String(texto == null ? '' : texto);
  const vistos = {};
  const termos = t.split(/[\s,;]+/).map(chaveMassaPainel_).filter(function (k) { if (!k || vistos[k]) return false; vistos[k] = true; return true; });
  if (termos.length < 2) return null;
  return /[,;]/.test(t) || termos.every(function (k) { return /\d/.test(k); }) ? termos : null;
}

function chaveMassaPainel_(v) {
  return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
}

// Igual à normalização da pesquisa no navegador: sem acento, minúsculas, sem espaços nas pontas
function normalizarBuscaPainel_(v) {
  return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/* ---------- Linhas: escopo e registro em texto ---------- */

// segmento: 'out' (padrão; Acompanhamento - OUT, kanbans) ou 'in' (Acompanhamento - IN, gs/PainelIn)
function contextoBasePainel_(aba, segmento) {
  const ehIn = segmento === 'in';
  const largura = aba.getLastColumn();
  const cabecalho = largura ? aba.getRange(1, 1, 1, largura).getValues()[0].map(normalizarTexto_) : [];
  const indice = function (nome) { return cabecalho.indexOf(normalizarTexto_(nome)); };
  // IN: COLUNAS_PAINEL_IN = as da tela + Assistencia_Tecnica_Nome (lida da coluna Assistencia_Tecnica, em texto)
  const nomes = ehIn ? COLUNAS_PAINEL_IN : COLUNAS_ACOMPANHAMENTO_OUT;
  const origem = function (n) { return ehIn && n === COLUNA_ASSISTENCIA_NOME_IN ? 'Assistencia_Tecnica' : n; };
  return {
    segmento: ehIn ? 'in' : 'out',
    nomes: nomes,
    calculada: nomes.map(function (n) { return ehIn && n === COLUNA_TRANSPORTE_IN; }), // não existe na base
    iCodigo: indice(CONFIG.PLANILHA.COL_CODIGO),
    largura: largura,
    total: Math.max(0, aba.getLastRow() - 1),
    pos: nomes.map(function (n) { return indice(origem(n)); }),
    simNao: nomes.map(function (n) { return SIM_NAO_ACOMPANHAMENTO_OUT.indexOf(n) >= 0; }),
    soData: nomes.map(function (n) { return SO_DATA_ACOMPANHAMENTO_OUT.indexOf(n) >= 0; }),
    fuso: aba.getParent().getSpreadsheetTimeZone(),
    manual: lerEstadoManual_().mapa, // finalizados manualmente (gs/EstadoManual)
    iChave: indice('Protocolo'),
    iPedido: indice('Pedido'),
    iParceiro: indice(FILTRO_ACOMPANHAMENTO_OUT),
    iStatus: indice('Status tracking'),
    iData: indice('Data Ocorrencia'),
    iLista: indice('Entrada_Lista'),
    semCorte: PAINEL_DADOS.PARCEIROS_SEM_CORTE.map(normalizarTexto_),
    // IN (vista Devoluções, dez/2026): entregue sem "Sim" na Entrada_Lista fica até entrar na Lista MSPC
    // (PAINEL_IN.DIAS_ENTREGUE_SEM_LISTA: 0 = sem limite; N = só os entregues dos últimos N dias)
    limiteSemListaIn: ehIn ? limiteEntregueSemListaIn_() : null,
    // IN: entregue com Assistencia_Tecnica preenchida já é finalizado (coluna Finalizados da Devoluções; corte de 25 dias)
    iAssist: ehIn && assistenciaFinalizaDevolucoes_() ? indice('Assistencia_Tecnica') : -1
  };
}

// colunas: PAINEL_DADOS.COLUNAS_RETORNO (padrão, Shopee) ou COLUNAS_RETORNO_AMAZON
function contextoRetornoPainel_(aba, colunas) {
  const nomes = colunas || PAINEL_DADOS.COLUNAS_RETORNO;
  const largura = aba.getLastColumn();
  const cabecalho = largura ? aba.getRange(1, 1, 1, largura).getValues()[0].map(normalizarTexto_) : [];
  return {
    largura: largura,
    total: Math.max(0, aba.getLastRow() - 1),
    pos: nomes.map(function (n) { return cabecalho.indexOf(normalizarTexto_(n)); })
  };
}

// Seção de uma aba de retorno no JSON: { secao: { existe, colunas, chave, linhas }, faltando: [colunas] }
function secaoRetornoPainel_(cfg, colunas, fuso) {
  const aba = obterAbaRetornoExtensao_(true, cfg);
  const ctx = aba ? contextoRetornoPainel_(aba, colunas) : null;
  const linhas = [];
  if (ctx && ctx.total) {
    aba.getRange(2, 1, ctx.total, ctx.largura).getValues().forEach(function (r) {
      if (ctx.pos[0] >= 0 && String(r[ctx.pos[0]]).trim()) linhas.push(registroRetornoPainel_(r, ctx, fuso));
    });
  }
  return {
    secao: { existe: !!aba, colunas: colunas, chave: colunas[0], linhas: linhas },
    faltando: aba ? colunas.filter(function (_, k) { return ctx.pos[k] < 0; }) : colunas.slice()
  };
}

// Seção da vista Amazon: { config, retorno, atendimento, faltando, erro }. Em erro, devolve tudo vazio e o motivo
function secaoAmazonPainel_(fuso) {
  return secaoMarketplacePainel_('Amazon', function () {
    const faltam = [['Amazon', typeof KANBAN_AMAZON], ['RetornoExtensao', typeof RETORNO_EXTENSAO_AMAZON], ['EstadoManual', typeof ATENDIMENTO_AMAZON]];
    return { faltam: faltam, montar: function () {
      return { atendimento: ATENDIMENTO_AMAZON, retorno: RETORNO_EXTENSAO_AMAZON, colunas: PAINEL_DADOS.COLUNAS_RETORNO_AMAZON,
        config: { kanban: KANBAN_AMAZON, pendente: REGRA_PENDENTE_AMAZON, parceiro: PARCEIRO_AMAZON,
          finalizaEntregue: typeof ENTREGUE_FINALIZA_AMAZON === 'undefined' ? 'lista' : ENTREGUE_FINALIZA_AMAZON } };
    } };
  }, fuso);
}

// Seção da vista MELI (Mercado Livre, dez/2026): mesmo formato da Amazon
function secaoMeliPainel_(fuso) {
  return secaoMarketplacePainel_('MELI', function () {
    const faltam = [['Meli', typeof KANBAN_MELI], ['RetornoExtensao', typeof RETORNO_EXTENSAO_MELI], ['EstadoManual', typeof ATENDIMENTO_MELI]];
    return { faltam: faltam, montar: function () {
      return { atendimento: ATENDIMENTO_MELI, retorno: RETORNO_EXTENSAO_MELI, colunas: PAINEL_DADOS.COLUNAS_RETORNO_MELI,
        config: { kanban: KANBAN_MELI, pendente: REGRA_PENDENTE_MELI, parceiro: PARCEIRO_MELI, finalizaEntregue: ENTREGUE_FINALIZA_MELI } };
    } };
  }, fuso);
}

// definicao() -> { faltam: [[script, typeof]], montar() -> { atendimento, retorno, colunas, config } }; as constantes de
// outros arquivos só são lidas aqui dentro (nunca no nível superior). Erro (script ausente/antigo…) não derruba o painel.
function secaoMarketplacePainel_(nome, definicao, fuso) {
  try {
    const def = definicao();
    const faltam = def.faltam.filter(function (p) { return p[1] === 'undefined'; }).map(function (p) { return p[0]; });
    if (faltam.length) throw new Error('script(s) ' + faltam.join(', ') + ' ausente(s) ou de versão antiga no projeto');
    const m = def.montar();
    const atendimento = {};
    const mapa = lerAtendimentoMarketplace_(m.atendimento).mapa;
    Object.keys(mapa).forEach(function (k) { atendimento[k] = publicoAtendimento_(mapa[k]); });
    const ret = secaoRetornoPainel_(m.retorno, m.colunas, fuso);
    return { config: m.config, retorno: ret.secao, atendimento: atendimento, faltando: ret.faltando, erro: '' };
  } catch (e) {
    const erro = mensagemErro_(e);
    console.warn('Painel_JSON: vista ' + nome + ' sem dados: ' + erro);
    return { config: null, retorno: null, atendimento: {}, faltando: [], erro: erro };
  }
}

/**
 * Seção das coletas das transportadoras (aba Base_Transportadora, gs/Transportadora): { secao: { existe, colunas, chave,
 * linhas }, faltando, erro }. Aba ausente = existe false (nada importado ainda). Erro não derruba o painel.
 */
function secaoTransportadoraPainel_(fuso) {
  const colunas = PAINEL_DADOS.COLUNAS_TRANSPORTADORA;
  const vazia = { existe: false, colunas: colunas, chave: colunas[0], linhas: [] };
  try {
    const nome = typeof TRANSPORTADORA === 'undefined' ? 'Base_Transportadora' : TRANSPORTADORA.aba;
    const ss = SpreadsheetApp.getActive();
    const aba = ss.getSheetByName(nome) || ss.getSheets().filter(function (a) { return normalizarTexto_(a.getName()) === normalizarTexto_(nome); })[0] || null;
    if (!aba) return { secao: vazia, faltando: [], erro: '' };
    const ctx = contextoRetornoPainel_(aba, colunas);
    const linhas = [];
    if (ctx.total && ctx.pos[0] >= 0) {
      aba.getRange(2, 1, ctx.total, ctx.largura).getValues().forEach(function (r) {
        if (String(r[ctx.pos[0]]).trim()) linhas.push(registroRetornoPainel_(r, ctx, fuso));
      });
    }
    return { secao: { existe: true, colunas: colunas, chave: colunas[0], linhas: linhas },
      faltando: colunas.filter(function (_, k) { return ctx.pos[k] < 0; }), erro: '' };
  } catch (e) {
    const erro = 'Base_Transportadora não lida: ' + mensagemErro_(e);
    console.warn('Painel_JSON: ' + erro);
    return { secao: vazia, faltando: [], erro: erro };
  }
}

// Aba de retorno editada → conjunto do registro e colunas do painel (null se não for uma delas)
function retornoDaAbaPainel_(nomeNormalizado) {
  if (ehAbaRetorno_(RETORNO_EXTENSAO, nomeNormalizado)) return { conjunto: 'retorno', colunas: PAINEL_DADOS.COLUNAS_RETORNO };
  if (typeof RETORNO_EXTENSAO_AMAZON !== 'undefined' && ehAbaRetorno_(RETORNO_EXTENSAO_AMAZON, nomeNormalizado)) return { conjunto: 'retornoAmazon', colunas: PAINEL_DADOS.COLUNAS_RETORNO_AMAZON };
  if (typeof RETORNO_EXTENSAO_MELI !== 'undefined' && ehAbaRetorno_(RETORNO_EXTENSAO_MELI, nomeNormalizado)) return { conjunto: 'retornoMeli', colunas: PAINEL_DADOS.COLUNAS_RETORNO_MELI };
  return null;
}

/**
 * 'fora' (de outro segmento: OUT = sem parceiro; IN = com parceiro), 'antigo' (finalizado há mais de 25 dias: só no
 * total) ou 'incluir'. Sem a coluna Parceiro_Nome, nada é OUT e tudo é IN.
 */
function situacaoNoPainel_(r, ctx, limite) {
  const parceiro = ctx.iParceiro < 0 ? '' : String(r[ctx.iParceiro] == null ? '' : r[ctx.iParceiro]).trim();
  if (!parceiro !== (ctx.segmento === 'in')) return 'fora';
  // finalizado manualmente: conta como finalizado; o corte de 25 dias vale a partir da data da ação
  const manual = ctx.iChave < 0 ? null : ctx.manual[chavePainel_(r[ctx.iChave], ctx.fuso)];
  if (manual) return manual.emMs && manual.emMs < limite ? 'antigo' : 'incluir';
  if (ctx.iStatus < 0 || !statusFinalizado_(r[ctx.iStatus])) return 'incluir';
  // só entrega de fato aguarda a Entrada_Lista; expirado/cancelado segue o corte de 25 dias em todos os parceiros
  const data = ctx.iData < 0 ? null : dataDoPainel_(r[ctx.iData]);
  if (entregueSemListaPainel_(r, ctx)) {
    if (ctx.segmento === 'in') return ctx.limiteSemListaIn && data && data.getTime() < ctx.limiteSemListaIn ? 'antigo' : 'incluir';
    if (ctx.semCorte.indexOf(normalizarTexto_(parceiro)) >= 0) return 'incluir';
  }
  return data && data.getTime() < limite ? 'antigo' : 'incluir';
}

// Entregue de fato (statusEntregue_) ainda sem "Sim" na Entrada_Lista (não entrou na Lista MSPC); no IN, também sem
// Assistencia_Tecnica (ctx.iAssist; com assistência já é finalizado na Devoluções)
function entregueSemListaPainel_(r, ctx) {
  return ctx.iStatus >= 0 && statusEntregue_(r[ctx.iStatus]) && (ctx.iLista < 0 || normalizarTexto_(r[ctx.iLista]) !== 'sim') &&
    !(ctx.iAssist >= 0 && String(r[ctx.iAssist] == null ? '' : r[ctx.iAssist]).trim());
}

// ASSISTENCIA_FINALIZA_DEVOLUCOES (gs/Devolucoes; sem o script ou a constante = true)
function assistenciaFinalizaDevolucoes_() {
  return typeof ASSISTENCIA_FINALIZA_DEVOLUCOES === 'undefined' ? true : !!ASSISTENCIA_FINALIZA_DEVOLUCOES;
}

// Corte dos entregues sem Lista MSPC do IN (null = sem limite)
function limiteEntregueSemListaIn_() {
  const dias = typeof PAINEL_IN === 'undefined' ? 0 : Number(PAINEL_IN.DIAS_ENTREGUE_SEM_LISTA || 0);
  return dias > 0 ? Date.now() - dias * 864e5 : null;
}

function registroBasePainel_(r, ctx, fuso) {
  return ctx.pos.map(function (i, k) {
    if (ctx.calculada && ctx.calculada[k]) return transportePainel_(ctx.iCodigo < 0 ? '' : r[ctx.iCodigo]);
    if (i < 0) return '';
    if (ctx.simNao[k]) return String(r[i] == null ? '' : r[i]).trim() ? 'Sim' : 'Não';
    return valorParaTela_(r[i], fuso, ctx.soData[k]);
  });
}

function registroRetornoPainel_(r, ctx, fuso) {
  return ctx.pos.map(function (i) { return i < 0 ? '' : valorParaTela_(r[i], fuso, false); });
}

// Chave do registro: o mesmo texto que a tela lê na coluna (Protocolo / Pedido_Shopee), em maiúsculas
function chavePainel_(v, fuso) {
  return String(valorParaTela_(v, fuso, false)).trim().toUpperCase();
}

// Data da planilha (Date ou texto dd/MM/aaaa [HH:mm[:ss]])
function dataDoPainel_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? null : v;
  const m = String(v == null ? '' : v).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  return m ? new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0)) : null;
}

/* ---------- Registro de alterações ---------- */

/**
 * Registra as linhas [primeira, primeira + qtd) da aba base. comRemocao: linha que saiu do painel (sem
 * parceiro / finalizado antigo) vira "remover" (edição manual); no tracking só entram as linhas do painel.
 */
// ctxPronto (ou segmento: 'out' padrão | 'in'): o registro é o do segmento (Registro_Alteracoes ou Registro_Alteracoes_IN)
function registrarLinhasBase_(aba, primeira, qtd, origem, comRemocao, ctxPronto, segmento) {
  if (qtd <= 0) return [];
  const fuso = aba.getParent().getSpreadsheetTimeZone();
  const ctx = ctxPronto || contextoBasePainel_(aba, segmento);
  if (ctx.iChave < 0) return [];
  const limite = Date.now() - PAINEL_DADOS.DIAS_FINALIZADOS * 864e5;
  const entradas = [];
  aba.getRange(primeira, 1, qtd, ctx.largura).getValues().forEach(function (r) {
    const chave = chavePainel_(r[ctx.iChave], fuso);
    if (!chave) return;
    if (situacaoNoPainel_(r, ctx, limite) === 'incluir') entradas.push(['base', 'gravar', chave, registroBasePainel_(r, ctx, fuso)]);
    else if (comRemocao) entradas.push(['base', 'remover', chave, null]);
  });
  return registrarAlteracoes_(entradas, origem, ctx.segmento === 'in' ? PAINEL_IN : PAINEL_DADOS);
}

// tipo: { conjunto, colunas } de retornoDaAbaPainel_ (padrão: Retorno_Extensão da Shopee)
function registrarLinhasRetorno_(aba, primeira, qtd, origem, tipo) {
  if (qtd <= 0) return [];
  const t = tipo || { conjunto: 'retorno', colunas: PAINEL_DADOS.COLUNAS_RETORNO };
  const fuso = aba.getParent().getSpreadsheetTimeZone();
  const ctx = contextoRetornoPainel_(aba, t.colunas);
  if (ctx.pos[0] < 0) return [];
  const entradas = [];
  aba.getRange(primeira, 1, qtd, ctx.largura).getValues().forEach(function (r) {
    const chave = chavePainel_(r[ctx.pos[0]], fuso);
    if (chave) entradas.push([t.conjunto, 'gravar', chave, registroRetornoPainel_(r, ctx, fuso)]);
  });
  return registrarAlteracoes_(entradas, origem);
}

// Para o tracking: falha no registro nunca interrompe o lote (fica pendente para a manutenção).
// O contexto (cabeçalho + Estado_Manual) é lido uma vez por execução, não a cada lote. segmento: 'out' (padrão) | 'in';
// o IN só registra se a tela IN já tiver dados (painelInAtivo_).
const ctxRegistroTracking_ = {};
function registrarLinhasBaseSeguro_(aba, primeira, qtd, origem, segmento) {
  const seg = segmento === 'in' ? 'in' : 'out';
  if (seg === 'in' && !painelInAtivo_()) return;
  try {
    if (!ctxRegistroTracking_[seg]) ctxRegistroTracking_[seg] = contextoBasePainel_(aba, seg);
    // cede a vez (dez/2026): trava ocupada por uma ação do painel → pendente (a regeneração no fim da execução resolve)
    comTravaRegistro_(TRAVA_REGISTRO.ESPERA_TRACKING_MS, function () { registrarLinhasBase_(aba, primeira, qtd, origem, false, ctxRegistroTracking_[seg]); },
      'Registro do tracking ' + seg.toUpperCase());
  } catch (e) {
    console.warn('Registro de alterações (' + seg + ') não gravado: ' + mensagemErro_(e));
    marcarPainelPendente_(seg === 'in' ? PAINEL_IN : PAINEL_DADOS);
  }
}

/**
 * entradas: [[conjunto (base|retorno|manual|atendimento), ação, chave, registro|null], …]. Grava as linhas e só depois
 * avança o nº. Devolve as entradas gravadas ([nº, conjunto, ação, chave, dados]).
 */
// dados: PAINEL_DADOS (padrão) ou PAINEL_IN (gs/PainelIn), cada um com o seu registro e o seu nº
function registrarAlteracoes_(entradas, origem, dados) {
  if (!entradas.length) return [];
  const cfg = dados || PAINEL_DADOS;
  const props = PropertiesService.getScriptProperties();
  let seq = Number(props.getProperty(cfg.SEQ_PROP) || 0);
  const agora = new Date();
  const linhas = entradas.map(function (e) {
    return [++seq, agora, e[0], e[1], e[2], e[3] ? JSON.stringify(e[3]) : '', origem || ''];
  });
  const aba = obterAbaPainel_(cfg.ABA_REGISTRO, cfg.CABECALHO_REGISTRO);
  const inicio = aba.getLastRow() + 1;
  garantirLinhasFolga_(aba, inicio + linhas.length - 1);
  aba.getRange(inicio, 1, linhas.length, linhas[0].length).setValues(linhas);
  props.setProperty(cfg.SEQ_PROP, String(seq));
  const gravadas = linhas.map(function (l) { return [l[0], l[2], l[3], l[4], l[5]]; }); // formato de lerAlteracoesPainel_
  guardarRegistroNoCache_(cfg, gravadas, linhas[0][0] - 1, seq); // a conferência de 30 s lê daqui (sem ler a aba)
  if (cfg === PAINEL_DADOS) espelharNoPainelIn_(entradas, origem);
  return gravadas;
}

// Ações por protocolo (finalizado manualmente, conferido) valem também para as telas do IN (Devoluções, dez/2026):
// vão para o Registro_Alteracoes_IN, se a tela IN já tiver dados. Falha: o IN fica pendente (a manutenção regera).
const CONJUNTOS_ESPELHO_IN = ['manual', 'conferido'];
function espelharNoPainelIn_(entradas, origem) {
  if (typeof PAINEL_IN === 'undefined' || !painelInAtivo_()) return;
  const doIn = entradas.filter(function (e) { return CONJUNTOS_ESPELHO_IN.indexOf(e[0]) >= 0; });
  if (!doIn.length) return;
  try {
    registrarAlteracoes_(doIn, origem, PAINEL_IN);
  } catch (e) {
    console.warn('Registro_Alteracoes_IN não gravado: ' + mensagemErro_(e));
    marcarPainelPendente_(PAINEL_IN);
  }
}

// [[nº, conjunto, ação, chave, dados], …] com nº > desde, em ordem
function lerAlteracoesPainel_(desde, dados) {
  const cfg = dados || PAINEL_DADOS;
  const aba = obterAbaPainel_(cfg.ABA_REGISTRO, cfg.CABECALHO_REGISTRO);
  const total = aba.getLastRow() - 1;
  if (total <= 0) return [];
  return aba.getRange(2, 1, total, 6).getValues()
    .filter(function (r) { return Number(r[0]) > desde; })
    .sort(function (a, b) { return Number(a[0]) - Number(b[0]); })
    .map(function (r) { return [Number(r[0]), String(r[2]), String(r[3]), String(r[4]), String(r[5] || '')]; });
}

// Depois de regerar: tira do registro o que já está no JSON (nº <= ate). Dez/2026: lê só a coluna do nº; as linhas são
// acrescentadas em ordem (sempre com a trava), então as que saem são as do começo: apaga o bloco do começo de uma vez
// (tudo = só limpa o conteúdo). Fora de ordem (não deveria acontecer) → o jeito antigo (lê tudo e regrava o que fica).
function limparRegistroPainel_(ate, dados) {
  const cfg = dados || PAINEL_DADOS;
  const aba = obterAbaPainel_(cfg.ABA_REGISTRO, cfg.CABECALHO_REGISTRO);
  const total = aba.getLastRow() - 1;
  if (total > 0) {
    const largura = cfg.CABECALHO_REGISTRO.length;
    const nums = aba.getRange(2, 1, total, 1).getValues().map(function (r) { return Number(r[0]); });
    let saem = 0;
    while (saem < total && nums[saem] <= ate) saem++;
    const emOrdem = nums.slice(saem).every(function (n) { return !(n <= ate); });
    if (!emOrdem) {
      const ficam = aba.getRange(2, 1, total, largura).getValues().filter(function (r) { return Number(r[0]) > ate; });
      aba.getRange(2, 1, total, largura).clearContent();
      if (ficam.length) aba.getRange(2, 1, ficam.length, largura).setValues(ficam);
    } else if (saem === total) {
      aba.getRange(2, 1, total, largura).clearContent();
    } else if (saem > 0) {
      aba.deleteRows(2, saem);
    }
  }
  podarRegistroNoCache_(cfg, ate);
}

/* ---------- Registro no cache (dez/2026): a conferência de 30 s de cada painel não lê a aba ---------- */

/*
 * Cada gravação no registro (sempre com a trava do registro) também vai para o CacheService: um bloco por gravação
 * (chave <prefixo>_<1º nº>, até ~90 mil caracteres) e uma meta { base, ate, blocos: [[chave, de, ate], …] } que garante
 * que o cache tem TODAS as alterações com nº em (base, ate]. A conferência (lerAlteracoesRapido_) usa o cache se
 * ele cobre o pedido (desde >= base e ate >= o último nº das propriedades) e todos os blocos ainda existem; senão lê a
 * aba como antes. Gravação que achou a meta fora de sequência (cache perdido/expirado) recomeça a meta a partir dela.
 */
const REGISTRO_CACHE = { PREFIXO: 'REGC_', TTL_S: 6 * 60 * 60, MAX_BLOCO: 90000, MAX_BLOCOS: 300 };

function chaveCacheRegistro_(cfg) { return REGISTRO_CACHE.PREFIXO + cfg.SEQ_PROP; }

function lerMetaRegistroCache_(cache, km) {
  try { return JSON.parse(cache.get(km) || 'null'); } catch (e) { return null; }
}

// entradas: [[nº, conjunto, ação, chave, dados], …] em ordem; seqAntes = último nº antes delas; seqDepois = último delas
function guardarRegistroNoCache_(cfg, entradas, seqAntes, seqDepois) {
  const km = chaveCacheRegistro_(cfg);
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
    let meta = lerMetaRegistroCache_(cache, km);
    if (!meta || Number(meta.ate) !== seqAntes || !Array.isArray(meta.blocos)) meta = { base: seqAntes, ate: seqAntes, blocos: [] };
    const valores = {};
    let atual = [], tam = 2;
    const fechar = function () {
      if (!atual.length) return;
      const k = km + '_' + atual[0][0];
      valores[k] = JSON.stringify(atual);
      meta.blocos.push([k, atual[0][0], atual[atual.length - 1][0]]);
      atual = []; tam = 2;
    };
    entradas.forEach(function (e) {
      const t = JSON.stringify(e).length + 1;
      if (atual.length && tam + t > REGISTRO_CACHE.MAX_BLOCO) fechar();
      atual.push(e); tam += t;
    });
    fechar();
    meta.ate = seqDepois;
    while (meta.blocos.length > REGISTRO_CACHE.MAX_BLOCOS) meta.base = meta.blocos.shift()[2];
    cache.putAll(valores, REGISTRO_CACHE.TTL_S);
    cache.put(km, JSON.stringify(meta), REGISTRO_CACHE.TTL_S); // por último
  } catch (e) {
    console.warn('Registro no cache não atualizado (' + cfg.ABA_REGISTRO + '): ' + mensagemErro_(e));
    try { if (cache) cache.remove(km); } catch (x) { /* a leitura cai na aba: ate < último nº */ }
  }
}

// depois de regerar (com a trava): blocos já dentro do JSON saem da meta
function podarRegistroNoCache_(cfg, ate) {
  try {
    const cache = CacheService.getScriptCache();
    const km = chaveCacheRegistro_(cfg);
    const meta = lerMetaRegistroCache_(cache, km);
    if (!meta || !Array.isArray(meta.blocos) || ate <= Number(meta.base) || ate > Number(meta.ate)) return;
    const saem = meta.blocos.filter(function (b) { return b[2] <= ate; });
    if (!saem.length) return;
    meta.blocos = meta.blocos.filter(function (b) { return b[2] > ate; });
    meta.base = saem[saem.length - 1][2];
    cache.put(km, JSON.stringify(meta), REGISTRO_CACHE.TTL_S);
    cache.removeAll(saem.map(function (b) { return b[0]; }));
  } catch (e) { /* a meta continua válida (só maior) */ }
}

// alterações com nº > desde: do cache quando ele cobre tudo; senão da aba (lerAlteracoesPainel_)
function lerAlteracoesRapido_(desde, seqAtual, dados) {
  const cfg = dados || PAINEL_DADOS;
  try {
    const cache = CacheService.getScriptCache();
    const meta = lerMetaRegistroCache_(cache, chaveCacheRegistro_(cfg));
    if (meta && Array.isArray(meta.blocos) && Number(meta.ate) >= seqAtual && desde >= Number(meta.base)) {
      const chaves = meta.blocos.filter(function (b) { return b[2] > desde; }).map(function (b) { return b[0]; });
      const partes = chaves.length ? cache.getAll(chaves) : {};
      if (chaves.every(function (k) { return partes[k] != null; })) {
        const out = [];
        chaves.forEach(function (k) { JSON.parse(partes[k]).forEach(function (e) { if (e[0] > desde) out.push(e); }); });
        return out;
      }
    }
  } catch (e) {
    console.warn('Registro no cache ilegível (' + cfg.ABA_REGISTRO + '): ' + mensagemErro_(e));
  }
  return lerAlteracoesPainel_(desde, cfg);
}

/**
 * Trava curta do registro de alterações e das ações do painel (LockService do documento), separada da
 * trava do script, que o tracking/cruzamentos/importação seguram por minutos. Assim uma ação no painel
 * (ex.: forçar finalizado) funciona durante a atualização: as duas só disputam o instante de gravar no
 * registro. Quem segura a trava do script também pode pegar esta (ordem fixa: script -> documento).
 *
 * Dez/2026 (erro "Outra alteração está sendo salva agora" frequente): dentro da trava só se grava; as leituras
 * grandes (base, abas de retorno) são feitas antes, fora dela. rotulo = quem segura (ex.: "Forçar finalizado"):
 * vai para o CacheService enquanto a trava estiver com ele, e quem não conseguir a trava recebe na mensagem
 * "(ocupada por <rotulo> há N s)". Espera ou posse acima de TRAVA_REGISTRO.AVISO_MS vão para o registro de execuções.
 * Processos de fundo (registro do tracking, limpeza do registro) usam ESPERA_FUNDO_MS: cedem a vez às pessoas.
 */
const MSG_REGISTRO_OCUPADO = 'Outra alteração está sendo salva agora. Tente de novo em instantes.';
const TRAVA_REGISTRO = { DONO_CACHE: 'TRAVA_REGISTRO_DONO', AVISO_MS: 3000, ESPERA_FUNDO_MS: 2000, ESPERA_TRACKING_MS: 5000 };
function comTravaRegistro_(esperaMs, fn, rotulo) {
  const nome = String(rotulo || 'outro processo');
  const lock = LockService.getDocumentLock() || LockService.getScriptLock(); // documento: script ligado à planilha
  const t0 = Date.now();
  if (!lock.tryLock(esperaMs)) {
    const dono = donoTravaRegistro_();
    console.warn('Trava do registro: ' + nome + ' desistiu depois de ' + segundosTrava_(Date.now() - t0) + (dono ? ' (ocupada por ' + dono + ')' : '') + '.');
    throw new Error(dono ? MSG_REGISTRO_OCUPADO.replace('agora.', 'agora (ocupada por ' + dono + ').') : MSG_REGISTRO_OCUPADO);
  }
  const espera = Date.now() - t0, t1 = Date.now();
  marcarDonoTravaRegistro_(nome, t1);
  try {
    return fn();
  } finally {
    const segurou = Date.now() - t1;
    limparDonoTravaRegistro_();
    lock.releaseLock();
    if (espera > TRAVA_REGISTRO.AVISO_MS || segurou > TRAVA_REGISTRO.AVISO_MS) {
      console.warn('Trava do registro: ' + nome + ' esperou ' + segundosTrava_(espera) + ' e segurou ' + segundosTrava_(segurou) + '.');
    }
  }
}

function segundosTrava_(ms) { return (ms / 1000).toFixed(1).replace('.', ',') + ' s'; }

function marcarDonoTravaRegistro_(nome, desde) {
  try { CacheService.getScriptCache().put(TRAVA_REGISTRO.DONO_CACHE, JSON.stringify({ nome: nome, desde: desde }), 600); } catch (e) { /* só diagnóstico */ }
}

function limparDonoTravaRegistro_() {
  try { CacheService.getScriptCache().remove(TRAVA_REGISTRO.DONO_CACHE); } catch (e) { /* expira sozinho */ }
}

// "Forçar finalizado, há 40 s" (ou '' sem informação)
function donoTravaRegistro_() {
  try {
    const d = JSON.parse(CacheService.getScriptCache().get(TRAVA_REGISTRO.DONO_CACHE) || 'null');
    if (!d || !d.nome) return '';
    return d.nome + ', há ' + Math.max(0, Math.round((Date.now() - Number(d.desde || Date.now())) / 1000)) + ' s';
  } catch (e) { return ''; }
}

function marcarPainelPendente_(dados) {
  try { PropertiesService.getScriptProperties().setProperty((dados || PAINEL_DADOS).PENDENTE_PROP, String(Date.now())); } catch (e) { /* sem saída */ }
}

/* ---------- Edição manual (gatilho simples) ---------- */

/**
 * Edição manual na aba base ou numa aba de retorno (Shopee/Amazon): registra as linhas editadas (chegam aos painéis em até 30 s).
 * Cabeçalho editado, bloco grande ou trava ocupada: marca pendente e a manutenção regera o JSON.
 * (Gravações feitas pelo próprio script não disparam onEdit; elas registram ou regeram direto.)
 */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    const aba = e.range.getSheet();
    const nome = normalizarTexto_(aba.getName());
    const ehBase = nome === normalizarTexto_(CONFIG.PLANILHA.ABA);
    const retorno = ehBase ? null : retornoDaAbaPainel_(nome);
    if (!ehBase && !retorno) return;

    if (ehBase && typeof marcarIndiceRecebimentoPendente_ === 'function') marcarIndiceRecebimentoPendente_(true); // índice do Recebimento
    const primeira = Math.max(2, e.range.getRow());
    const qtd = e.range.getLastRow() - primeira + 1;
    // a aba base também alimenta a tela IN (linhas sem parceiro), se ela já tiver dados
    const comIn = ehBase && painelInAtivo_();
    const pendente = function () { marcarPainelPendente_(); if (comIn) marcarPainelPendente_(PAINEL_IN); };
    if (e.range.getRow() === 1) pendente(); // cabeçalho mudou: a manutenção regera
    if (qtd <= 0) return;
    if (qtd > PAINEL_DADOS.MAX_LINHAS_EDICAO) { pendente(); return; }

    // trava curta do registro (não a do script): edição durante o tracking também é registrada.
    // Linha que trocou de segmento (ganhou ou perdeu parceiro) sai de um registro ("remover") e entra no outro.
    try {
      comTravaRegistro_(3000, function () {
        if (ehBase) {
          registrarLinhasBase_(aba, primeira, qtd, 'edicao', true);
          if (comIn) registrarLinhasBase_(aba, primeira, qtd, 'edicao', true, null, 'in');
        } else registrarLinhasRetorno_(aba, primeira, qtd, 'edicao', retorno);
      }, 'Edição na planilha');
    } catch (erro) {
      pendente(); // gatilho simples: nunca interrompe a edição
    }
  } catch (erro) {
    marcarPainelPendente_();
  }
}

/* ---------- Leitura do JSON (cache do servidor ou aba) ---------- */

// dados: PAINEL_DADOS (padrão) ou PAINEL_IN (gs/PainelIn)
function lerJsonPainel_(versao, dados) {
  const cfg = dados || PAINEL_DADOS;
  const cache = CacheService.getScriptCache();
  try {
    const metaTexto = cache.get(cfg.CACHE + versao + '_meta');
    if (metaTexto) {
      const meta = JSON.parse(metaTexto);
      const chaves = [];
      for (let i = 0; i < meta.pedacos; i++) chaves.push(cfg.CACHE + versao + '_' + i);
      const partes = cache.getAll(chaves);
      if (chaves.every(function (k) { return partes[k] != null; })) {
        return { meta: meta, dados: chaves.map(function (k) { return partes[k]; }).join('') };
      }
    }
  } catch (e) {
    console.warn('Cache do ' + cfg.ABA_JSON + ' ilegível: ' + mensagemErro_(e));
  }

  const aba = obterAbaPainel_(cfg.ABA_JSON, null);
  const total = aba.getLastRow();
  if (!total) throw new Error('Os dados do painel ainda não foram gerados.');
  const valores = aba.getRange(1, 1, total, 1).getValues();
  const meta = JSON.parse(String(valores[0][0]));
  const pedacos = valores.slice(1, 1 + meta.pedacos).map(function (r) { return String(r[0]).slice(1); });
  const texto = pedacos.join('');
  if (pedacos.length !== meta.pedacos || texto.length !== meta.tamanho) {
    throw new Error('Os dados do painel estão sendo regerados. Tente de novo em instantes.');
  }
  guardarJsonNoCache_(meta, pedacos, cfg);
  return { meta: meta, dados: texto };
}

function guardarJsonNoCache_(meta, pedacos, dados) {
  const cfg = dados || PAINEL_DADOS;
  try {
    const valores = {};
    pedacos.forEach(function (p, i) { valores[cfg.CACHE + meta.versao + '_' + i] = p; });
    const cache = CacheService.getScriptCache();
    cache.putAll(valores, PAINEL_DADOS.CACHE_TTL_S);
    cache.put(cfg.CACHE + meta.versao + '_meta', JSON.stringify(meta), PAINEL_DADOS.CACHE_TTL_S); // por último
  } catch (e) {
    console.warn(cfg.ABA_JSON + ' não guardado no cache: ' + mensagemErro_(e));
  }
}

/* ---------- Abas ocultas e acionador ---------- */

// Aba oculta do painel (criada se faltar: texto puro, protegida com aviso, oculta)
function obterAbaPainel_(nome, cabecalho) {
  const ss = CONFIG.PLANILHA.ID ? SpreadsheetApp.openById(CONFIG.PLANILHA.ID) : SpreadsheetApp.getActiveSpreadsheet();
  let aba = ss.getSheetByName(nome);
  if (aba) {
    // a limpeza de colunas vazias (gs/LimpezaPlanilha) pode ter excluído uma coluna do cabeçalho ainda sem título
    // (ex.: "Comentário" na aba Eventos antiga): garante a largura antes de gravar por posição
    if (cabecalho) garantirColunasAba_(aba, cabecalho.length);
    return aba;
  }
  aba = ss.insertSheet(nome);
  aba.getRange(1, 1, aba.getMaxRows(), aba.getMaxColumns()).setNumberFormat('@');
  if (cabecalho) {
    aba.getRange(1, 1, 1, cabecalho.length).setValues([cabecalho]).setFontWeight('bold');
    aba.setFrozenRows(1);
  }
  try { aba.protect().setDescription('Gerada pelo script (dados do painel). Não editar.').setWarningOnly(true); } catch (e) { /* sem permissão */ }
  aba.hideSheet();
  return aba;
}

function garantirColunasAba_(aba, ultimaColuna) {
  const faltam = ultimaColuna - aba.getMaxColumns();
  if (faltam > 0) aba.insertColumnsAfter(aba.getMaxColumns(), faltam);
}

function garantirLinhas_(aba, ultimaLinha) {
  const faltam = ultimaLinha - aba.getMaxRows();
  if (faltam > 0) aba.insertRowsAfter(aba.getMaxRows(), faltam);
}

// Abas que só recebem linhas no fim, dentro da trava do registro (registro, Eventos, Estado_Manual, atendimentos):
// insere com folga (500 linhas vazias) para quase nunca inserir linhas com a trava na mão (dez/2026)
const FOLGA_LINHAS = 500;
function garantirLinhasFolga_(aba, ultimaLinha) {
  const faltam = ultimaLinha - aba.getMaxRows();
  if (faltam > 0) aba.insertRowsAfter(aba.getMaxRows(), Math.max(faltam, FOLGA_LINHAS));
}

/**
 * Um só acionador de manutenção (manterPainelDados, a cada MANUTENCAO.MIN min; dez/2026): troca o de 30 min antigo
 * (intervalo guardado em MANUTENCAO.PROP_MIN) e apaga o manterPainelIn (o IN entrou na mesma manutenção).
 * Chamado pela própria manutenção e por toda regeneração (OUT e IN). Só enxerga os acionadores da conta que executa.
 */
function garantirManutencaoPainel_() {
  const props = PropertiesService.getScriptProperties();
  const intervaloAtual = Number(props.getProperty(MANUTENCAO.PROP_MIN) || 0);
  let existe = false;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    const f = t.getHandlerFunction();
    if (f === 'manterPainelIn') { ScriptApp.deleteTrigger(t); return; }
    if (f !== PAINEL_DADOS.MANUTENCAO) return;
    if (existe || intervaloAtual !== MANUTENCAO.MIN) { ScriptApp.deleteTrigger(t); return; } // intervalo antigo ou repetido
    existe = true;
  });
  if (existe) return;
  ScriptApp.newTrigger(PAINEL_DADOS.MANUTENCAO).timeBased().everyMinutes(MANUTENCAO.MIN).create();
  props.setProperty(MANUTENCAO.PROP_MIN, String(MANUTENCAO.MIN));
}
