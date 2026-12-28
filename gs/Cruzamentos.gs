/**
 * Cruzamentos da aba base (CONFIG.PLANILHA.ABA) com relatórios em pastas do Drive.
 * Para um novo cruzamento, acrescente um item em CRUZAMENTOS; o botão do menu executa todos, na ordem da lista.
 *
 * Cada item:
 *   id                 nome interno (usado por ignorarLinhasDe)
 *   rotulo             nome curto na plaqueta do painel de execuções
 *   pasta, arquivo, aba  ID da pasta no Drive, nome do arquivo (com ou sem extensão), aba (vazio = primeira)
 *   chaveBase / chaveRelatorio  colunas comparadas
 *   rastreioRelatorio  (opcional) coluna do relatório com o código de rastreio: a chave passa a ser
 *                      pedido + rastreio, comparando com os códigos da linha da base ("Código convertido"
 *                      e o código da própria coluna "Autorização Postagem")
 *   ignorarLinhasDe    (opcional) id de um cruzamento anterior: as linhas que tiveram correspondência
 *                      nele não são cruzadas aqui (a coluna fica vazia)
 *   abaBase            (opcional) aba cruzada em vez da base (ex.: 'Base_Correios'); sem ela, CONFIG.PLANILHA.ABA
 *   prefixoChave       (opcional) só as linhas da aba cuja chave começa com este texto são cruzadas (ex.: 'SO');
 *                      as demais são ignoradas. Chave do relatório sem o prefixo também casa com prefixo + chave.
 *   satelite           (opcional) id em SATELITES (gs/Satelites): lê o pacote do satélite no lugar do relatório
 *                      quando ele estiver em dia com o relatório; senão, o relatório como sempre
 *   aposTracking       (opcional) true = na cadeia, roda depois do tracking (Cadeia.gs); os demais rodam antes.
 *                      O menu "Cruzar com relatórios do Drive" e o botão do painel continuam rodando todos, na ordem da lista.
 *   colunas            gravadas na base, de dois tipos:
 *     { relatorio: 'Coluna do relatório', base: 'Coluna da base' } -> traz o valor da coluna
 *       + texto: true -> coluna formatada como texto antes de gravar (números longos sem notação científica)
 *       + maxCaracteres: N -> grava só os N primeiros caracteres do valor
 *     { base: 'Coluna da base', presenca: true }                    -> "Sim" / "Não" se a chave consta no relatório
 *
 * Regras:
 * - A chave é comparada como texto, sem espaços nas pontas e sem diferenciar maiúsculas.
 * - Valor trazido: vale a primeira linha do relatório com a coluna preenchida; linha sem
 *   correspondência mantém o valor que já estava na base.
 * - Presença: toda linha com chave recebe "Sim" ou "Não" (reflete o relatório atual); linha sem chave fica vazia.
 * - Um cruzamento com erro (arquivo ou coluna não encontrada) não impede os demais; quem depende
 *   dele (ignorarLinhasDe) não é executado.
 *
 * Execução em etapas (um clique basta): cada execução vai até ~TEMPO_MAXIMO_MS. Se o tempo acabar
 * no meio de um CSV, a leitura para numa quebra de linha e o progresso fica salvo (posição no arquivo
 * em CRUZ_ESTADO e as linhas já encontradas em mapas de bits CRUZ_BITS_*); um gatilho de uso único
 * (continuarCruzamentos) segue dali em ~1 min, até o último cruzamento. O resultado final vai para o
 * registro de execuções e para a nota do cabeçalho da coluna da chave (ex.: "Pedido").
 */

