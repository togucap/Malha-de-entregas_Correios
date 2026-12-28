/**
 * Integração com a planilha base: menu, leitura da coluna "Autorização Postagem"
 * e gravação das colunas "Código convertido", "Status tracking", "Data Ocorrencia" e "cidade ultima interação".
 *
 * Fluxo por linha (tipo identificado em Classificador.gs):
 *   autorização (10 dígitos) -> Logística Reversa (SOAP): código de rastreio + status
 *                            -> API Rastro com o "Código convertido": status final
 *   rastreio (13)            -> API Rastro direto com o código da coluna
 *   Jadlog (14)              -> Intelipost (proxy) com "Protocolo" + "RE" (se INTELIPOST_PROXY_URL estiver configurada)
 */

/**
 * Segmentos do tracking (dez/2026): OUT = linhas com Parceiro_Nome (cfg.COL_PARCEIRO) preenchido; IN = linhas sem
 * parceiro (painel "Acompanhamento - IN", gs/PainelIn). Cada um com cursor, continuação, contador de falhas e estado
 * no painel de execuções próprios; os dois disputam a trava do script (quem chega com ela ocupada se reagenda).
 * Só o OUT participa da cadeia e gera o Payload_Tracking. Com cfg.SOMENTE_PARCEIROS = false o OUT volta a ser a base inteira.
 */
const SEGMENTOS_TRACKING = {
  out: { id: 'out', nome: 'OUT', processo: 'tracking', cursor: 'REVERSA_PROXIMA_LINHA', cursorAba: 'REVERSA_ABA', reprocessar: 'REVERSA_REPROCESSAR',
    falhas: 'REVERSA_FALHAS', motivo: 'REVERSA_FALHAS_MOTIVO', sobrecargas: 'REVERSA_SOBRECARGAS', fonte: 'REVERSA_FONTE',
    continuacao: 'continuarAtualizacao' },
  in: { id: 'in', nome: 'IN', processo: 'trackingIn', cursor: 'TRACKING_IN_PROXIMA_LINHA', cursorAba: 'TRACKING_IN_ABA',
    reprocessar: 'TRACKING_IN_REPROCESSAR', falhas: 'TRACKING_IN_FALHAS', motivo: 'TRACKING_IN_FALHAS_MOTIVO',
    sobrecargas: 'TRACKING_IN_SOBRECARGAS', fonte: 'TRACKING_IN_FONTE', continuacao: 'continuarAtualizacaoIn' }
};
function segmentoTracking_(id) { return SEGMENTOS_TRACKING[id] || SEGMENTOS_TRACKING.out; }

/**
 * Fonte do tracking das linhas dos Correios (dez/2026, pedido do usuário):
 * - 'intelipost': proxy da Intelipost com Protocolo + "RE" (como o Jadlog). Sem Logística Reversa (a autorização não
 *   vira "Código convertido") e sem previsão de entrega; status, data e cidade vêm do último evento dos Correios que a
 *   Intelipost repassa. Pedido que a Intelipost não tem fica como está.
 * - 'correios': API dos Correios (Logística Reversa + Rastro), o fluxo original.
 * Padrão em CONFIG.PLANILHA.FONTE_CORREIOS (cadeia, acionadores, painel, menu "Atualizar status"); o submenu
 * "Tracking por fonte" escolhe na hora. A fonte fica guardada no ciclo (continuações seguem com ela).
 */
const FONTES_TRACKING = {
  intelipost: { id: 'intelipost', nome: 'Intelipost (Protocolo + RE)', sujeito: 'O proxy da Intelipost' },
  correios: { id: 'correios', nome: 'API dos Correios (Logística Reversa + Rastro)', sujeito: 'A API Rastro' }
};
function fonteTracking_(id) {
  return FONTES_TRACKING[id] || FONTES_TRACKING[CONFIG.PLANILHA.FONTE_CORREIOS] || FONTES_TRACKING.intelipost;
}

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu('Correios')
    .addItem('Atualizar status (autorizações e rastreio)', 'menuAtualizarAutorizacoes')
    .addItem('Reprocessar todas (inclusive finalizadas)', 'menuReprocessarAutorizacoes')
    .addItem('Atualizar status do IN (pedidos sem parceiro)', 'menuAtualizarIn')
    .addSubMenu(ui.createMenu('Tracking por fonte')
      .addItem('OUT via Intelipost (Protocolo + RE)', 'menuAtualizarIntelipost')
      .addItem('OUT via API dos Correios (Reversa + Rastro)', 'menuAtualizarApiCorreios')
      .addItem('IN via Intelipost (Protocolo + RE)', 'menuAtualizarInIntelipost')
      .addItem('IN via API dos Correios (Reversa + Rastro)', 'menuAtualizarInApiCorreios'))
    .addItem('Contar consultas pendentes (OUT e IN)', 'menuContarPendentes')
    .addItem('Cancelar continuação automática', 'menuCancelarContinuacao')
    .addSeparator()
    .addItem('Importar protocolos e atualizar tudo (Anymarket/Correios × OS → tracking → OS/MSPC → JSON → limpeza)', 'menuImportarProtocolos')
    .addItem('Importar Consolidado_Correios (Base_Correios)', 'menuImportarBaseCorreios')
    .addItem('Cruzar com relatórios do Drive', 'menuCruzarRelatorios')
    .addItem('Conferir satélites (Anymarket e Protocolos)', 'menuConferirSatelites')
    .addItem('Importar Retorno_Extensão (Shopee)', 'menuImportarRetornoExtensao')
    .addItem('Importar Retorno_Extensão (Amazon)', 'menuImportarRetornoExtensaoAmazon')
    .addItem('Importar Retorno_Extensão (Meli)', 'menuImportarRetornoExtensaoMeli')
    .addItem('Importar coletas das transportadoras (Resumo_Tranportadora)', 'menuImportarTransportadora')
    .addItem('Cruzar Retorno_Extensão_Shopee com Anymarket (Pedido)', 'menuCruzarPedidoShopee')
    .addItem('Cruzar Retorno_Extensão_Amazon com Anymarket (Pedido)', 'menuCruzarPedidoAmazon')
    .addItem('Cruzar Retorno_Extensão_Meli com Anymarket (Pedido)', 'menuCruzarPedidoMeli')
    .addItem('Gerar Payload_Tracking (JSON)', 'menuGerarPayloadTracking')
    .addItem('Gerar JSON do recebimento (hoje)', 'menuGerarJsonRecebimento')
    .addItem('Atualizar triados da Lista MSPC (Pendências)', 'menuAtualizarTriados')
    .addItem('Regerar dados do painel', 'menuRegerarPainelDados')
    .addItem('Regerar dados do painel IN', 'menuRegerarPainelIn')
    .addItem('Excluir colunas vazias de todas as abas', 'menuLimparColunasVazias')
    .addSeparator()
    .addItem('Abrir painel', 'abrirPainel')
    .addItem('Tela de teste das APIs', 'abrirTeste')
    .addToUi();
}

