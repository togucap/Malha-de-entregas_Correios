/**
 * Cadeia de atualização (ordem de dez/2026): importa os protocolos (e as abas Retorno_Extensão_Shopee/Amazon/Meli e a
 * Base_Correios, do Consolidado_Correios) e, em seguida, dispara sozinha
 *   1) relatórios antes do tracking (Anymarket OUT: Parceiro_Nome e Pedido_Parceiro; Ordem de serviço × Base_Correios:
 *      Nome do produto e Número do Pedido) -> 2) tracking ->
 *   3) relatórios depois do tracking (itens de CRUZAMENTOS com aposTracking: Ordem de serviço, que cruza pedido +
 *      rastreio e precisa do "Código convertido" já atualizado, e Lista MSPC, que depende dela)
 *   -> 4) Pedido das abas Retorno_Extensão (Shopee, Amazon, Meli) pelo Satélite Anymarket, se estiver em dia (fase 4,
 *   dez/2026; gs/CruzamentoShopee) -> 5) Payload_Tracking
 *   -> 6) limpeza: exclui as colunas vazias de todas as abas (gs/LimpezaPlanilha; limite de células do Sheets).
 * Antes de dez/2026 os três relatórios rodavam antes do tracking: a Ordem de serviço comparava rastreios ainda não
 * convertidos e dava falsos positivos/negativos.
 * Cada etapa roda nas suas próprias execuções (com as continuações automáticas de sempre); quando
 * uma termina, chama avancarCadeia_() e a próxima começa ~1 min depois (gatilho continuarCadeia).
 * Na cadeia o tracking não gera o Payload_Tracking (cadeiaNaEtapa_): ele sai na última etapa, com a assistência
 * técnica e a Entrada_Lista já cruzadas. Tracking avulso (menu, acionador, painel) continua gerando no fim do ciclo.
 *
 * Entradas:
 * - menu Correios › "Importar protocolos e atualizar tudo" (menuImportarProtocolos, Importacao.gs);
 * - gatilho de tempo criado no Apps Script para executarCadeiaCompleta (ex.: todo dia às 7h);
 * - botões do painel (acaoPainel).
 * Estado da cadeia em PAINEL_STATUS_cadeia: { estado, etapa: importacao|cruzamentos|tracking|cruzamentosFinais|pedidos|json|limpeza|concluida,
 *   inicio, fim, origem, alertas: [texto] }.
 * Importação com erro para a cadeia (a base não mudou); erro nos relatórios não impede as etapas seguintes
 * (a cadeia termina como "alerta").
 */

const FUNCAO_CONTINUAR_CADEIA = 'continuarCadeia';
const PROXIMA_ETAPA_CADEIA = { importacao: 'cruzamentos', cruzamentos: 'tracking', tracking: 'cruzamentosFinais', cruzamentosFinais: 'pedidos', pedidos: 'json', json: 'limpeza', limpeza: null };
const NOMES_ETAPA_CADEIA = {
  cruzamentos: 'relatórios antes do tracking (Anymarket e Ordem de serviço × Base_Correios)',
  tracking: 'tracking',
  cruzamentosFinais: 'relatórios depois do tracking (Ordem de serviço e Lista MSPC)',
  pedidos: 'Pedido das abas de retorno (Shopee, Amazon e Mercado Livre, pelo Satélite Anymarket)',
  json: 'Payload_Tracking',
  limpeza: 'limpeza das colunas vazias'
};

// ids dos relatórios de cada etapa da cadeia (aposTracking em CRUZAMENTOS); lido dentro das funções
function relatoriosDaEtapa_(etapa) {
  return CRUZAMENTOS.filter(function (c) { return etapa === 'cruzamentosFinais' ? !!c.aposTracking : !c.aposTracking; })
    .map(function (c) { return c.id; });
}

// A cadeia está em andamento nesta etapa? (ex.: o tracking da cadeia deixa o Payload_Tracking para a última etapa)
function cadeiaNaEtapa_(etapa) {
  const c = lerStatus_('cadeia');
  return c.estado === 'executando' && c.etapa === etapa;
}

