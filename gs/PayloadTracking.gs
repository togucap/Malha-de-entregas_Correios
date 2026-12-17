/**
 * Exportação "Payload_Tracking": arquivo JSON numa pasta do Drive com informações selecionadas da
 * aba base, para uso em outro projeto. O arquivo é sobrescrito a cada geração (mesmo ID no Drive).
 *
 * Gerado pelo menu Correios › "Gerar Payload_Tracking (JSON)" e, automaticamente, no fim de cada
 * ciclo completo da atualização de status (Planilha.gs).
 *
 * Formato:
 * {
 *   "versao": 1,
 *   "geradoEm": "2026-11-19T14:00:00-03:00",
 *   "totalPedidos": 2,
 *   "pedidos": {
 *     "<Pedido_Parceiro>": { status, dataOcorrencia, cidade, dataPrevista, autorizacao, assistencia, parceiro, PedidoKabum }
 *   }
 * }
 * - Chave = Pedido_Parceiro; linhas sem Pedido_Parceiro ficam de fora.
 * - Datas "dd/MM/yyyy"; vazio = "" (nunca null).
 * - PedidoKabum = coluna "Pedido" da base (número como texto, com todos os dígitos). Como o arquivo é refeito
 *   por inteiro a cada geração, todos os pedidos passam a ter o campo na geração seguinte.
 * - assistencia = "Sim" se Assistencia_Tecnica estiver preenchida na base, senão "Não" (o nome não vai).
 * - Pedido_Parceiro repetido na base: fica a linha com a Data Ocorrencia mais recente
 *   (sem data nas duas, a que está mais abaixo na base, a mais nova).
 *
 * Coletas das transportadoras (dez/2026, aba Base_Transportadora; PAYLOAD_TRACKING.COLETAS): todo pedido ganha os
 * campos fonte ("tracking" | "transportadora"), transportadora, statusColeta, nfColeta, dataSolicitadaColeta,
 * previsaoColeta e dataColeta ("" sem coleta). A coleta vai:
 *   1. junto do pedido da base com o mesmo Pedido_Parceiro (= parceiro_pedido da coleta) ou, sem ele, com o mesmo
 *      Pedido (Kabum) — o status continua o do tracking (fonte "tracking");
 *   2. sem linha na base: pedido próprio (fonte "transportadora") pela chave parceiro_pedido ou, vazia, pelo pedido do
 *      marketplace da aba de retorno com o mesmo Pedido (Retorno_Extensão_Shopee/Amazon/Meli, coluna Pedido do cruzamento
 *      com o Anymarket): status = Status da coleta, dataOcorrencia = Data Coleta (sem ela, Data Solicitada),
 *      parceiro = Parceiro da coleta em maiúsculas ("Amazon" → "AMAZON"; sem ele, o da aba de retorno),
 *      PedidoKabum = Pedido, assistencia "Não", demais "";
 *   3. sem nenhuma chave: fica de fora (contada na mensagem).
 * Campos novos só acrescentados (versao continua 1). As extensões que leem o arquivo passam a achar esses pedidos.
 */

const PAYLOAD_TRACKING = {
  PASTA: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe', // drive compartilhado
  ARQUIVO: 'Payload_Tracking',
  VERSAO: 1,
  CHAVE: 'Pedido_Parceiro',
  // campo do JSON -> coluna da aba base
  CAMPOS: {
    status: 'Status tracking',
    dataOcorrencia: 'Data Ocorrencia',
    cidade: 'cidade ultima interação',
    dataPrevista: 'Data Prevista Entrega',
    autorizacao: 'Autorização Postagem',
    assistencia: 'Assistencia_Tecnica',
    parceiro: 'Parceiro_Nome',
    PedidoKabum: 'Pedido' // nov/2026: pedido da Kabum (coluna Pedido da base), como texto
  },
  SIM_NAO: ['assistencia'],                      // vai "Sim"/"Não" em vez do valor
  DATAS: ['dataOcorrencia', 'dataPrevista'],     // vão como "dd/MM/yyyy"
  COLETAS: true,                                 // dez/2026: coletas da Base_Transportadora no arquivo (false = como antes)
  // campo do JSON -> coluna da Base_Transportadora
  CAMPOS_COLETA: {
    transportadora: 'Transportadora',
    statusColeta: 'Status',
    nfColeta: 'NF Coleta',
    dataSolicitadaColeta: 'Data Solicitada',
    previsaoColeta: 'Previsão de coleta',
    dataColeta: 'Data Coleta'
  }
};