function menuAtualizarAutorizacoes() { executarPeloMenu_(false); }
function menuReprocessarAutorizacoes() { executarPeloMenu_(true); }
function menuAtualizarIn() { executarPeloMenu_(false, null, 'in'); }
// submenu "Tracking por fonte" (dez/2026): fonte escolhida na hora, sem mudar CONFIG.PLANILHA.FONTE_CORREIOS
function menuAtualizarIntelipost() { executarPeloMenu_(false, 'intelipost'); }
function menuAtualizarApiCorreios() { executarPeloMenu_(false, 'correios'); }
function menuAtualizarInIntelipost() { executarPeloMenu_(false, 'intelipost', 'in'); }
function menuAtualizarInApiCorreios() { executarPeloMenu_(false, 'correios', 'in'); }

// Avisos por toast (canto da planilha): não bloqueiam a execução nem pedem clique
function executarPeloMenu_(reprocessar, fonte, segmento) {
  const ss = SpreadsheetApp.getActive();
  ss.toast((segmento === 'in' ? 'Consultando o tracking do IN (pedidos sem parceiro)' : 'Consultando autorizações e rastreios') +
    ' via ' + fonteTracking_(fonte).nome + '. Se o tempo limite for atingido, a atualização continua sozinha.', 'Correios', 10);
  try {
    ss.toast(executarComLock_(reprocessar === true, false, 'menu', segmento, fonte), 'Correios', 30);
  } catch (e) {
    ss.toast(String(e && e.message ? e.message : e), 'Correios – erro', 60);
  }
}

function menuCancelarContinuacao() {
  const ss = SpreadsheetApp.getActive();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    ss.toast('Há uma atualização em andamento. Tente cancelar novamente em alguns minutos.', 'Correios', 15);
    return;
  }
  try {
    encerrarCiclo_();
    encerrarCiclo_(SEGMENTOS_TRACKING.in);
    limparEstadoCruzamentos_();
    limparCruzamentoShopee_(); // cruzamentos do Pedido (Shopee, Amazon e Meli)
    cancelarCadeia_();
  } finally {
    lock.releaseLock();
  }
  ss.toast('Continuações automáticas canceladas (atualização, relatórios e cadeia). A próxima execução começa do início.', 'Correios', 15);
}

/**
 * Atualiza "Código convertido" e "Status tracking" das linhas cuja coluna "Autorização Postagem"
 * contém uma autorização de postagem ou um código de rastreio (fluxo no topo do arquivo).
 * Linhas já finalizadas (entregue, desistência, expirada, cancelada) são puladas, salvo reprocessar = true.
 * Se o tempo acabar, guarda a próxima linha e agenda continuarAtualizacao(), que segue dali
 * sozinha até o fim da planilha.
 * Pode ser chamada por gatilho de tempo (o objeto do evento é ignorado).
 */
function atualizarAutorizacoes(reprocessar) {
  // chamada por gatilho de tempo recebe o objeto do evento: não é "reprocessar"
  const origem = reprocessar && typeof reprocessar === 'object' ? 'gatilho' : 'menu';
  return executarComLock_(reprocessar === true, false, origem);
}

/**
 * Tracking do IN (linhas sem Parceiro_Nome; dez/2026). Para o acionador de tempo (recebe o evento), o menu e o
 * painel. Mesmo motor do OUT, com cursor e continuação próprios (continuarAtualizacaoIn). Não gera o Payload_Tracking.
 */
function atualizarTrackingIn(e) {
  const origem = typeof e === 'string' ? e : e && typeof e === 'object' ? 'gatilho' : 'menu';
  return executarComLock_(false, false, origem, 'in');
}

// Disparadas pelos gatilhos de uso único agendados por atualizar_
function continuarAtualizacao(e) {
  continuarSegmento_(SEGMENTOS_TRACKING.out, e);
}

function continuarAtualizacaoIn(e) {
  continuarSegmento_(SEGMENTOS_TRACKING.in, e);
}

function continuarSegmento_(seg, e) {
  // gatilhos de uso único continuam listados depois de disparar; apaga só o que disparou
  removerContinuacao_(e && e.triggerUid, seg);
  const reprocessar = PropertiesService.getScriptProperties().getProperty(seg.reprocessar) === 'S';
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) {
    // outra execução (ex.: cruzamentos, o outro segmento) em andamento: tenta de novo depois, sem perder o ciclo
    agendarContinuacao_(reprocessar, CONFIG.PLANILHA.ESPERA_CONTINUACAO_MS, seg);
    return;
  }
  try {
    console.log(atualizar_(reprocessar, true, 'continuação', seg.id));
  } catch (erro) {
    gravarStatus_(seg.processo, { estado: 'erro', execucaoFim: Date.now(), proxima: null, mensagem: mensagemErro_(erro) });
    throw erro;
  } finally {
    lock.releaseLock();
  }
}

// origem (painel de execuções): 'menu' | 'gatilho' | 'cadeia' | 'painel'; segmento: 'out' (padrão) | 'in';
// fonte: 'intelipost' | 'correios' (sem ela, CONFIG.PLANILHA.FONTE_CORREIOS)
function executarComLock_(reprocessar, automatico, origem, segmento, fonte) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return MSG_OCUPADO;
  try {
    return atualizar_(reprocessar, automatico, origem, segmento, fonte);
  } catch (e) {
    gravarStatus_(segmentoTracking_(segmento).processo, { estado: 'erro', execucaoFim: Date.now(), proxima: null, mensagem: mensagemErro_(e) });
    throw e;
  } finally {
    lock.releaseLock();
  }
}