// Gatilho de tempo (o objeto do evento identifica a origem) ou chamada direta com origem em texto
function executarCadeiaCompleta(e) {
  const origem = typeof e === 'string' ? e : 'gatilho';
  const atual = lerStatus_('cadeia');
  const todos = {};
  PROCESSOS_PAINEL.forEach(function (p) { todos[p] = lerStatus_(p); });
  // o próprio gatilho do painel que disparou esta execução já foi apagado; só barra se a cadeia estiver mesmo viva
  if (atual.estado === 'executando' && processoVivo_('cadeia', atual, nomesGatilhos_(), todos)) {
    return 'Já existe uma cadeia em andamento (etapa: ' + atual.etapa + ').';
  }

  removerGatilhos_(FUNCAO_CONTINUAR_CADEIA);
  gravarStatus_('cadeia', {
    estado: 'executando', etapa: 'importacao', inicio: Date.now(), fim: null, origem: origem, alertas: [], limpeza: null,
    tentativasImportacao: 0, mensagem: 'Importando protocolos.'
  });
  return etapaImportacaoCadeia_(origem);
}

// Trava ocupada (ex.: tracking do IN ou de um acionador avulso) ou rodada de relatórios avulsa na hora da importação:
// a cadeia espera e tenta de novo a cada ~1 min, até este limite (dez/2026; antes parava na importação com erro)
const MAX_ESPERAS_IMPORTACAO_CADEIA = 120;

// Etapa 1 da cadeia: protocolos + abas Retorno_Extensão, Base_Correios e Base_Transportadora (executarCadeiaCompleta e,
// depois de uma espera pela trava, continuarCadeia)
function etapaImportacaoCadeia_(origem) {
  // uma regeneração do Painel_JSON no fim da etapa, em vez de uma por importação (dez/2026; gs/PainelDados)
  const adiar = typeof comRegeneracaoAdiada_ === 'function' ? comRegeneracaoAdiada_ : function (fn) { return fn(); };
  let imp, ret, retAmazon, retMeli, correios, transp;
  adiar(function () {
    imp = executarImportacao_(origem === 'gatilho' ? 'cadeia (gatilho)' : 'cadeia');
    if (!imp.ok) return;
    // abas Retorno_Extensão_Shopee, _Amazon e _Meli (JSON das extensões): rápidas; erro vira alerta e a cadeia segue
    ret = importarRetornoExtensao_(RETORNO_EXTENSAO);
    retAmazon = importarRetornoExtensao_(RETORNO_EXTENSAO_AMAZON);
    // Mercado Livre (dez/2026): script RetornoExtensao antigo (sem RETORNO_EXTENSAO_MELI) = alerta, a cadeia segue
    retMeli = typeof RETORNO_EXTENSAO_MELI !== 'undefined' ? importarRetornoExtensao_(RETORNO_EXTENSAO_MELI)
      : { ok: false, msg: 'Retorno_Extensão_Meli não atualizada: script RetornoExtensao antigo no projeto.' };
    // aba Base_Correios (Consolidado_Correios): antes dos relatórios, que a cruzam com a Ordem de serviço; erro vira alerta
    correios = typeof importarBaseCorreios_ === 'function' ? importarBaseCorreios_('cadeia')
      : { ok: false, msg: 'Base_Correios não atualizada: script BaseCorreios ausente no projeto.' };
    // aba Base_Transportadora (coletas das transportadoras, outra planilha): só se a versão da origem mudou; erro vira alerta.
    // Sem regerar o painel aqui (semPainel): entra na regeneração única do fim da etapa
    transp = typeof importarTransportadora_ === 'function' ? importarTransportadora_({ forcar: false, origem: 'cadeia', semPainel: true })
      : { ok: true, msg: '' };
    if (transp.importou && typeof regerarPainelDadosSeguro_ === 'function') regerarPainelDadosSeguro_('coletas das transportadoras');
  });
  if (!imp.ok) {
    const ocupada = imp.msg === MSG_OCUPADO || !!PropertiesService.getScriptProperties().getProperty(CRUZ_ESTADO_PROP);
    const tentativas = Number(lerStatus_('cadeia').tentativasImportacao || 0) + 1;
    if (ocupada && tentativas <= MAX_ESPERAS_IMPORTACAO_CADEIA) {
      gravarStatus_('cadeia', { tentativasImportacao: tentativas,
        mensagem: 'Aguardando outra execução terminar para importar os protocolos (tentativa ' + tentativas + ' de ' + MAX_ESPERAS_IMPORTACAO_CADEIA + '): ' + imp.msg });
      agendarGatilho_(FUNCAO_CONTINUAR_CADEIA, CONFIG.PLANILHA.ESPERA_CONTINUACAO_MS);
      return 'Importação: ' + comPonto_(imp.msg) + ' A cadeia tenta de novo em ~1 min.';
    }
    gravarStatus_('cadeia', { estado: 'erro', fim: Date.now(), mensagem: 'Parou na importação: ' + imp.msg +
      (ocupada ? ' (esperou ' + MAX_ESPERAS_IMPORTACAO_CADEIA + ' tentativas)' : '') });
    return 'Importação: ' + comPonto_(imp.msg) + ' A cadeia parou (relatórios e tracking não foram iniciados).';
  }
  gravarStatus_('cadeia', { mensagem: 'Importação: ' + correios.msg });
  const alertas = [ret, retAmazon, retMeli, correios, transp].filter(function (r) { return !r.ok; }).map(function (r) { return r.msg; });
  avancarCadeia_('importacao', alertas.length ? alertas.join(' | ') : null);
  return 'Importação: ' + imp.msg + ' ' + ret.msg + ' ' + retAmazon.msg + ' ' + retMeli.msg + ' ' + correios.msg + (transp.msg ? ' ' + transp.msg : '') +
    ' Em seguida, sozinho: Anymarket e Ordem de serviço × Base_Correios → tracking → Ordem de serviço e Lista MSPC → Pedido das abas de retorno → Payload_Tracking → limpeza das colunas vazias (acompanhe no painel, vista Cruzamentos).';
}