const CRUZAMENTOS = [
  {
    id: 'parceiros',
    rotulo: 'Anymarket OUT',
    pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe',
    arquivo: 'Consolidado_Anymarket_OUT', // "_OUT" = parceiros externos; hoje .csv (também acharia .xlsx)
    aba: '',
    chaveBase: 'Pedido',
    chaveRelatorio: 'pedido_codigo',
    satelite: 'anymarket', // dez/2026: pacote do satélite no lugar do CSV quando estiver em dia (gs/Satelites)
    colunas: [
      { relatorio: 'Parceiro', base: 'Parceiro_Nome' },
      { relatorio: 'parceiro_pedido', base: 'Pedido_Parceiro', texto: true }
    ]
  },
  {
    // dez/2026: Base_Correios (Consolidado_Correios, gs/BaseCorreios) × Ordem de serviço, antes do tracking
    id: 'osCorreios',
    rotulo: 'Correios × OS',
    pasta: '15e1QbjoUii-tvNa180pwRcAKJTyxQlkP',
    arquivo: 'Relatorio Ordem de Serviço - Consolidado',
    aba: '',
    abaBase: 'Base_Correios',
    chaveBase: 'Controle do Cliente',
    chaveRelatorio: 'Nº Ordem de Serviço',
    prefixoChave: 'SO', // só "Controle do Cliente" que começa com SO; os demais são ignorados
    satelite: 'ordemServico', // dez/2026 (fase 3): pacote do satélite no lugar do relatório quando estiver em dia
    colunas: [
      { relatorio: 'Nome do produto', base: 'Nome do produto', maxCaracteres: 50 }, // no relatório o nome vem repetido e longo
      { relatorio: 'Número do Pedido', base: 'Número do Pedido', texto: true }
    ]
  },
  {
    id: 'ordemServico',
    rotulo: 'Ordem de serviço',
    pasta: '15e1QbjoUii-tvNa180pwRcAKJTyxQlkP',
    arquivo: 'Relatorio Ordem de Serviço - Consolidado',
    aba: '',
    chaveBase: 'Pedido',
    chaveRelatorio: 'Número do Pedido',
    rastreioRelatorio: 'Código do Rastreio da Postagem',
    satelite: 'ordemServico', // o mesmo pacote do osCorreios (o relatório deixa de ser lido duas vezes na cadeia)
    aposTracking: true, // pedido + rastreio: precisa do "Código convertido" já atualizado pelo tracking (dez/2026)
    colunas: [{ relatorio: 'Nome da Assistência Técnica', base: 'Assistencia_Tecnica' }]
  },
  {
    id: 'listaMspc',
    rotulo: 'Lista MSPC',
    pasta: '12d0yusktFNnojVKtxlLHGXGUiE-7ivNc',
    arquivo: 'Lista MSPC', // entradas de produtos no estoque
    aba: '',
    chaveBase: 'Pedido',
    chaveRelatorio: 'Num do pedido',
    ignorarLinhasDe: 'ordemServico', // linha com Ordem de Serviço (pedido + rastreio) não é cruzada aqui
    satelite: 'listaMspc', // dez/2026 (fase 3)
    aposTracking: true, // depende da Ordem de serviço da mesma rodada
    colunas: [{ base: 'Entrada_Lista', presenca: true }]
  }
];

const PRESENCA_SIM = 'Sim';
const PRESENCA_NAO = 'Não';
const CRUZ_ESTADO_PROP = 'CRUZ_ESTADO';
const CRUZ_BITS_PREFIXO = 'CRUZ_BITS_';
const FUNCAO_CONTINUAR_CRUZAMENTOS = 'continuarCruzamentos';

function menuCruzarRelatorios() {
  const ss = SpreadsheetApp.getActive();
  ss.toast('Cruzando a base com os relatórios do Drive...', 'Correios', 10);
  try {
    ss.toast(iniciarCruzamentos_('menu'), 'Correios', 60);
  } catch (e) {
    ss.toast(String(e && e.message ? e.message : e), 'Correios – erro', 60);
  }
}

function cruzarRelatorios() {
  return iniciarCruzamentos_('editor');
}

/**
 * Começa os cruzamentos do primeiro item (descarta uma rodada anterior não concluída).
 * origem (painel de execuções): 'menu' | 'cadeia' | 'painel' | 'editor'.
 * opcoes (cadeia): { ids: só esses cruzamentos, na ordem de CRUZAMENTOS; etapaCadeia: etapa da cadeia que esta
 *   rodada avança no fim; depois: { id: mensagem } relatórios que ficam "na fila" para uma rodada seguinte }.
 * Sem opções: todos os itens de CRUZAMENTOS (menu, botão do painel, editor).
 */