function atualizar_(reprocessar, automatico, origem, segmento, fonteEscolhida) {
  const inicio = Date.now();
  const cfg = CONFIG.PLANILHA;
  const seg = segmentoTracking_(segmento);
  const ehIn = seg.id === 'in';
  const props = PropertiesService.getScriptProperties();
  // continuação segue com a fonte do ciclo; execução nova usa a escolhida (submenu) ou a padrão
  const fonte = fonteTracking_(automatico ? props.getProperty(seg.fonte) : fonteEscolhida);
  const viaIntelipost = fonte.id === 'intelipost';
  if (viaIntelipost && !intelipostConfigurado_()) {
    throw new Error('Fonte Intelipost: cadastre ' + PROP_INTELIPOST_URL + ' nas Propriedades do script ou use menu Correios › ' +
      'Tracking por fonte › "via API dos Correios".');
  }
  if (!viaIntelipost) credenciais_(); // falha antes de qualquer consulta se faltar configuração
  props.setProperty(seg.fonte, fonte.id);

  // Execuções automáticas seguidas sem gravar nenhum lote (erro ou "Tempo máximo de execução
  // excedido") param o ciclo; o cursor fica para a próxima execução pelo menu.
  const falhas = automatico ? Number(props.getProperty(seg.falhas) || 0) : 0;
  // execuções seguidas em que o Rastro recusou tudo (429…): contadas à parte, com espera crescente (dez/2026)
  const sobrecargas = automatico ? Number(props.getProperty(seg.sobrecargas) || 0) : 0;
  if (!automatico) props.deleteProperty(seg.sobrecargas);
  if (falhas >= cfg.MAX_FALHAS) {
    removerContinuacao_(null, seg);
    props.deleteProperty(seg.falhas);
    const cursor = props.getProperty(seg.cursor);
    // motivo da última tentativa (dez/2026: antes a mensagem final não dizia por que as execuções falharam)
    const motivo = props.getProperty(seg.motivo);
    props.deleteProperty(seg.motivo);
    throw new Error('Continuação automática interrompida após ' + falhas +
      ' execução(ões) seguida(s) sem avanço' + (motivo ? '. Última tentativa: ' + motivo : '') + '. Execute pelo menu para ' +
      (cursor ? 'retomar da linha ' + cursor : 'recomeçar') + '.');
  }

  const aba = obterAba_();
  const cab = cfg.LINHA_CABECALHO;
  const colCodigo = indiceColuna_(aba, cfg.COL_CODIGO);
  if (!colCodigo) throw new Error('Coluna "' + cfg.COL_CODIGO + '" não encontrada na aba "' + aba.getName() + '".');
  const colConvertido = garantirColuna_(aba, cfg.COL_CONVERTIDO);
  const colStatus = garantirColuna_(aba, cfg.COL_STATUS);
  const colData = garantirColuna_(aba, cfg.COL_DATA, 'dd/mm/yyyy');
  const colCidade = garantirColuna_(aba, cfg.COL_CIDADE);
  const colPrevisao = garantirColuna_(aba, cfg.COL_PREVISAO, 'dd/mm/yyyy');

  const total = aba.getLastRow() - cab;
  if (total <= 0) {
    encerrarCiclo_(seg);
    statusTrackingInicio_(true, 0, reprocessar, origem, '', seg.processo);
    statusTrackingFim_('ok', 'Nenhuma linha para processar.', 0, 0, null);
    if (!ehIn) avancarCadeia_('tracking');
    return 'Nenhuma linha para processar.';
  }

  const codigos = aba.getRange(cab + 1, colCodigo, total, 1).getValues();
  const convertidos = aba.getRange(cab + 1, colConvertido, total, 1).getValues();
  const status = aba.getRange(cab + 1, colStatus, total, 1).getValues();
  const dados = {
    codigos: codigos,
    convertidos: convertidos,
    status: status,
    datas: aba.getRange(cab + 1, colData, total, 1).getValues(),
    cidades: aba.getRange(cab + 1, colCidade, total, 1).getValues(),
    previsoes: aba.getRange(cab + 1, colPrevisao, total, 1).getValues(),
    protocolos: lerColunaOpcional_(aba, cfg.COL_PROTOCOLO, total),
    fuso: aba.getParent().getSpreadsheetTimeZone(),
    fonte: fonte.id
  };
  if (viaIntelipost && !dados.protocolos) {
    throw new Error('Fonte Intelipost: coluna "' + cfg.COL_PROTOCOLO + '" não encontrada na aba "' + aba.getName() + '" (a consulta usa Protocolo + "RE").');
  }
  // OUT: só linhas com Parceiro_Nome (cfg.SOMENTE_PARCEIROS); IN: só as sem parceiro (sem a coluna, tudo é IN)
  const parceiros = ehIn || cfg.SOMENTE_PARCEIROS ? lerColunaOpcional_(aba, cfg.COL_PARCEIRO, total) : null;
  let foraSegmento = 0;

  // "Reprocessar todas" pelo menu sempre começa da primeira linha de dados
  if (reprocessar && !automatico) [seg.cursor, seg.cursorAba].forEach(function (k) { props.deleteProperty(k); });

  // o cursor só vale para a aba em que foi gravado (evita retomar no meio de outra aba)
  const cursorDaAba = props.getProperty(seg.cursorAba) === aba.getName();
  const primeiro = cursorDaAba ? Math.max(0, Number(props.getProperty(seg.cursor) || 0) - (cab + 1)) : 0;
  props.setProperty(seg.cursorAba, aba.getName());
  const comJadlog = intelipostConfigurado_() && !!dados.protocolos;
  let semProtocolo = 0; // fonte Intelipost: linhas dos Correios sem Protocolo (não dá para montar Protocolo + RE)
  // finalizados manualmente no painel (gs/EstadoManual) saem do tracking, também no "Reprocessar todas"
  const manuais = dados.protocolos ? protocolosFinalizadosManualmente_() : {};
  // recebidos na vista Recebimento (bipados e encontrados) saem do tracking, qualquer que seja o status (dez/2026)
  const recebidos = typeof codigosRecebidosSeguro_ === 'function' ? codigosRecebidosSeguro_() : null;
  let foraRecebidos = 0;
  const pendentes = [];
  for (let i = primeiro; i < total; i++) {
    if (dados.protocolos && manuais[chavePainel_(dados.protocolos[i][0], dados.fuso)]) continue;
    const tipo = classificarCodigo_(codigos[i][0]);
    const correios = tipo === TIPO_CODIGO.AUTORIZACAO || tipo === TIPO_CODIGO.RASTREIO;
    const comProtocolo = comJadlog && !!codigoIntelipost_(dados.protocolos[i][0]);
    const consultavel = viaIntelipost ? (correios || tipo === TIPO_CODIGO.JADLOG) && comProtocolo
      : correios || (tipo === TIPO_CODIGO.JADLOG && comProtocolo);
    if (!consultavel) {
      if (viaIntelipost && correios && !comProtocolo && (reprocessar || !statusFinalizado_(status[i][0]))) semProtocolo++;
      continue;
    }
    if (!reprocessar && statusFinalizado_(status[i][0])) continue;
    if (parceiros && !String(parceiros[i][0] == null ? '' : parceiros[i][0]).trim() !== ehIn) { foraSegmento++; continue; }
    if (recebidos && linhaRecebida_(recebidos, codigos[i][0], convertidos[i][0])) { foraRecebidos++; continue; }
    pendentes.push(i);
  }
  const notaParceiros = ehIn
    ? (parceiros ? ' Só pedidos IN (' + cfg.COL_PARCEIRO + ' vazio): ' + foraSegmento + ' linha(s) com parceiro ficam com o tracking do OUT.'
      : ' Coluna "' + cfg.COL_PARCEIRO + '" não encontrada: a base inteira conta como IN.')
    : !cfg.SOMENTE_PARCEIROS ? ''
    : parceiros ? ' Só pedidos OUT (' + cfg.COL_PARCEIRO + ' preenchido): ' + foraSegmento + ' linha(s) sem parceiro fora do tracking.'
      : ' Coluna "' + cfg.COL_PARCEIRO + '" não encontrada: consultando a base inteira.';
  const notaRecebidos = foraRecebidos ? ' ' + foraRecebidos + ' linha(s) já recebida(s) (bipadas na vista Recebimento) fora do tracking.' : '';
  const notaFonte = notaRecebidos + ' Fonte: ' + fonte.nome + '.' + (viaIntelipost
    ? ' Sem conversão das autorizações em código de rastreio nem previsão de entrega por essa fonte.' +
      (semProtocolo ? ' ' + semProtocolo + ' linha(s) dos Correios sem ' + cfg.COL_PROTOCOLO + ' fora da consulta.' : '')
    : '');
  const interrompida = statusTrackingInicio_(primeiro === 0, pendentes.length, reprocessar, origem, notaParceiros + notaFonte, seg.processo);

  // Rede de segurança: se o Apps Script encerrar esta execução à força, este gatilho
  // retoma do último lote gravado. É substituído no fim normal da execução.
  props.setProperty(seg.falhas, String(falhas + 1)); // volta a 0 quando um lote é gravado
  // motivo padrão (vale se esta execução for encerrada à força antes de gravar um lote); trocado abaixo pelo erro
  props.setProperty(seg.motivo, 'a execução foi encerrada pelo Apps Script antes de gravar o primeiro lote (linha ' +
    (pendentes.length ? cab + 1 + pendentes[0] : '-') + '; tempo máximo de execução)');
  agendarContinuacao_(reprocessar, cfg.ESPERA_SEGURANCA_MS, seg);

  let proxima = null; // índice da primeira linha ainda não consultada
  let feitas = 0;
  let maiorLote = 0;  // duração do lote mais demorado, usada para prever o próximo
  let erro = null;
  let sobrecarga = null; // mensagem quando o Rastro recusa o lote inteiro (limite/instabilidade)
  let retryAfterMs = 0;  // maior Retry-After pedido pelo Rastro no lote recusado
  const rastro = { ok: 0, falhas: 0, erros: {} };
  const intelipost = { ok: 0, falhas: 0, erros: {} };
  for (let p = 0; p < pendentes.length; p += cfg.LOTE) {
    const lote = pendentes.slice(p, p + cfg.LOTE);
    proxima = lote[0];
    if (Date.now() - inicio + maiorLote > cfg.TEMPO_MAXIMO_MS) break;

    const t0 = Date.now();
    try {
      const r = processarLote_(lote, dados);

      // grava a faixa do lote na hora, para não perder nada se a execução for encerrada
      const de = lote[0], ate = lote[lote.length - 1];
      aba.getRange(cab + 1 + de, colConvertido, ate - de + 1, 1).setValues(convertidos.slice(de, ate + 1));
      aba.getRange(cab + 1 + de, colStatus, ate - de + 1, 1).setValues(status.slice(de, ate + 1));
      aba.getRange(cab + 1 + de, colData, ate - de + 1, 1).setValues(dados.datas.slice(de, ate + 1));
      aba.getRange(cab + 1 + de, colCidade, ate - de + 1, 1).setValues(dados.cidades.slice(de, ate + 1));
      aba.getRange(cab + 1 + de, colPrevisao, ate - de + 1, 1).setValues(dados.previsoes.slice(de, ate + 1));
      registrarLinhasBaseSeguro_(aba, cab + 1 + de, ate - de + 1, 'tracking', seg.id); // chega aos painéis em até 30 s

      somarContagem_(rastro, r);
      somarContagem_(intelipost, r.intelipost);
      // a fonte recusou todo o lote (Rastro: 429/504…; Intelipost: erro do proxy): para aqui e tenta este lote
      // de novo mais tarde, em vez de continuar disparando requisições que vão falhar
      if (r.sobrecarga) {
        sobrecarga = r.sobrecarga;
        retryAfterMs = r.retryAfterMs || 0;
        break;
      }
    } catch (e) {
      erro = e;
      break;
    }

    maiorLote = Math.max(maiorLote, Date.now() - t0);
    feitas += lote.length;
    proxima = p + cfg.LOTE < pendentes.length ? pendentes[p + cfg.LOTE] : null;
    if (proxima !== null) props.setProperty(seg.cursor, String(cab + 1 + proxima));
    if (feitas === lote.length) { props.setProperty(seg.falhas, '0'); props.deleteProperty(seg.motivo); props.deleteProperty(seg.sobrecargas); }
    statusTrackingProgresso_(feitas, pendentes.length - feitas, false);
  }

  // consultas pendentes na base (OUT e IN) com os status já atualizados em memória: sem nova leitura da base
  // além da coluna Parceiro_Nome (dez/2026; painel de execuções)
  try {
    gravarPendentesTracking_(contarPendentesTracking_({ codigos: codigos, status: status, protocolos: dados.protocolos,
      parceiros: parceiros || lerColunaOpcional_(aba, cfg.COL_PARCEIRO, total), fuso: dados.fuso, manuais: manuais,
      convertidos: convertidos, recebidos: recebidos }),
      ehIn ? 'trackingIn' : 'trackingOut');
  } catch (e) {
    console.warn('Contagem de pendentes: ' + mensagemErro_(e));
  }

  let msg = (ehIn ? 'Tracking IN: ' : '') + feitas + ' linha(s) atualizada(s) na aba "' + aba.getName() + '".' + notaParceiros + notaFonte +
    resumoConsultas_('Rastro', rastro) + resumoConsultas_('Intelipost', intelipost) +
    (intelipost.semCorreios ? ' Intelipost sem evento dos Correios (ainda não postado; status anterior mantido): ' + intelipost.semCorreios + '.' : '') +
    (intelipost.lotesSeparados ? ' O proxy da Intelipost falhou em ' + intelipost.lotesSeparados + ' lote(s) inteiro(s); consultados pedido a pedido' +
      (intelipost.codigosComErro && intelipost.codigosComErro.length ? ', o proxy falhou em ' + intelipost.codigosComErro.length + ' pedido(s): ' +
        intelipost.codigosComErro.slice(0, 5).join(', ') + (intelipost.codigosComErro.length > 5 ? ' e mais ' + (intelipost.codigosComErro.length - 5) : '') : '') + '.' : '') +
    (esperaCotaIntelipost_.ms >= 1000 ? ' Limite de ' + CONFIG.HTTP.INTELIPOST_POR_MINUTO + ' pedidos/min da Intelipost: ' +
      Math.round(esperaCotaIntelipost_.ms / 1000) + ' s de espera nesta execução.' : '') +
    (comJadlog ? '' : ' Jadlog não consultado (' + (dados.protocolos ? PROP_INTELIPOST_URL + ' não configurada' : 'coluna "' + cfg.COL_PROTOCOLO + '" não encontrada') + ').') +
    (interrompida ? ' ' + interrompida : '');
  console.log(msg);
  // O estado (painel de execuções) e o cursor são gravados ANTES do trabalho pesado do fim (Payload_Tracking,
  // Painel_JSON): se o Apps Script encerrar a execução por tempo, o ciclo não perde a contagem (dez/2026: o
  // progresso "voltava" para o número do início da execução a cada retomada).
  if (proxima === null) {
    encerrarCiclo_(seg);
    statusTrackingFim_('ok', msg, feitas, 0, null);
    if (ehIn) { // IN: sem Payload_Tracking (só tem pedidos OUT) e fora da cadeia
      regerarPainelNoTracking_(inicio, seg.id, feitas);
      return msg;
    }
    // ciclo completo: atualiza o arquivo Payload_Tracking (falha aqui não desfaz a atualização).
    // Na cadeia ele fica para a última etapa, depois dos relatórios Ordem de serviço e Lista MSPC (Cadeia.gs).
    let alertaJson = null;
    if (cadeiaNaEtapa_('tracking')) {
      msg += ' Payload_Tracking: gerado no fim da cadeia, depois dos relatórios Ordem de serviço e Lista MSPC.';
    } else try {
      msg += ' ' + gerarPayloadTracking('tracking');
    } catch (e) {
      const motivo = mensagemErro_(e).replace(/^Payload_Tracking:\s*/, '').replace(/\.$/, '');
      alertaJson = 'Payload_Tracking não gerado (' + motivo + ')';
      msg += ' ' + alertaJson + '.';
    }
    gravarStatus_('tracking', { mensagem: msg, ultimaConclusaoMensagem: msg });
    avancarCadeia_('tracking', alertaJson);
    regerarPainelNoTracking_(inicio, seg.id, feitas);
    return msg;
  }

  const linha = cab + 1 + proxima;
  props.setProperty(seg.cursor, String(linha));
  const restantes = pendentes.length - feitas;

  if (sobrecarga) {
    // Rastro recusou tudo (limite de requisições do contrato, 429, ou instabilidade): espera crescente, sem contar
    // para MAX_FALHAS (dez/2026: 3 tentativas a cada 5 min paravam a cadeia enquanto o limite ainda valia)
    const seguidas = feitas ? 1 : sobrecargas + 1;
    console.warn(fonte.sujeito + ' recusou as consultas na linha ' + linha + ' (' + seguidas + 'ª seguida): ' + sobrecarga);
    const maxSobrecargas = cfg.MAX_SOBRECARGAS || cfg.MAX_FALHAS;
    const rotulo = sobrecarga + (retryAfterMs ? ', a API pediu para esperar ' + (retryAfterMs < 60000 ? Math.round(retryAfterMs / 1000) + ' s' : duracaoTexto_(retryAfterMs)) : '');
    if (seguidas > maxSobrecargas) {
      encerrarSobrecarga_(seg, props);
      props.setProperty(seg.falhas, String(falhas)); // a execução terminou normalmente: não conta como queda
      msg += ' ' + fonte.sujeito + ' recusou as consultas em ' + (seguidas - 1) + ' tentativa(s) automática(s) seguida(s) (' + rotulo +
        '): continuação automática interrompida. ' + (viaIntelipost ? 'O proxy continua indisponível' :
        'O limite de requisições do contrato dos Correios ainda não liberou') +
        '; execute pelo menu mais tarde para retomar da linha ' + linha + '.';
      statusTrackingFim_('erro', msg, feitas, restantes, null);
      return msg;
    }
    const esperaMs = Math.max(esperaSobrecarga_(cfg, seguidas), Math.min(retryAfterMs, 2 * 60 * 60 * 1000));
    agendarContinuacao_(reprocessar, esperaMs, seg);
    props.setProperty(seg.sobrecargas, String(seguidas));
    if (!feitas) props.setProperty(seg.falhas, String(falhas)); // recusa do Rastro não é queda da execução
    props.setProperty(seg.motivo, fonte.sujeito.charAt(0).toLowerCase() + fonte.sujeito.slice(1) + ' recusou as consultas na linha ' + linha + ' (' + rotulo + ')');
    msg += ' ' + fonte.sujeito + ' recusou as consultas (' + rotulo + '; ' + seguidas + 'ª vez seguida de até ' + maxSobrecargas +
      '); nova tentativa automática em ~' + duracaoTexto_(esperaMs) + ' a partir da linha ' + linha + '.';
    statusTrackingFim_('alerta', msg, feitas, restantes, esperaMs);
    fimParcialTracking_();
    return msg;
  }

  const esperaMs = cfg.ESPERA_CONTINUACAO_MS;
  agendarContinuacao_(reprocessar, esperaMs, seg);
  const espera = duracaoTexto_(esperaMs);

  if (erro) {
    const texto = erro && erro.message ? erro.message : erro;
    console.warn('Falha na linha ' + linha + ': ' + texto);
    if (!feitas) props.setProperty(seg.motivo, 'falha de comunicação na linha ' + linha + ' (' + String(texto).slice(0, 300) + ')');
    msg += ' Falha de comunicação na linha ' + linha + ' (' + texto + '); nova tentativa automática em ~' + espera + '.';
    statusTrackingFim_('alerta', msg, feitas, restantes, esperaMs);
    fimParcialTracking_();
    return msg;
  }
  msg += ' Tempo limite atingido: a atualização continua sozinha em ~' + espera + ' a partir da linha ' + linha + '.';
  statusTrackingFim_('aguardando', msg, feitas, restantes, esperaMs);
  fimParcialTracking_();
  return msg;
}