/**
 * Uma etapa terminou: agenda a próxima (ou encerra a cadeia). Ignora se não há cadeia nessa etapa
 * (ex.: tracking terminado por um gatilho avulso enquanto a cadeia ainda está nos relatórios).
 * alerta = texto do problema parcial da etapa (a cadeia segue, mas termina como "alerta").
 */
function avancarCadeia_(etapa, alerta) {
  const c = lerStatus_('cadeia');
  if (c.estado !== 'executando' || c.etapa !== etapa) return;
  const alertas = (c.alertas || []).concat(alerta ? [alerta] : []);
  const proxima = PROXIMA_ETAPA_CADEIA[etapa];
  if (!proxima) {
    gravarStatus_('cadeia', {
      estado: alertas.length ? 'alerta' : 'ok', etapa: 'concluida', fim: Date.now(), alertas: alertas,
      mensagem: (alertas.length ? 'Concluída com alerta: ' + alertas.join(' | ') : 'Cadeia concluída: protocolos, Base_Correios, Anymarket, tracking, Ordem de serviço, Lista MSPC, Pedido das abas de retorno e Payload_Tracking atualizados.') +
        (c.limpeza ? ' Limpeza: ' + c.limpeza : '')
    });
    removerGatilhos_(FUNCAO_CONTINUAR_CADEIA);
    // sinais dos satélites que esperavam esta cadeia terminar (gs/Sinais): nova conferência em ~1 min
    if (typeof aoTerminarCadeiaSinais_ === 'function') aoTerminarCadeiaSinais_();
    return;
  }
  gravarStatus_('cadeia', {
    etapa: proxima, alertas: alertas,
    mensagem: 'Próxima etapa: ' + (NOMES_ETAPA_CADEIA[proxima] || proxima) + ' (começa em ~1 min).'
  });
  agendarGatilho_(FUNCAO_CONTINUAR_CADEIA, CONFIG.PLANILHA.ESPERA_CONTINUACAO_MS);
}