function menuGerarPayloadTracking() {
  const ss = SpreadsheetApp.getActive();
  try {
    ss.toast(gerarPayloadTracking('menu'), 'Correios', 20);
  } catch (e) {
    ss.toast(String(e && e.message ? e.message : e), 'Correios – erro', 60);
  }
}

/**
 * Gera o arquivo e registra no painel de execuções. origem: 'menu' | 'tracking' | 'painel' | gatilho.
 * Devolve o resumo; em erro, registra e repassa o erro.
 */
function gerarPayloadTracking(origem) {
  const o = typeof origem === 'string' ? origem : 'gatilho';
  gravarStatus_('json', { estado: 'executando', inicio: Date.now(), fim: null, origem: o, mensagem: 'Gerando o arquivo.' });
  try {
    const r = gerarPayloadTracking_();
    gravarStatus_('json', { estado: r.faltando.length ? 'alerta' : 'ok', fim: Date.now(), totalPedidos: r.quantidade, mensagem: r.msg });
    return r.msg;
  } catch (e) {
    gravarStatus_('json', { estado: 'erro', fim: Date.now(), mensagem: mensagemErro_(e) });
    throw e;
  }
}

/**
 * Lê a aba base, monta o JSON e sobrescreve o arquivo na pasta (cria se não existir).
 * Devolve { msg, quantidade, faltando }.
 */
function gerarPayloadTracking_() {
  const cfg = PAYLOAD_TRACKING;
  const aba = obterAba_();
  const fuso = aba.getParent().getSpreadsheetTimeZone();
  const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
  const total = Math.max(0, aba.getLastRow() - cab);
  const largura = aba.getLastColumn();

  const cabecalho = aba.getRange(cab, 1, 1, largura).getValues()[0].map(normalizarTexto_);
  const indice = function (nome) { return cabecalho.indexOf(normalizarTexto_(nome)); };
  const iChave = indice(cfg.CHAVE);
  if (iChave < 0) throw new Error('Payload_Tracking: coluna "' + cfg.CHAVE + '" não encontrada na aba "' + aba.getName() + '".');

  const campos = Object.keys(cfg.CAMPOS);
  const pos = {};
  const faltando = [];
  campos.forEach(function (c) {
    pos[c] = indice(cfg.CAMPOS[c]);
    if (pos[c] < 0) faltando.push(cfg.CAMPOS[c]);
  });
  const iData = pos.dataOcorrencia;

  const pedidos = {};
  const ordemData = {}; // chave -> ms da Data Ocorrencia da linha escolhida
  const porPedidoKabum = {}; // Pedido (Kabum) -> chave do pedido no arquivo (para juntar as coletas)
  let repetidos = 0;
  const linhas = total ? aba.getRange(cab + 1, 1, total, largura).getValues() : [];
  linhas.forEach(function (r) {
    const chave = textoPayload_(r[iChave]);
    if (!chave) return;

    const ms = iData >= 0 && ehData_(r[iData]) ? r[iData].getTime() : -1;
    if (pedidos[chave]) {
      repetidos++;
      if (ms < ordemData[chave]) return; // a já escolhida tem data mais recente
    }

    const item = {};
    campos.forEach(function (c) {
      const v = pos[c] < 0 ? '' : r[pos[c]];
      if (cfg.SIM_NAO.indexOf(c) >= 0) item[c] = textoPayload_(v) ? 'Sim' : 'Não';
      else if (cfg.DATAS.indexOf(c) >= 0) item[c] = ehData_(v) ? Utilities.formatDate(v, fuso, 'dd/MM/yyyy') : textoPayload_(v);
      else item[c] = textoPayload_(v);
    });
    pedidos[chave] = item;
    ordemData[chave] = ms;
  });
  Object.keys(pedidos).forEach(function (k) {
    const kb = chaveCruzamento_(pedidos[k].PedidoKabum);
    if (kb && !porPedidoKabum[kb]) porPedidoKabum[kb] = k;
  });

  const coletas = cfg.COLETAS ? juntarColetasPayload_(pedidos, porPedidoKabum) : null;

  const quantidade = Object.keys(pedidos).length;
  const json = JSON.stringify({
    versao: cfg.VERSAO,
    geradoEm: Utilities.formatDate(new Date(), fuso, "yyyy-MM-dd'T'HH:mm:ssXXX"),
    totalPedidos: quantidade,
    pedidos: pedidos
  }, null, 2);

  const arquivo = gravarArquivoJson_(cfg.PASTA, cfg.ARQUIVO, json);
  const msg = 'Payload_Tracking: ' + quantidade + ' pedido(s) gravado(s) em "' + arquivo.getName() + '"' +
    (repetidos ? ' (' + repetidos + ' linha(s) com Pedido_Parceiro repetido; ficou a mais recente)' : '') +
    (faltando.length ? '. Colunas não encontradas (vão vazias): ' + faltando.join(', ') : '') + '.' +
    (coletas ? ' ' + coletas.msg : '');
  console.log(msg);
  return { msg: msg, quantidade: quantidade, faltando: faltando };
}