function iniciarCruzamentos_(origem, opcoes) {
  const op = opcoes || {};
  const inicio = Date.now();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return MSG_OCUPADO;
  cruzamentoGravou_ = false;
  try {
    limparEstadoCruzamentos_();
    const ids = CRUZAMENTOS.map(function (c) { return c.id; })
      .filter(function (id) { return !op.ids || op.ids.indexOf(id) >= 0; });
    const anteriores = op.ids ? (lerStatus_('cruzamentos').relatorios || {}) : {};
    const relatorios = {};
    CRUZAMENTOS.forEach(function (c) {
      if (ids.indexOf(c.id) >= 0) relatorios[c.id] = { estado: 'agendado', mensagem: 'Na fila.' };
      else if (op.depois && op.depois[c.id]) relatorios[c.id] = { estado: 'agendado', mensagem: op.depois[c.id] };
      else if (anteriores[c.id]) relatorios[c.id] = anteriores[c.id]; // resultado da rodada anterior (ex.: Anymarket, antes do tracking)
    });
    gravarStatus_('cruzamentos', { estado: 'executando', inicio: Date.now(), fim: null, origem: origem, proxima: null,
      relatorios: relatorios, mensagem: 'Rodada iniciada' + (op.ids ? ': ' + itensDaRodada_({ ids: ids }).map(function (c) { return c.rotulo || c.arquivo; }).join(', ') : '') + '.' });
    return executarCruzamentos_({ etapa: 0, ids: op.ids ? ids : null, etapaCadeia: op.etapaCadeia || null, resultados: [], csv: null });
  } catch (e) {
    erroCruzamentos_(e, op.etapaCadeia);
    throw e;
  } finally {
    regerarPainelNosCruzamentos_(inicio); // colunas da base regravadas
    lock.releaseLock();
  }
}

/**
 * Painel_JSON depois de uma execução dos cruzamentos (dez/2026). Antes regerava em toda execução (inclusive nas
 * parciais de um CSV) e sem olhar o tempo: com a base grande, a regeneração levava minutos depois do resultado e
 * podia passar do limite de 6 min do Apps Script (a execução era encerrada sem marcar nada). Agora:
 *   - marca pendente antes (se a execução for encerrada no meio, a manutenção regera);
 *   - rodada ainda em andamento: não regera (regera no fim da rodada);
 *   - fim da rodada: regera se couber antes de LIMITE_EXECUCAO_MS (pela duração da última regeneração);
 *     sem tempo, agenda uma execução própria em ~1 min (regerarPainelAgendado, gs/PainelDados).
 * A tela IN só é marcada pendente (a manutenção do manterPainelDados regera em até 10 min).
 */
function regerarPainelNosCruzamentos_(inicio) {
  const props = PropertiesService.getScriptProperties();
  // nada gravado nesta execução (fase 4): só regera se uma execução anterior da rodada deixou pendente
  if (cruzamentoGravou_) {
    marcarPainelInPendente_();
    marcarPainelPendente_();
  }
  if (props.getProperty(CRUZ_ESTADO_PROP)) return; // rodada continua na próxima execução
  if (!props.getProperty(PAINEL_DADOS.PENDENTE_PROP)) {
    console.log(PAINEL_DADOS.ABA_JSON + ': os relatórios não mudaram nada na base; não regerado.');
    return;
  }
  const duracao = Number(props.getProperty(PAINEL_DADOS.DURACAO_PROP) || 60000);
  if (Date.now() - inicio + duracao * 1.5 + 10000 > CONFIG.PLANILHA.LIMITE_EXECUCAO_MS) {
    console.log(PAINEL_DADOS.ABA_JSON + ': sem tempo nesta execução (última regeneração levou ' + Math.round(duracao / 1000) +
      ' s); regera numa execução própria em ~1 min.');
    agendarRegeneracaoPainel_();
    return;
  }
  regerarPainelDadosSeguro_('relatórios do Drive');
}

// Cruzamentos da rodada: estado.ids (rodada parcial da cadeia) ou todos, sempre na ordem de CRUZAMENTOS
function itensDaRodada_(estado) {
  if (!estado.ids) return CRUZAMENTOS;
  return CRUZAMENTOS.filter(function (c) { return estado.ids.indexOf(c.id) >= 0; });
}

// Rodada interrompida por erro: registra no painel e deixa a cadeia seguir para a próxima etapa
function erroCruzamentos_(e, etapaCadeia) {
  gravarStatus_('cruzamentos', { estado: 'erro', fim: Date.now(), proxima: null, mensagem: mensagemErro_(e) });
  avancarCadeia_(etapaCadeia || 'cruzamentos', 'Relatórios do Drive: ' + mensagemErro_(e));
}

// Situação de um relatório no painel (mescla no registro da rodada)
function statusRelatorio_(id, mudancas) {
  const s = lerStatus_('cruzamentos');
  const relatorios = s.relatorios || {};
  const r = relatorios[id] || {};
  Object.keys(mudancas).forEach(function (k) { r[k] = mudancas[k]; });
  relatorios[id] = r;
  gravarStatus_('cruzamentos', { relatorios: relatorios });
}