// Gatilho de uso único: começa a etapa atual da cadeia
function continuarCadeia(e) {
  removerGatilhos_(FUNCAO_CONTINUAR_CADEIA, e && e.triggerUid);
  const c = lerStatus_('cadeia');
  if (c.estado !== 'executando') return;

  let msg;
  if (c.etapa === 'importacao') {
    // a importação encontrou a trava ocupada: tenta de novo (etapaImportacaoCadeia_ reagenda sozinha)
    console.log('Cadeia (importacao): ' + etapaImportacaoCadeia_(c.origem));
    return;
  }
  if (c.etapa === 'cruzamentos' || c.etapa === 'cruzamentosFinais') {
    const ids = relatoriosDaEtapa_(c.etapa);
    const depois = {};
    if (c.etapa === 'cruzamentos') relatoriosDaEtapa_('cruzamentosFinais').forEach(function (id) { depois[id] = 'Na fila da cadeia: depois do tracking.'; });
    msg = ids.length
      ? iniciarCruzamentos_('cadeia', { ids: ids, etapaCadeia: c.etapa, depois: depois })
      : (avancarCadeia_(c.etapa), 'Nenhum relatório nesta etapa.');
  } else if (c.etapa === 'tracking') {
    msg = executarComLock_(false, false, 'cadeia');
  } else if (c.etapa === 'pedidos') {
    // Pedido das abas de retorno pelo Satélite Anymarket (fase 4); script CruzamentoShopee antigo = pula com alerta
    if (typeof etapaPedidosCadeia_ === 'function') {
      gravarStatus_('cadeia', { mensagem: 'Cruzando o Pedido das abas de retorno (Shopee, Amazon e Mercado Livre).' });
      msg = etapaPedidosCadeia_();
    } else {
      msg = 'Pedido das abas de retorno não cruzado: script CruzamentoShopee antigo no projeto.';
      avancarCadeia_('pedidos', msg);
    }
  } else if (c.etapa === 'json') {
    // última etapa: Payload_Tracking com o tracking, a assistência técnica e a Entrada_Lista já atualizados
    let alerta = null;
    try {
      msg = gerarPayloadTracking('cadeia');
    } catch (e) {
      alerta = 'Payload_Tracking não gerado (' + mensagemErro_(e).replace(/^Payload_Tracking:\s*/, '').replace(/\.$/, '') + ')';
      msg = alerta;
    }
    avancarCadeia_('json', alerta);
  } else if (c.etapa === 'limpeza') {
    // depois de tudo gravado: exclui as colunas vazias de todas as abas (limite de 10 milhões de células)
    const r = typeof limparColunasVazias_ === 'function' ? limparColunasVazias_('cadeia')
      : { ok: false, msg: 'Limpeza de colunas não feita: script LimpezaPlanilha ausente no projeto.' };
    msg = r.msg;
    if (msg !== MSG_OCUPADO) {
      if (r.ok) gravarStatus_('cadeia', { limpeza: r.msg });
      avancarCadeia_('limpeza', r.ok ? null : r.msg);
    }
  } else {
    return;
  }
  // lock ocupado (outra execução em andamento): tenta de novo depois
  if (msg === MSG_OCUPADO) {
    gravarStatus_('cadeia', { mensagem: 'Aguardando outra execução terminar para começar: ' + c.etapa + '.' });
    agendarGatilho_(FUNCAO_CONTINUAR_CADEIA, CONFIG.PLANILHA.ESPERA_CONTINUACAO_MS);
  }
  console.log('Cadeia (' + c.etapa + '): ' + msg);
}