/**
 * Junta as coletas da Base_Transportadora aos pedidos do arquivo (regras no cabeçalho). Altera `pedidos`.
 * Devolve { msg, juntas, novas, semChave }.
 */
function juntarColetasPayload_(pedidos, porPedidoKabum) {
  const cfg = PAYLOAD_TRACKING;
  const camposColeta = Object.keys(cfg.CAMPOS_COLETA);
  const vazio = function (item, fonte) {
    item.fonte = fonte;
    camposColeta.forEach(function (c) { if (item[c] == null) item[c] = ''; });
  };
  Object.keys(pedidos).forEach(function (k) { vazio(pedidos[k], 'tracking'); });
  if (typeof lerColetasTransportadora_ !== 'function') {
    return { msg: 'Coletas: script Transportadora ausente ou antigo (não entraram).', juntas: 0, novas: 0, semChave: 0 };
  }
  let lidas;
  try { lidas = lerColetasTransportadora_(); }
  catch (e) { return { msg: 'Coletas não entraram: ' + mensagemErro_(e) + '.', juntas: 0, novas: 0, semChave: 0 }; }
  if (!lidas.existe) return { msg: 'Coletas: aba ' + TRANSPORTADORA.nome + ' não existe (nada a juntar).', juntas: 0, novas: 0, semChave: 0 };

  const retorno = pedidosRetornoPayload_(); // Pedido (Kabum) -> { chave, parceiro }
  let juntas = 0, novas = 0, semChave = 0, repetidas = 0;
  lidas.registros.forEach(function (reg) {
    const dados = {};
    camposColeta.forEach(function (c) { dados[c] = reg[cfg.CAMPOS_COLETA[c]] || ''; });
    const pp = String(reg.parceiro_pedido || '').trim();
    const kb = chaveCruzamento_(reg.Pedido);
    // 1. pedido da base
    let chave = pp && pedidos[pp] ? pp : (porPedidoKabum[kb] || '');
    if (chave) {
      const item = pedidos[chave];
      if (item.transportadora || item.statusColeta) { repetidas++; return; } // já tem coleta (fica a primeira)
      camposColeta.forEach(function (c) { item[c] = dados[c]; });
      juntas++;
      return;
    }
    // 2. pedido próprio
    const doRetorno = retorno[kb] || null;
    chave = pp || (doRetorno ? doRetorno.chave : '');
    if (!chave) { semChave++; return; }
    if (pedidos[chave]) { repetidas++; return; }
    const item = {
      status: dados.statusColeta,
      dataOcorrencia: dados.dataColeta || dados.dataSolicitadaColeta,
      cidade: '',
      dataPrevista: '',
      autorizacao: '',
      assistencia: 'Não',
      parceiro: parceiroPayload_(reg.Parceiro) || (doRetorno ? doRetorno.parceiro : ''),
      PedidoKabum: String(reg.Pedido || '').trim()
    };
    vazio(item, 'transportadora');
    camposColeta.forEach(function (c) { item[c] = dados[c]; });
    pedidos[chave] = item;
    novas++;
  });
  const msg = 'Coletas das transportadoras: ' + juntas + ' junto(s) de pedido(s) do tracking, ' + novas + ' pedido(s) só da coleta' +
    (semChave ? ', ' + semChave + ' sem pedido do parceiro (sem parceiro_pedido nem linha na aba de retorno; fora do arquivo)' : '') +
    (repetidas ? ', ' + repetidas + ' repetida(s) para o mesmo pedido (fica a primeira)' : '') + '.';
  return { msg: msg, juntas: juntas, novas: novas, semChave: semChave };
}