/**
 * Fim de uma execução PARCIAL do tracking (o ciclo continua): não regera o Painel_JSON (dez/2026; antes regerava em
 * toda execução e gastava ~1 min de cada 4,5 min). As linhas já chegaram aos painéis pelo Registro_Alteracoes
 * (registrarLinhasBaseSeguro_ a cada lote; se o registro estava ocupado, ficou pendente e a manutenção regera).
 */
function fimParcialTracking_() {
  // índice do Recebimento (gs/Recebimento): status mudaram (não urgente: a tela regera quando o índice tiver 15 min)
  if (typeof marcarIndiceRecebimentoPendente_ === 'function') marcarIndiceRecebimentoPendente_(false);
}

/**
 * Painel_JSON no fim do CICLO do tracking, só se couber antes de cfg.LIMITE_EXECUCAO_MS (estimativa pela duração
 * da última regeneração) e se houver o que incluir (linhas gravadas nesta execução, registro ainda fora do JSON ou
 * pendência). Sem tempo, fica pendente para o acionador manterPainelDados.
 */
function regerarPainelNoTracking_(inicio, segmento, feitas) {
  fimParcialTracking_();
  const ehIn = segmento === 'in';
  if (ehIn && !painelInAtivo_()) return; // ninguém abriu a tela IN ainda: nada a manter
  const dados = ehIn ? PAINEL_IN : PAINEL_DADOS;
  const props = PropertiesService.getScriptProperties();
  const foraDoJson = Number(props.getProperty(dados.SEQ_PROP) || 0) > Number(props.getProperty(dados.INCLUIDO_PROP) || 0);
  if (!feitas && !foraDoJson && !props.getProperty(dados.PENDENTE_PROP)) return;
  const duracao = Number(props.getProperty(dados.DURACAO_PROP) || 60000);
  if (Date.now() - inicio + duracao * 1.5 + 10000 > CONFIG.PLANILHA.LIMITE_EXECUCAO_MS) {
    console.log(dados.ABA_JSON + ': sem tempo nesta execução (última regeneração levou ' + Math.round(duracao / 1000) + ' s); fica para a manutenção.');
    marcarPainelPendente_(dados);
    return;
  }
  if (ehIn) regerarPainelInSeguro_('tracking IN'); else regerarPainelDadosSeguro_('tracking');
}