// Cancelamento pelo menu ("Cancelar continuação automática")
function cancelarCadeia_() {
  removerGatilhos_(FUNCAO_CONTINUAR_CADEIA);
  ['painelIniciarCadeia', 'painelIniciarTracking', 'painelIniciarCruzamentos', 'painelIniciarTrackingIn'].forEach(function (f) { removerGatilhos_(f); });
  const agora = Date.now();
  PROCESSOS_PAINEL.forEach(function (p) {
    const s = lerStatus_(p);
    const mudancas = {};
    if (ESTADOS_ATIVOS.indexOf(s.estado) >= 0) {
      mudancas.estado = 'parado';
      mudancas.fim = agora;
      mudancas.proxima = null;
      mudancas.mensagem = 'Cancelado pelo menu "Cancelar continuação automática".';
    }
    // relatórios da rodada que ainda não tinham terminado
    if (s.relatorios) {
      Object.keys(s.relatorios).forEach(function (id) {
        const r = s.relatorios[id];
        if (ESTADOS_ATIVOS.indexOf(r.estado) >= 0) { r.estado = 'parado'; r.progresso = null; r.mensagem = 'Cancelado antes de terminar.'; mudancas.relatorios = s.relatorios; }
      });
    }
    if (Object.keys(mudancas).length) gravarStatus_(p, mudancas);
  });
}

/* ---------- Ações do painel ---------- */

/**
 * Botões do painel (google.script.run). As execuções longas não rodam aqui: ficam num gatilho de
 * uso único que começa em ~1 min, para a tela não ficar presa esperando. O JSON é gerado na hora.
 * acao: 'cadeia' | 'tracking' | 'trackingIn' | 'cruzamentos' | 'json'. Devolve o texto para o aviso da tela.
 */
function acaoPainel(acao) {
  if (acao === 'json') return gerarPayloadTracking('painel');

  const mapa = {
    cadeia: { processo: 'cadeia', funcao: 'painelIniciarCadeia', nome: 'Cadeia completa' },
    tracking: { processo: 'tracking', funcao: 'painelIniciarTracking', nome: 'Atualização de tracking' },
    trackingIn: { processo: 'trackingIn', funcao: 'painelIniciarTrackingIn', nome: 'Atualização de tracking do IN' },
    cruzamentos: { processo: 'cruzamentos', funcao: 'painelIniciarCruzamentos', nome: 'Relatórios do Drive' }
  };
  const a = mapa[acao];
  if (!a) throw new Error('Ação desconhecida: ' + acao);

  const s = lerStatus_(a.processo);
  const todos = {};
  PROCESSOS_PAINEL.forEach(function (p) { todos[p] = lerStatus_(p); });
  if (processoVivo_(a.processo, s, nomesGatilhos_(), todos)) {
    return a.nome + ' já está ' + (s.estado === 'agendado' ? 'na fila' : 'em andamento') + '.';
  }
  agendarGatilho_(a.funcao, 1000);
  gravarStatus_(a.processo, { estado: 'agendado', mensagem: 'Pedido pelo painel; começa em até ~1 min.', proxima: Date.now() + 60000 });
  return a.nome + ' agendado(a): começa em até ~1 min.';
}

function painelIniciarCadeia(e) {
  removerGatilhos_('painelIniciarCadeia', e && e.triggerUid);
  console.log(executarCadeiaCompleta('painel'));
}

function painelIniciarTracking(e) {
  removerGatilhos_('painelIniciarTracking', e && e.triggerUid);
  const msg = executarComLock_(false, false, 'painel');
  if (msg === MSG_OCUPADO) gravarStatus_('tracking', { estado: 'alerta', mensagem: 'Não iniciado: ' + msg });
  console.log(msg);
}

// Tracking do IN (dez/2026): fora da cadeia, com cursor e continuação próprios (gs/Planilha, segmento 'in')
function painelIniciarTrackingIn(e) {
  removerGatilhos_('painelIniciarTrackingIn', e && e.triggerUid);
  const msg = executarComLock_(false, false, 'painel', 'in');
  if (msg === MSG_OCUPADO) gravarStatus_('trackingIn', { estado: 'alerta', mensagem: 'Não iniciado: ' + msg });
  console.log(msg);
}

function painelIniciarCruzamentos(e) {
  removerGatilhos_('painelIniciarCruzamentos', e && e.triggerUid);
  console.log(iniciarCruzamentos_('painel'));
}