// "Amazon" → "AMAZON", "Mercado Livre" → "MERCADO_LIVRE" (como o Parceiro_Nome da base)
function parceiroPayload_(v) {
  return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase().replace(/[\s.\-]+/g, '_');
}

// Pedido (Kabum, coluna "Pedido" das abas de retorno) -> { chave: pedido do marketplace, parceiro }; abas ausentes = nada
function pedidosRetornoPayload_() {
  const mapa = {};
  if (typeof obterAbaRetornoExtensao_ !== 'function') return mapa;
  const fontes = [];
  if (typeof RETORNO_EXTENSAO !== 'undefined') fontes.push({ cfg: RETORNO_EXTENSAO, parceiro: 'SHOPEE' });
  if (typeof RETORNO_EXTENSAO_AMAZON !== 'undefined') fontes.push({ cfg: RETORNO_EXTENSAO_AMAZON, parceiro: 'AMAZON' });
  if (typeof RETORNO_EXTENSAO_MELI !== 'undefined') fontes.push({ cfg: RETORNO_EXTENSAO_MELI, parceiro: 'MERCADO_LIVRE' });
  fontes.forEach(function (f) {
    try {
      const aba = obterAbaRetornoExtensao_(true, f.cfg);
      if (!aba || aba.getLastRow() < 2) return;
      const valores = aba.getRange(1, 1, aba.getLastRow(), aba.getLastColumn()).getDisplayValues();
      const cab = valores[0].map(normalizarTexto_);
      const iChave = cab.indexOf(normalizarTexto_(f.cfg.colunas[0].titulo));
      const iPedido = cab.indexOf(normalizarTexto_('Pedido'));
      if (iChave < 0 || iPedido < 0) return;
      for (let i = 1; i < valores.length; i++) {
        const kb = chaveCruzamento_(String(valores[i][iPedido]).trim());
        const chave = String(valores[i][iChave]).trim();
        if (kb && chave && !mapa[kb]) mapa[kb] = { chave: chave, parceiro: f.parceiro };
      }
    } catch (e) { /* aba de retorno é só uma ajuda para achar a chave */ }
  });
  return mapa;
}

// Sobrescreve o arquivo de mesmo nome na pasta (mantém o ID); se não existir, cria
function gravarArquivoJson_(pastaId, nome, conteudo) {
  const pasta = DriveApp.getFolderById(pastaId);
  const it = pasta.getFilesByName(nome);
  let arquivo = null;
  while (it.hasNext()) { // mais de um com o mesmo nome: usa o atualizado mais recentemente
    const f = it.next();
    if (!arquivo || f.getLastUpdated() > arquivo.getLastUpdated()) arquivo = f;
  }
  if (!arquivo) return pasta.createFile(nome, conteudo, 'application/json');

  if (conteudo.length < 9 * 1024 * 1024) {
    arquivo.setContent(conteudo); // setContent aceita até 10 MB
  } else {
    // arquivo grande: atualiza pelo serviço avançado Drive API v3 (já usado pelos cruzamentos)
    Drive.Files.update({}, arquivo.getId(), Utilities.newBlob(conteudo, 'application/json', nome), { supportsAllDrives: true });
  }
  return arquivo;
}

// Valor da célula como texto: números com todos os dígitos, sem espaços nas pontas
function textoPayload_(v) {
  if (v === null || v === undefined) return '';
  if (ehData_(v)) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'dd/MM/yyyy');
  return String(numeroComoTexto_(v)).trim();
}

function ehData_(v) {
  return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime());
}