/* ---------- Continuação automática (gatilho de tempo de uso único) ---------- */

// seg: SEGMENTOS_TRACKING.out (padrão) ou .in
function agendarContinuacao_(reprocessar, esperaMs, seg) {
  const s = seg || SEGMENTOS_TRACKING.out;
  PropertiesService.getScriptProperties().setProperty(s.reprocessar, reprocessar ? 'S' : 'N');
  agendarGatilho_(s.continuacao, esperaMs);
}

function removerContinuacao_(uid, seg) {
  removerGatilhos_((seg || SEGMENTOS_TRACKING.out).continuacao, uid);
}

// Gatilho de tempo de uso único para `funcao` (substitui o que estiver pendente para ela). O horário previsto fica na
// agenda (GATILHOS_AGENDA, dez/2026): o Google às vezes atrasa ou perde esses gatilhos, e o vigia
// (vigiarProcessos_, gs/StatusExecucoes) e o painel de execuções usam a agenda para ver o atraso e retomar.
function agendarGatilho_(funcao, esperaMs) {
  removerGatilhos_(funcao);
  ScriptApp.newTrigger(funcao).timeBased().after(esperaMs).create();
  marcarAgendaGatilho_(funcao, Date.now() + esperaMs);
}

// Sem uid, apaga todos os gatilhos de `funcao`; com uid, só o que disparou. Nos dois casos sai da agenda.
function removerGatilhos_(funcao, uid) {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() !== funcao) return;
    if (uid && t.getUniqueId() !== uid) return;
    ScriptApp.deleteTrigger(t);
  });
  marcarAgendaGatilho_(funcao, null);
}