// Disparada pelos gatilhos de uso único agendados por executarCruzamentos_
function continuarCruzamentos(e) {
  removerGatilhos_(FUNCAO_CONTINUAR_CRUZAMENTOS, e && e.triggerUid);
  const inicio = Date.now();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) { // outra execução em andamento: tenta de novo depois
    agendarGatilho_(FUNCAO_CONTINUAR_CRUZAMENTOS, CONFIG.PLANILHA.ESPERA_CONTINUACAO_MS);
    return;
  }
  cruzamentoGravou_ = false;
  let estado = null;
  try {
    const texto = PropertiesService.getScriptProperties().getProperty(CRUZ_ESTADO_PROP);
    if (!texto) return;
    estado = JSON.parse(texto);
    console.log(executarCruzamentos_(estado));
    regerarPainelNosCruzamentos_(inicio);
  } catch (e) {
    erroCruzamentos_(e, estado && estado.etapaCadeia);
    regerarPainelNosCruzamentos_(inicio);
    throw e;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Executa os cruzamentos a partir de estado.etapa até acabar o tempo desta execução.
 * estado = { etapa (posição em itensDaRodada_), ids (rodada parcial) ou null, etapaCadeia, resultados: [mensagens],
 *   csv: retomada do CSV em leitura ou null }.
 */
function executarCruzamentos_(estado) {
  const cfg = CONFIG.PLANILHA;
  const itens = itensDaRodada_(estado);
  const inicio = Date.now();
  const prazo = inicio + cfg.TEMPO_MAXIMO_MS;
  const aba = obterAba_();
  // execuções seguidas sem avanço (ex.: encerradas à força pelo Apps Script) param a rodada
  estado.semAvanco = (estado.semAvanco || 0) + 1;
  if (estado.semAvanco > cfg.MAX_FALHAS) {
    limparEstadoCruzamentos_();
    throw new Error('Cruzamentos interrompidos: ' + cfg.MAX_FALHAS + ' execuções seguidas sem avanço em "' +
      (itens[estado.etapa] || {}).arquivo + '". Resultados até aqui: ' + (estado.resultados.join(' | ') || 'nenhum'));
  }
  // rede de segurança: se o Apps Script encerrar esta execução à força, retoma do último ponto salvo
  salvarEstadoCruzamentos_(estado);
  agendarGatilho_(FUNCAO_CONTINUAR_CRUZAMENTOS, cfg.ESPERA_SEGURANCA_MS);
  gravarStatus_('cruzamentos', { estado: 'executando', proxima: null });
  const espera = function (texto) {
    gravarStatus_('cruzamentos', { estado: 'aguardando', proxima: Date.now() + cfg.ESPERA_CONTINUACAO_MS, mensagem: texto });
    return texto;
  };

  while (estado.etapa < itens.length) {
    const c = itens[estado.etapa];
    statusRelatorio_(c.id, { estado: 'executando', mensagem: estado.csv ? 'Continuando a leitura.' : 'Lendo o relatório.' });
    let r, abaItem = aba;
    try {
      abaItem = abaDoCruzamento_(aba, c);
      r = executarEtapaCruzamento_(abaItem, c, prazo, estado.csv, estado.csv ? estado.alteradasItem : 0);
    } catch (e) {
      apagarBits_(c.id);
      r = { concluida: true, erro: true, msg: c.arquivo + ': ERRO – ' + mensagemErro_(e) };
    }

    estado.semAvanco = 0;
    if (!r.concluida) {
      estado.alteradasItem = (estado.csv ? estado.alteradasItem || 0 : 0) + (r.alteradas || 0);
      estado.csv = r.retomada;
      salvarEstadoCruzamentos_(estado);
      agendarGatilho_(FUNCAO_CONTINUAR_CRUZAMENTOS, cfg.ESPERA_CONTINUACAO_MS);
      statusRelatorio_(c.id, { estado: 'aguardando', progresso: r.progresso, mensagem: r.progresso + '% lido; continua em ~1 min.' });
      return espera(estado.resultados.concat(c.arquivo + ': ' + r.progresso + '% lido').join(' | ') +
        ' | Continua sozinho em ~1 min; o resultado final fica na nota do cabeçalho "' + c.chaveBase + '".');
    }

    statusRelatorio_(c.id, { estado: r.erro ? 'erro' : 'ok', progresso: null, fim: Date.now(), mensagem: r.msg });
    if (c.abaBase && abaItem !== aba) notaCruzamentoAba_(abaItem, c, r.msg); // resultado também na aba cruzada
    estado.resultados.push(r.msg);
    if (r.erro) estado.erros = (estado.erros || 0) + 1;
    estado.csv = null;
    estado.etapa++;
    // próximo relatório só nesta execução se ainda sobrar bastante tempo (xlsx/planilha não podem ser pausados)
    if (estado.etapa < itens.length && Date.now() - inicio > cfg.TEMPO_MAXIMO_MS / 3) {
      salvarEstadoCruzamentos_(estado);
      agendarGatilho_(FUNCAO_CONTINUAR_CRUZAMENTOS, cfg.ESPERA_CONTINUACAO_MS);
      return espera(estado.resultados.join(' | ') + ' | Continua sozinho em ~1 min com "' + itens[estado.etapa].arquivo + '".');
    }
  }

  const msg = estado.resultados.join(' | ');
  registrarResultadoCruzamentos_(aba, msg, estado.ids ? itens : null);
  limparEstadoCruzamentos_();
  gravarStatus_('cruzamentos', { estado: estado.erros ? 'alerta' : 'ok', fim: Date.now(), proxima: null, mensagem: msg });
  avancarCadeia_(estado.etapaCadeia || 'cruzamentos', estado.erros ? estado.erros + ' relatório(s) com erro' : null);
  return msg;
}

/**
 * Algum cruzamento gravou na planilha nesta execução? (fase 4, dez/2026) Cada coluna só é regravada se algum valor
 * mudou; sem nenhuma gravação, o Painel_JSON, a tela IN e o índice do Recebimento não são marcados para regerar.
 */
let cruzamentoGravou_ = false;

// A célula ficaria igual? (data pela hora; o resto pelo texto: 123 e "123" gravam o mesmo numa coluna sem formato)
function mesmoValorCelula_(a, b) {
  if (a === b) return true;
  const da = Object.prototype.toString.call(a) === '[object Date]', db = Object.prototype.toString.call(b) === '[object Date]';
  if (da || db) return da && db && a.getTime() === b.getTime();
  return String(a == null ? '' : a) === String(b == null ? '' : b);
}

/**
 * Executa (ou continua) um cruzamento. Devolve { concluida: true, msg, alteradas } ao terminar, ou
 * { concluida: false, retomada, progresso, alteradas } se o CSV parou pelo prazo. alteradas = células que mudaram
 * nesta chamada; `acumulado` = as das partes anteriores do mesmo relatório (só para a mensagem).
 */
function executarEtapaCruzamento_(aba, c, prazo, retomada, acumulado) {
  const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
  // chave da linha da aba; com prefixoChave, a que não começa com ele fica de fora ('')
  const chaveLinha = function (v) {
    const k = chaveCruzamento_(v);
    return k && c.prefixoChave && k.indexOf(c.prefixoChave) !== 0 ? '' : k;
  };
  const colChave = indiceColuna_(aba, c.chaveBase);
  if (!colChave) throw new Error('coluna "' + c.chaveBase + '" não encontrada na aba "' + aba.getName() + '"');
  const total = aba.getLastRow() - cab;
  if (total <= 0) return { concluida: true, msg: c.arquivo + ': nenhuma linha na base.' };

  let ignorar = null;
  if (c.ignorarLinhasDe) {
    ignorar = lerBits_(c.ignorarLinhasDe, 0, total);
    if (!ignorar) {
      return { concluida: true, msg: c.arquivo + ': não executado (depende do cruzamento "' + c.ignorarLinhasDe + '", que não foi concluído)' };
    }
  }

  // chaves de cada linha da base: pedido, ou pedido|rastreio para cada código de rastreio da linha
  const pedidos = aba.getRange(cab + 1, colChave, total, 1).getValues();
  const rastreios = c.rastreioRelatorio ? codigosRastreioDaBase_(aba, total) : null;
  const linhasPorChave = Object.create(null); // só as chaves da base são guardadas durante a leitura
  pedidos.forEach(function (r, i) {
    const pedido = chaveLinha(r[0]);
    if (!pedido || (ignorar && ignorar[i])) return;
    const chaves = rastreios ? rastreios[i].map(function (cod) { return pedido + '|' + cod; }) : [pedido];
    chaves.forEach(function (k) { (linhasPorChave[k] = linhasPorChave[k] || []).push(i); });
  });

  // bits[0][i]: linha i teve correspondência; bits[k + 1][i]: coluna trazida k já recebeu valor nesta rodada
  const trazidas = c.colunas.filter(function (col) { return !col.presenca; });
  let bits = retomada ? lerListaBits_(c.id, trazidas.length + 1, total) : null;
  if (!bits) bits = Array.from({ length: trazidas.length + 1 }, function () { return novoBits_(total); });
  const novosValores = trazidas.map(function () { return {}; }); // linha -> valor a gravar
  const deslocamento = c.rastreioRelatorio ? 2 : 1;
  const colunasLidas = [c.chaveRelatorio]
    .concat(c.rastreioRelatorio ? [c.rastreioRelatorio] : [])
    .concat(trazidas.map(function (col) { return col.relatorio; }));

  // com `satelite`: o pacote do satélite no lugar do relatório, se estiver em dia (gs/Satelites)
  const rel = percorrerComSatelite_(c, colunasLidas, function (v) {
    const pedido = chaveCruzamento_(v[0]);
    if (!pedido) return;
    let linhas = linhasPorChave[c.rastreioRelatorio ? pedido + '|' + chaveCruzamento_(normalizarCodigo_(v[1])) : pedido];
    // relatório sem o prefixo (ex.: "123" na OS e "SO123" na aba)
    if (!linhas && c.prefixoChave && !c.rastreioRelatorio && pedido.indexOf(c.prefixoChave) !== 0) linhas = linhasPorChave[c.prefixoChave + pedido];
    if (!linhas) return;
    for (let j = 0; j < linhas.length; j++) {
      const i = linhas[j];
      bits[0][i] = true;
      for (let k = 0; k < trazidas.length; k++) {
        const x = v[k + deslocamento];
        if (x !== '' && x != null && !bits[k + 1][i]) {
          bits[k + 1][i] = true;
          novosValores[k][i] = trazidas[k].maxCaracteres ? String(x).trim().slice(0, trazidas[k].maxCaracteres).trim() : x;
        }
      }
    }
  }, prazo, retomada);

  // colunas trazidas: só as linhas que ganharam valor nesta parte; a coluna só é regravada se algum valor mudou
  let alteradas = 0;
  trazidas.forEach(function (col, k) {
    const linhas = Object.keys(novosValores[k]);
    if (!linhas.length && !col.texto) return;
    const rng = aba.getRange(cab + 1, garantirColuna_(aba, col.base, col.texto ? '@' : null), total, 1);
    const valores = rng.getValues();
    let mudou = 0;
    linhas.forEach(function (i) {
      const novo = col.texto ? numeroComoTexto_(novosValores[k][i]) : novosValores[k][i];
      if (!mesmoValorCelula_(valores[i][0], novo)) { valores[i][0] = novo; mudou++; }
    });
    if (col.texto) {
      // números já gravados viram texto com todos os dígitos (conta como mudança)
      valores.forEach(function (r) { const t = numeroComoTexto_(r[0]); if (t !== r[0]) { r[0] = t; mudou++; } });
    }
    if (!mudou) return;
    if (col.texto) rng.setNumberFormat('@'); // texto ANTES de gravar
    rng.setValues(valores);
    alteradas += mudou;
    cruzamentoGravou_ = true;
  });

  if (rel.retomada) {
    salvarListaBits_(c.id, bits);
    return { concluida: false, retomada: rel.retomada, progresso: Math.floor(100 * rel.retomada.posicao / rel.retomada.tamanho), alteradas: alteradas };
  }

  // fim do relatório: colunas de presença e contagem
  let encontrados = 0, semCorrespondencia = 0, ignorados = 0, foraPrefixo = 0;
  pedidos.forEach(function (r, i) {
    if (!chaveCruzamento_(r[0])) return;
    if (!chaveLinha(r[0])) foraPrefixo++;
    else if (ignorar && ignorar[i]) ignorados++;
    else if (bits[0][i]) encontrados++;
    else semCorrespondencia++;
  });
  c.colunas.filter(function (col) { return col.presenca; }).forEach(function (col) {
    const rng = aba.getRange(cab + 1, garantirColuna_(aba, col.base), total, 1);
    const valores = rng.getValues();
    let mudou = 0;
    for (let i = 0; i < total; i++) {
      if (!chaveLinha(pedidos[i][0])) continue;
      const novo = ignorar && ignorar[i] ? '' : bits[0][i] ? PRESENCA_SIM : PRESENCA_NAO;
      if (!mesmoValorCelula_(valores[i][0], novo)) { valores[i][0] = novo; mudou++; }
    }
    if (!mudou) return;
    rng.setValues(valores);
    alteradas += mudou;
    cruzamentoGravou_ = true;
  });
  const totalAlteradas = (acumulado || 0) + alteradas;
  salvarListaBits_(c.id, [bits[0]]); // linhas com correspondência, para quem depende deste cruzamento

  return {
    concluida: true,
    msg: rel.nome + ' (' + rel.linhas + ' linhas): ' + encontrados + ' encontrado(s), ' + semCorrespondencia +
      ' não encontrado(s)' + (ignorados ? ', ' + ignorados + ' ignorado(s) por ' + c.ignorarLinhasDe : '') +
      (foraPrefixo ? ', ' + foraPrefixo + ' fora do padrão "' + c.prefixoChave + '" (ignorada(s))' : '') +
      ' (' + (c.abaBase ? aba.getName() + ': ' : '') + c.colunas.map(function (col) { return col.base; }).join(', ') + ').' +
      (totalAlteradas ? ' ' + totalAlteradas + ' célula(s) alterada(s).' : ' Nada mudou na aba.') +
      (rel.nota ? ' [' + rel.nota + ']' : ''),
    alteradas: alteradas
  };
}

// Aba cruzada pelo item: a base ou, com abaBase, outra aba da mesma planilha (achada sem acento/maiúsculas)
function abaDoCruzamento_(base, c) {
  if (!c.abaBase) return base;
  const alvo = normalizarTexto_(c.abaBase);
  const aba = base.getParent().getSheets().filter(function (a) { return normalizarTexto_(a.getName()) === alvo; })[0];
  if (!aba) throw new Error('aba "' + c.abaBase + '" não encontrada' + (typeof BASE_CORREIOS !== 'undefined' && normalizarTexto_(BASE_CORREIOS.aba) === alvo
    ? ' (importe o ' + BASE_CORREIOS.arquivo + ': menu Correios › "Importar Consolidado_Correios (Base_Correios)")' : ''));
  return aba;
}

// Resultado na nota do cabeçalho da primeira coluna trazida da aba cruzada (abaBase)
function notaCruzamentoAba_(aba, c, msg) {
  try {
    const col = indiceColuna_(aba, c.colunas[0].base);
    if (!col) return;
    const quando = Utilities.formatDate(new Date(), aba.getParent().getSpreadsheetTimeZone(), 'dd/MM/yyyy HH:mm');
    aba.getRange(CONFIG.PLANILHA.LINHA_CABECALHO, col).setNote('Último cruzamento com o ' + c.arquivo + ' (' + quando + '):\n' + msg);
  } catch (e) {
    console.warn('Nota do cruzamento ' + c.id + ': ' + mensagemErro_(e));
  }
}

/**
 * Códigos de rastreio de cada linha da base, já no formato da chave: os do "Código convertido"
 * e o código da própria coluna "Autorização Postagem" (rastreio de 13, Jadlog etc.).
 */
function codigosRastreioDaBase_(aba, total) {
  const cfg = CONFIG.PLANILHA;
  const convertidos = lerColunaOpcional_(aba, cfg.COL_CONVERTIDO, total);
  const codigos = lerColunaOpcional_(aba, cfg.COL_CODIGO, total);
  const linhas = [];
  for (let i = 0; i < total; i++) {
    const lista = [];
    const incluir = function (c) { const k = chaveCruzamento_(c); if (k && lista.indexOf(k) < 0) lista.push(k); };
    if (convertidos) codigosDaCelula_(convertidos[i][0]).forEach(incluir);
    if (codigos) incluir(normalizarCodigo_(codigos[i][0]));
    linhas.push(lista);
  }
  return linhas;
}

// Número -> texto com todos os dígitos (1.23456789012E+15 -> "1234567890120000"); outros valores ficam iguais
function numeroComoTexto_(v) {
  if (typeof v !== 'number') return v;
  return Number.isInteger(v) && Math.abs(v) < 1e21 ? v.toFixed(0) : String(v);
}

// Número inteiro vira texto sem casas decimais (o Excel pode trazer 12345 como número)
function chaveCruzamento_(v) {
  if (v === '' || v == null) return '';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(v).trim();
  return String(v).trim().toUpperCase();
}

/* ---------- Estado entre execuções ---------- */

function salvarEstadoCruzamentos_(estado) {
  PropertiesService.getScriptProperties().setProperty(CRUZ_ESTADO_PROP, JSON.stringify(estado));
}

// Fim da rodada (ou cancelamento): apaga estado, mapas de bits e gatilho pendente
function limparEstadoCruzamentos_() {
  const props = PropertiesService.getScriptProperties();
  props.deleteProperty(CRUZ_ESTADO_PROP);
  // só os mapas dos itens de CRUZAMENTOS (os cruzamentos manuais do Pedido das abas Retorno_Extensão_Shopee/Amazon têm os seus)
  const prefixos = CRUZAMENTOS.map(function (c) { return CRUZ_BITS_PREFIXO + c.id + '_'; });
  Object.keys(props.getProperties()).forEach(function (k) {
    if (prefixos.some(function (p) { return k.indexOf(p) === 0; })) props.deleteProperty(k);
  });
  removerGatilhos_(FUNCAO_CONTINUAR_CRUZAMENTOS);
}

// Resultado da última rodada como nota no cabeçalho da coluna da chave (fica visível na planilha).
// itens = rodada parcial da cadeia (a nota diz quais relatórios); null = todos.
function registrarResultadoCruzamentos_(aba, msg, itens) {
  const col = indiceColuna_(aba, CRUZAMENTOS[0].chaveBase);
  if (!col) return;
  const quando = Utilities.formatDate(new Date(), aba.getParent().getSpreadsheetTimeZone(), 'dd/MM/yyyy HH:mm');
  const quais = itens ? '; ' + itens.map(function (c) { return c.rotulo || c.arquivo; }).join(', ') : '';
  aba.getRange(CONFIG.PLANILHA.LINHA_CABECALHO, col).setNote('Último cruzamento com relatórios (' + quando + quais + '):\n' + msg.split(' | ').join('\n'));
}

/* ---------- Mapas de bits (uma linha da base por bit), guardados nas Propriedades do script ---------- */

function novoBits_(total) {
  const b = new Array(total);
  for (let i = 0; i < total; i++) b[i] = false;
  return b;
}

function salvarListaBits_(id, lista) {
  apagarBits_(id);
  const props = {};
  lista.forEach(function (bits, n) {
    codificarBits_(bits).forEach(function (pedaco, p) { props[CRUZ_BITS_PREFIXO + id + '_' + n + '_' + p] = pedaco; });
  });
  PropertiesService.getScriptProperties().setProperties(props);
}

function lerListaBits_(id, quantidade, total) {
  const lista = [];
  for (let n = 0; n < quantidade; n++) {
    const bits = lerBits_(id, n, total);
    if (!bits) return null;
    lista.push(bits);
  }
  return lista;
}

// Mapa n do cruzamento `id`, ou null se não houver
function lerBits_(id, n, total) {
  const props = PropertiesService.getScriptProperties();
  let texto = '';
  for (let p = 0; ; p++) {
    const pedaco = props.getProperty(CRUZ_BITS_PREFIXO + id + '_' + n + '_' + p);
    if (pedaco === null) break;
    texto += pedaco;
  }
  if (!texto) return null;
  const bytes = Utilities.base64Decode(texto);
  const bits = novoBits_(total);
  for (let i = 0; i < total; i++) bits[i] = !!((bytes[i >> 3] & 0xFF) & (1 << (i & 7)));
  return bits;
}

function apagarBits_(id) {
  const props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties()).forEach(function (k) {
    if (k.indexOf(CRUZ_BITS_PREFIXO + id + '_') === 0) props.deleteProperty(k);
  });
}

// base64 em pedaços de 8000 caracteres (limite de 9 KB por propriedade)
function codificarBits_(bits) {
  const bytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8 && i + j < bits.length; j++) if (bits[i + j]) b |= 1 << j;
    bytes.push(b > 127 ? b - 256 : b);
  }
  const texto = Utilities.base64Encode(bytes);
  const pedacos = [];
  for (let p = 0; p < texto.length; p += 8000) pedacos.push(texto.slice(p, p + 8000));
  return pedacos.length ? pedacos : [''];
}