/* ---------- Agenda dos gatilhos de uso único (dez/2026) ---------- */

const PROP_AGENDA_GATILHOS = 'GATILHOS_AGENDA'; // { funcao: horário previsto em ms }

function lerAgendaGatilhos_() {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty(PROP_AGENDA_GATILHOS) || '{}') || {};
  } catch (e) {
    return {};
  }
}

// prevista = ms (agendado) ou null (saiu da fila). Falha ao gravar não interrompe quem agenda.
function marcarAgendaGatilho_(funcao, prevista) {
  try {
    const agenda = lerAgendaGatilhos_();
    if (prevista) agenda[funcao] = prevista;
    else if (agenda[funcao]) delete agenda[funcao];
    else return;
    PropertiesService.getScriptProperties().setProperty(PROP_AGENDA_GATILHOS, JSON.stringify(agenda));
  } catch (e) {
    console.warn('Agenda dos gatilhos não gravada (' + funcao + '): ' + mensagemErro_(e));
  }
}

// Fim da planilha (ou cancelamento): limpa cursor, modo, contador de falhas e gatilho pendente
function encerrarCiclo_(seg) {
  const s = seg || SEGMENTOS_TRACKING.out;
  const props = PropertiesService.getScriptProperties();
  [s.cursor, s.cursorAba, s.reprocessar, s.falhas, s.motivo, s.sobrecargas, s.fonte].forEach(function (k) { props.deleteProperty(k); });
  removerContinuacao_(null, s);
}

// Para a continuação depois de MAX_SOBRECARGAS recusas seguidas do Rastro; o cursor fica para o menu
function encerrarSobrecarga_(seg, props) {
  removerContinuacao_(null, seg);
  [seg.sobrecargas, seg.motivo].forEach(function (k) { props.deleteProperty(k); });
}

// Espera da n-ésima recusa seguida do Rastro: 5, 15, 30, 60, 60… min (cfg.ESPERAS_SOBRECARGA_MS)
function esperaSobrecarga_(cfg, n) {
  const lista = cfg.ESPERAS_SOBRECARGA_MS && cfg.ESPERAS_SOBRECARGA_MS.length ? cfg.ESPERAS_SOBRECARGA_MS : [cfg.ESPERA_SOBRECARGA_MS];
  return lista[Math.min(n, lista.length) - 1];
}

// 60000 -> "1 min"; 3600000 -> "1 h"; 5400000 -> "1 h 30 min"
function duracaoTexto_(ms) {
  const min = Math.round(ms / 60000);
  if (min < 60) return min + ' min';
  return Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : '');
}

// Linhas da base mudaram de posição (importação): os cursores dos dois segmentos deixam de valer
function apagarCursoresTracking_() {
  const props = PropertiesService.getScriptProperties();
  Object.keys(SEGMENTOS_TRACKING).forEach(function (k) {
    [SEGMENTOS_TRACKING[k].cursor, SEGMENTOS_TRACKING[k].cursorAba].forEach(function (p) { props.deleteProperty(p); });
  });
}

/**
 * Consulta as linhas do lote e altera dados.convertidos/status/datas/cidades (arrays da planilha) no lugar.
 * 1) Logística Reversa só para autorizações ainda sem código de rastreio (o código não muda depois
 *    de emitido; assim o "Reprocessar todas" não dobra as chamadas).
 * 2) API Rastro para todo código disponível (convertido ou o da própria coluna): o último evento
 *    do rastro é o veredito do "Status tracking" (resumido, ver Status.gs), da "Data Ocorrencia"
 *    e da "cidade ultima interação".
 *    Se o rastro falhar, valem o status e a data da reversa.
 * 3) Intelipost para as linhas Jadlog (ver processarIntelipost_). Fonte Intelipost: só o passo 3, para todas as linhas.
 * Devolve a contagem do Rastro { ok, falhas, temporarias, erros: { mensagem: quantidade } }
 * com a da Intelipost em `intelipost`.
 */
function processarLote_(lote, dados) {
  const tipo = function (i) { return classificarCodigo_(dados.codigos[i][0]); };

  // fonte Intelipost (dez/2026): o lote inteiro (Correios e Jadlog) numa chamada ao proxy, com Protocolo + "RE"
  if (dados.fonte === 'intelipost') {
    const ip = processarIntelipost_(lote, dados, tipo, true);
    return { ok: 0, falhas: 0, temporarias: 0, erros: {}, intelipost: ip, sobrecarga: ip.erroGeral || null };
  }

  const paraReversa = lote.filter(function (i) {
    return tipo(i) === TIPO_CODIGO.AUTORIZACAO && !codigosDaCelula_(dados.convertidos[i][0]).length;
  });
  if (paraReversa.length) {
    const numeros = paraReversa.map(function (i) { return normalizarCodigo_(dados.codigos[i][0]); });
    consultarReversaLote_(numeros, 'A').forEach(function (resp, k) {
      const i = paraReversa[k];
      const res = resultadoAutorizacao_(numeros[k], resp);
      if (res.codigo !== undefined) dados.convertidos[i][0] = res.codigo;
      // erro não apaga um status já conhecido (a linha é consultada de novo na próxima execução)
      if (statusValido_(res.status) || !statusValido_(dados.status[i][0])) dados.status[i][0] = res.status;
      const data = dataOcorrencia_(res.data, dados.fuso);
      if (data) dados.datas[i][0] = data;
    });
  }

  const contagem = { ok: 0, falhas: 0, temporarias: 0, erros: {}, intelipost: processarIntelipost_(lote, dados, tipo, false) };

  const alvos = []; // { i, codigo }
  lote.forEach(function (i) {
    if (tipo(i) === TIPO_CODIGO.JADLOG) return;
    const cods = tipo(i) === TIPO_CODIGO.RASTREIO ? [normalizarCodigo_(dados.codigos[i][0])] : codigosDaCelula_(dados.convertidos[i][0]);
    cods.forEach(function (c) { alvos.push({ i: i, codigo: c }); });
  });
  if (!alvos.length) return contagem;

  const ultimo = {}; // linha -> evento mais recente entre os códigos da linha
  const erros = {};  // linha -> erro do rastro (usado só quando não há outra fonte de status)
  const expirados = {}; // linha -> Rastro respondeu SRO-012 (postado há mais de 180 dias)
  const previsao = {};  // linha -> dtPrevista do código com o evento mais recente (ou o primeiro que tiver)
  consultarRastroLote_(alvos.map(function (a) { return a.codigo; })).forEach(function (resp, k) {
    const i = alvos[k].i;
    const r = interpretarRastro_(resp);
    if (!r.ultimo) {
      erros[i] = r.erro;
      if (/SRO-012/.test(r.erro)) expirados[i] = true;
      contagem.falhas++;
      if (HTTP_TEMPORARIOS.indexOf(resp.status) >= 0) contagem.temporarias++;
      if (resp.retryAfterMs > (contagem.retryAfterMs || 0)) contagem.retryAfterMs = resp.retryAfterMs;
      contagem.erros[r.erro] = (contagem.erros[r.erro] || 0) + 1;
      return;
    }
    contagem.ok++;
    if (!ultimo[i] || r.ultimo.dataHora > ultimo[i].dataHora) {
      ultimo[i] = r.ultimo;
      if (r.dtPrevista) previsao[i] = r.dtPrevista;
    } else if (r.dtPrevista && !previsao[i]) {
      previsao[i] = r.dtPrevista;
    }
  });

  lote.forEach(function (i) {
    if (ultimo[i]) {
      dados.status[i][0] = resumirStatus_(ultimo[i].descricao);
      const data = dataOcorrencia_(ultimo[i].dataHora, dados.fuso);
      if (data) dados.datas[i][0] = data;
      if (ultimo[i].cidade) dados.cidades[i][0] = ultimo[i].cidade; // cidade da unidade do último evento
      // previsão de entrega (pode ser reprogramada pelos Correios: sempre a mais atual); sem previsão, fica a anterior
      const prevista = previsao[i] && dataOcorrencia_(previsao[i], dados.fuso);
      if (prevista) dados.previsoes[i][0] = prevista;
    } else if (expirados[i]) {
      // o Rastro não consulta mais este objeto: marca como final para não gastar cota nas próximas execuções
      dados.status[i][0] = marcarRastreioExpirado_(dados.status[i][0]);
    } else if (erros[i] && tipo(i) === TIPO_CODIGO.RASTREIO && !statusValido_(dados.status[i][0])) {
      // só grava o erro se não houver status anterior; a linha volta a ser consultada na próxima execução
      dados.status[i][0] = 'Erro rastro: ' + erros[i];
    }
  });
  // Rastro recusou todo o lote com erro temporário (ex.: 429/504): atualizar_ para e tenta mais tarde
  if (contagem.temporarias && contagem.temporarias === contagem.ok + contagem.falhas) contagem.sobrecarga = Object.keys(contagem.erros)[0];
  return contagem;
}

// "Coletado" -> "Coletado (rastreio expirado)"; sem status anterior válido -> "Rastreio expirado"
function marcarRastreioExpirado_(status) {
  const atual = String(status == null ? '' : status).trim();
  if (/rastreio expirado/i.test(atual)) return atual;
  return statusValido_(atual) ? atual + ' (' + MARCA_RASTREIO_EXPIRADO + ')' : 'Rastreio expirado';
}

/**
 * Linhas do lote consultadas no proxy da Intelipost, numa chamada, com "Protocolo" + "RE" de cada linha.
 * - Jadlog (sempre): o último evento define "Status tracking" (estado geral em ESTADOS_INTELIPOST ou o nome do evento
 *   resumido), "Data Ocorrencia", "cidade ultima interação" e, se o proxy enviar, "Data Prevista Entrega". Erro só é
 *   gravado se a linha não tiver status anterior válido.
 * - Correios (só com correios = true, fonte Intelipost; dez/2026): status pela descrição do último evento dos Correios
 *   repassado pela Intelipost (resumida como a do Rastro), com a data e a cidade da unidade dele. Sem evento dos
 *   Correios (ainda não postado): só preenche status vazio/erro com o estado da Intelipost; senão mantém o anterior.
 *   Pedido que a Intelipost não tem: a linha fica como está (sem "Erro…").
 * Devolve { ok, falhas, erros, semCorreios, erroGeral } (erroGeral = o proxy falhou no lote todo).
 */
function processarIntelipost_(lote, dados, tipo, correios) {
  const contagem = { ok: 0, falhas: 0, erros: {}, semCorreios: 0, erroGeral: null };
  const linhas = dados.protocolos ? lote.filter(function (i) {
    const t = tipo(i);
    const daFonte = t === TIPO_CODIGO.JADLOG || (correios && (t === TIPO_CODIGO.AUTORIZACAO || t === TIPO_CODIGO.RASTREIO));
    return daFonte && codigoIntelipost_(dados.protocolos[i][0]);
  }) : [];
  if (!linhas.length) return contagem;

  const codigos = linhas.map(function (i) { return codigoIntelipost_(dados.protocolos[i][0]); });
  // falha de comunicação com o proxy (ex.: tempo limite) vira erro nas linhas do lote, sem derrubar o lote
  // inteiro: as linhas dos Correios (fonte API dos Correios) seguem sendo gravadas e a execução avança (dez/2026)
  let r;
  try {
    r = interpretarIntelipost_(consultarIntelipostLote_(codigos));
  } catch (e) {
    r = { erro: 'falha de comunicação com o proxy (' + mensagemErro_(e) + ')', pedidos: {} };
  }
  // proxy falhou no lote (ex.: HTTP 500 por causa de um pedido, dez/2026): consulta pedido a pedido para isolar o
  // que derruba a resposta; só é recusa da fonte (erroGeral) se nenhum pedido sozinho responder
  if (r.erro && codigos.length > 1) {
    const separado = consultarIntelipostSeparado_(codigos);
    if (separado) {
      contagem.lotesSeparados = 1;
      contagem.codigosComErro = Object.keys(separado.errosPorCodigo);
      r = separado;
    }
  }
  if (r.erro) contagem.erroGeral = r.erro;

  linhas.forEach(function (i, k) {
    const pedido = r.pedidos[codigos[k]];
    const jadlog = tipo(i) === TIPO_CODIGO.JADLOG;
    const erroPedido = r.errosPorCodigo && r.errosPorCodigo[codigos[k]];
    const erro = r.erro || (erroPedido ? 'proxy falhou neste pedido (' + erroPedido.split(' (')[0] + ')' : '') ||
      (!pedido ? 'pedido não encontrado na Intelipost' : !pedido.ultimo ? 'pedido sem eventos' : '');
    if (erro) {
      contagem.falhas++;
      contagem.erros[erro] = (contagem.erros[erro] || 0) + 1;
      if (!jadlog) return; // Correios: a linha fica como está (a Intelipost não tem todos os pedidos)
      if (!statusValido_(dados.status[i][0])) dados.status[i][0] = 'Erro intelipost: ' + erro;
      return;
    }
    contagem.ok++;
    if (!jadlog) {
      const statusCorreios = statusCorreiosIntelipost_(pedido);
      if (statusCorreios) {
        const ev = pedido.ultimoTransportadora;
        dados.status[i][0] = statusCorreios;
        if (ev.data) dados.datas[i][0] = ev.data;
        dados.cidades[i][0] = ev.transportadora.cidade; // cidade da unidade do último evento (como o Rastro)
      } else {
        contagem.semCorreios++;
        if (statusValido_(dados.status[i][0])) return; // ex.: "Aguardando objeto na agência" da reversa continua valendo
        dados.status[i][0] = statusIntelipost_(pedido);
        if (pedido.ultimo.data) dados.datas[i][0] = pedido.ultimo.data;
      }
      if (pedido.previsao) dados.previsoes[i][0] = pedido.previsao; // só se o proxy enviar a previsão
      return;
    }
    dados.status[i][0] = statusIntelipost_(pedido);
    if (pedido.ultimo.data) dados.datas[i][0] = pedido.ultimo.data;
    if (pedido.cidade) dados.cidades[i][0] = pedido.cidade;
    if (pedido.previsao) dados.previsoes[i][0] = pedido.previsao; // só se o proxy enviar a previsão
  });
  return contagem;
}

/**
 * Um pedido por chamada ao proxy (fetchAll em grupos de CONFIG.HTTP.SIMULTANEAS), depois que o lote inteiro falhou.
 * Devolve { erro: null, pedidos, errosPorCodigo } se ao menos um pedido respondeu; null se todos falharam.
 */
function consultarIntelipostSeparado_(codigos) {
  let resps;
  try {
    resps = buscarIntelipost_(codigos.map(function (c) { return requisicaoIntelipost_([c]); }));
  } catch (e) {
    return null;
  }
  const pedidos = {}, errosPorCodigo = {};
  let respondeu = false;
  resps.forEach(function (resp, k) {
    const x = interpretarIntelipost_({ status: resp.getResponseCode(), body: resp.getContentText() });
    if (x.erro) { errosPorCodigo[codigos[k]] = x.erro; return; }
    respondeu = true;
    Object.keys(x.pedidos).forEach(function (c) { pedidos[c] = x.pedidos[c]; });
  });
  return respondeu ? { erro: null, pedidos: pedidos, errosPorCodigo: errosPorCodigo } : null;
}

function somarContagem_(total, parcial) {
  total.ok += parcial.ok;
  total.falhas += parcial.falhas;
  Object.keys(parcial.erros).forEach(function (m) { total.erros[m] = (total.erros[m] || 0) + parcial.erros[m]; });
  if (parcial.semCorreios) total.semCorreios = (total.semCorreios || 0) + parcial.semCorreios;
  if (parcial.lotesSeparados) total.lotesSeparados = (total.lotesSeparados || 0) + parcial.lotesSeparados;
  if (parcial.codigosComErro && parcial.codigosComErro.length) total.codigosComErro = (total.codigosComErro || []).concat(parcial.codigosComErro);
}

// " Rastro: 5 ok, 45 sem resposta (HTTP 429: ... ×45)." para o toast e o registro de execuções
function resumoConsultas_(nome, r) {
  if (!r.ok && !r.falhas) return '';
  const motivos = Object.keys(r.erros)
    .sort(function (a, b) { return r.erros[b] - r.erros[a]; })
    .slice(0, 3)
    .map(function (m) { return m + ' ×' + r.erros[m]; });
  return ' ' + nome + ': ' + r.ok + ' ok' + (r.falhas ? ', ' + r.falhas + ' sem resposta (' + motivos.join('; ') + ')' : '') + '.';
}

// Valores da coluna (pelo nome do cabeçalho) ou null se a coluna não existir
function lerColunaOpcional_(aba, nome, total) {
  const col = indiceColuna_(aba, nome);
  return col ? aba.getRange(CONFIG.PLANILHA.LINHA_CABECALHO + 1, col, total, 1).getValues() : null;
}

/**
 * Data/hora do evento como Date no fuso da planilha. Aceita o formato do Rastro
 * (AAAA-MM-DDTHH:MM:SS) e o da reversa (DD-MM-AAAA + hora: "DD-MM-AAAA HH:MM:SS"). null se não reconhecer.
 */
function dataOcorrencia_(texto, fuso) {
  const t = String(texto || '').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) {
    const r = t.match(/^(\d{2})[-\/](\d{2})[-\/](\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
    if (!r) return null;
    m = [r[0], r[3], r[2], r[1], r[4], r[5], r[6]];
  }
  const iso = m[1] + '-' + m[2] + '-' + m[3] + ' ' + (m[4] || '00') + ':' + (m[5] || '00') + ':' + (m[6] || '00');
  return Utilities.parseDate(iso, fuso, 'yyyy-MM-dd HH:mm:ss');
}

function statusValido_(texto) {
  const t = String(texto == null ? '' : texto).trim();
  return t !== '' && !/^erro/i.test(t);
}

// Códigos de rastreio válidos numa célula (pode haver mais de um, separados por vírgula)
function codigosDaCelula_(valor) {
  return String(valor == null ? '' : valor).toUpperCase().split(/[\s,;]+/)
    .filter(function (c) { return classificarCodigo_(c) === TIPO_CODIGO.RASTREIO; });
}

// Converte a resposta do Web Service em { codigo, status } para a planilha
function resultadoAutorizacao_(numero, resp) {
  const r = interpretarReversa_(resp.body);
  if (resp.status !== 200) return { status: 'Erro HTTP ' + resp.status + (r.erro ? ': ' + r.erro : '') };

  const semZeros = function (n) { return String(n).replace(/^0+/, ''); };
  const aut = r.autorizacoes.filter(function (a) { return semZeros(a.numero) === semZeros(numero); })[0] ||
    (r.autorizacoes.length === 1 ? r.autorizacoes[0] : null);
  if (!aut) return { status: r.erro ? 'Erro: ' + r.erro : 'Autorização não encontrada' };

  const atual = statusAtual_(aut);
  return {
    codigo: codigosRastreio_(aut),
    status: atual ? resumirStatus_(atual.descricao) : '',
    data: atual ? atual.data + ' ' + atual.hora : ''
  };
}

/* ---------- Auxiliares da planilha ---------- */

function obterAba_() {
  const cfg = CONFIG.PLANILHA;
  const ss = cfg.ID ? SpreadsheetApp.openById(cfg.ID) : SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Planilha não encontrada: preencha CONFIG.PLANILHA.ID ou vincule o script à planilha.');

  if (cfg.ABA) {
    const aba = ss.getSheetByName(cfg.ABA);
    if (!aba) throw new Error('Aba "' + cfg.ABA + '" não encontrada.');
    return aba;
  }
  const aba = ss.getSheets().filter(function (a) { return indiceColuna_(a, cfg.COL_CODIGO); })[0];
  if (!aba) throw new Error('Nenhuma aba tem a coluna "' + cfg.COL_CODIGO + '" no cabeçalho.');
  return aba;
}

// Número (1-based) da coluna cujo cabeçalho é `nome`, ignorando maiúsculas, acentos e espaços extras; 0 se não houver
function indiceColuna_(aba, nome) {
  const ultima = aba.getLastColumn();
  if (!ultima) return 0;
  const alvo = normalizarTexto_(nome);
  const cab = aba.getRange(CONFIG.PLANILHA.LINHA_CABECALHO, 1, 1, ultima).getValues()[0];
  return cab.map(normalizarTexto_).indexOf(alvo) + 1;
}

// Garante a coluna no fim do cabeçalho (copiando a formatação do cabeçalho vizinho);
// `formato` (opcional) é o formato numérico aplicado às células de dados quando a coluna é criada
function garantirColuna_(aba, nome, formato) {
  const existente = indiceColuna_(aba, nome);
  if (existente) return existente;

  const linha = CONFIG.PLANILHA.LINHA_CABECALHO;
  const col = aba.getLastColumn() + 1;
  if (col > aba.getMaxColumns()) aba.insertColumnAfter(aba.getMaxColumns());
  if (col > 1) aba.getRange(linha, col - 1).copyFormatToRange(aba, col, col, linha, linha);
  aba.getRange(linha, col).setValue(nome);
  if (formato && aba.getMaxRows() > linha) aba.getRange(linha + 1, col, aba.getMaxRows() - linha, 1).setNumberFormat(formato);
  return col;
}

// "Nº", "N°" e "No" valem o mesmo (º e ° não se decompõem no NFD; relatórios usam os dois)
function normalizarTexto_(v) {
  return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u00BA\u00B0\u02DA]/g, 'o')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}
