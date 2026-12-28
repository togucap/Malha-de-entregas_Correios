/**
 * Cruzamento manual do "Pedido" das abas de retorno das extensões com o relatório Consolidado_Anymarket_OUT do Drive
 * (o nome do arquivo ficou "CruzamentoShopee" porque começou só com a Shopee; dez/2026: também a Amazon e a Meli):
 *   - Shopee: aba Retorno_Extensão_Shopee, Pedido_Shopee × parceiro_pedido -> pedido_codigo na coluna "Pedido";
 *   - Amazon: aba Retorno_Extensão_Amazon, Pedido_Amazon × parceiro_pedido -> pedido_codigo na coluna "Pedido";
 *   - Mercado Livre: aba Retorno_Extensão_Meli, Pedido_Meli × parceiro_pedido -> pedido_codigo na coluna "Pedido".
 * A coluna "Pedido" é criada se não existir, como texto. Pelo menu Correios › "Cruzar Retorno_Extensão_<marketplace>
 * com Anymarket (Pedido)" e, desde a fase 4 dos satélites (dez/2026), na cadeia (etapa "pedidos", etapaPedidosCadeia_),
 * só quando o pacote do Satélite Anymarket está em dia (sem ele, o CSV inteiro seria lido três vezes).
 *
 * Usa o mesmo motor dos cruzamentos da base (executarEtapaCruzamento_): primeiro valor preenchido do
 * relatório para cada pedido; sem correspondência, a célula fica como estava. O CSV é lido em partes; se o
 * tempo acabar, a posição fica em CRUZ_SHOPEE_ESTADO / CRUZ_AMAZON_ESTADO / CRUZ_MELI_ESTADO e o gatilho de uso único
 * continuarCruzamentoShopee / continuarCruzamentoAmazon / continuarCruzamentoMeli segue em ~1 min (com gatilho de segurança, como nos demais).
 * A importação da aba de retorno e "Cancelar continuação automática" cancelam uma rodada em andamento.
 */

const CRUZAMENTO_SHOPEE = {
  id: 'pedidoShopee', // mapas de bits em CRUZ_BITS_pedidoShopee_* (não colide com os de CRUZAMENTOS)
  rotulo: 'Pedido Shopee',
  pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe',
  arquivo: 'Consolidado_Anymarket_OUT',
  aba: '',
  chaveBase: 'Pedido_Shopee',
  chaveRelatorio: 'parceiro_pedido',
  satelite: 'anymarket', // pacote do satélite no lugar do CSV quando estiver em dia (gs/Satelites)
  colunas: [{ relatorio: 'pedido_codigo', base: 'Pedido', texto: true }]
};

const CRUZAMENTO_AMAZON = {
  id: 'pedidoAmazon', // CRUZ_BITS_pedidoAmazon_*
  rotulo: 'Pedido Amazon',
  pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe',
  arquivo: 'Consolidado_Anymarket_OUT',
  aba: '',
  chaveBase: 'Pedido_Amazon',
  chaveRelatorio: 'parceiro_pedido',
  satelite: 'anymarket', // pacote do satélite no lugar do CSV quando estiver em dia (gs/Satelites)
  colunas: [{ relatorio: 'pedido_codigo', base: 'Pedido', texto: true }]
};

const CRUZAMENTO_MELI = {
  id: 'pedidoMeli', // CRUZ_BITS_pedidoMeli_*
  rotulo: 'Pedido Mercado Livre',
  pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe',
  arquivo: 'Consolidado_Anymarket_OUT',
  aba: '',
  chaveBase: 'Pedido_Meli',
  chaveRelatorio: 'parceiro_pedido',
  satelite: 'anymarket', // pacote do satélite no lugar do CSV quando estiver em dia (gs/Satelites)
  colunas: [{ relatorio: 'pedido_codigo', base: 'Pedido', texto: true }]
};

// marketplace -> cruzamento, estado e gatilho de continuação (a config da aba é escolhida em retornoDoCruzamento_)
const CRUZ_PEDIDO = {
  shopee: { nome: 'Shopee', cruzamento: CRUZAMENTO_SHOPEE, estadoProp: 'CRUZ_SHOPEE_ESTADO', funcao: 'continuarCruzamentoShopee' },
  amazon: { nome: 'Amazon', cruzamento: CRUZAMENTO_AMAZON, estadoProp: 'CRUZ_AMAZON_ESTADO', funcao: 'continuarCruzamentoAmazon' },
  meli: { nome: 'Mercado Livre', cruzamento: CRUZAMENTO_MELI, estadoProp: 'CRUZ_MELI_ESTADO', funcao: 'continuarCruzamentoMeli' }
};

function menuCruzarPedidoShopee() { menuCruzarPedido_('shopee'); }
function menuCruzarPedidoAmazon() { menuCruzarPedido_('amazon'); }
function menuCruzarPedidoMeli() { menuCruzarPedido_('meli'); }

// Para o editor
function cruzarPedidoShopee() { return iniciarCruzamentoPedido_('shopee'); }
function cruzarPedidoAmazon() { return iniciarCruzamentoPedido_('amazon'); }
function cruzarPedidoMeli() { return iniciarCruzamentoPedido_('meli'); }

// Gatilhos de uso único (continuação ou segurança)
function continuarCruzamentoShopee(e) { continuarCruzamentoPedido_('shopee', e); }
function continuarCruzamentoAmazon(e) { continuarCruzamentoPedido_('amazon', e); }
function continuarCruzamentoMeli(e) { continuarCruzamentoPedido_('meli', e); }

// Aba de retorno do marketplace (config de RetornoExtensao.gs; lida aqui dentro, nunca no nível superior)
function retornoDoCruzamento_(mk) {
  if (mk === 'meli') return RETORNO_EXTENSAO_MELI;
  return mk === 'amazon' ? RETORNO_EXTENSAO_AMAZON : RETORNO_EXTENSAO;
}

function menuCruzarPedido_(mk) {
  const ss = SpreadsheetApp.getActive();
  ss.toast('Cruzando a aba ' + retornoDoCruzamento_(mk).nome + ' com o Consolidado_Anymarket_OUT...', 'Correios', 10);
  try {
    ss.toast(iniciarCruzamentoPedido_(mk), 'Correios', 60);
  } catch (e) {
    ss.toast(mensagemErro_(e), 'Correios – erro', 60);
  }
}

function iniciarCruzamentoPedido_(mk) {
  const inicio = Date.now();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return MSG_OCUPADO;
  zerarGravou_();
  try {
    limparCruzamentoPedido_(mk);
    return executarCruzamentoPedido_(mk, { csv: null, semAvanco: 0 });
  } finally {
    regerarPainelNoCruzamentoPedido_(mk, inicio); // coluna Pedido da aba de retorno
    lock.releaseLock();
  }
}

/**
 * Painel_JSON depois do cruzamento do Pedido (dez/2026; antes regerava em toda execução, também nas partes do CSV, e
 * podia passar do limite de 6 min do Apps Script): só no fim da rodada e se couber no tempo; senão, numa execução
 * própria (regerarPainelAgendado). Como regerarPainelNosCruzamentos_ (gs/Cruzamentos).
 */
function regerarPainelNoCruzamentoPedido_(mk, inicio) {
  const props = PropertiesService.getScriptProperties();
  if (gravouNaExecucao_()) marcarPainelPendente_(); // nada gravado (fase 4): não marca
  if (props.getProperty(CRUZ_PEDIDO[mk].estadoProp)) return; // continua na próxima execução
  regerarPainelSeCouber_(inicio, 'cruzamento do Pedido (' + CRUZ_PEDIDO[mk].nome + ')');
}

// Algum cruzamento gravou nesta execução? (flag de gs/Cruzamentos; script antigo sem ela = sempre gravava)
function gravouNaExecucao_() {
  return typeof cruzamentoGravou_ === 'undefined' ? true : cruzamentoGravou_;
}

// Começo de cada execução com a trava (a flag é da execução; num mesmo processo, várias entradas podem rodar)
function zerarGravou_() {
  if (typeof cruzamentoGravou_ !== 'undefined') cruzamentoGravou_ = false;
}

// Fim da rodada: regera se a aba mudou (pendente) e couber no tempo; senão numa execução própria
function regerarPainelSeCouber_(inicio, motivo) {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty(PAINEL_DADOS.PENDENTE_PROP)) {
    console.log(PAINEL_DADOS.ABA_JSON + ': ' + motivo + ' não mudou nada; não regerado.');
    return;
  }
  const duracao = Number(props.getProperty(PAINEL_DADOS.DURACAO_PROP) || 60000);
  if (Date.now() - inicio + duracao * 1.5 + 10000 > CONFIG.PLANILHA.LIMITE_EXECUCAO_MS) {
    marcarPainelPendente_();
    agendarRegeneracaoPainel_();
    return;
  }
  regerarPainelDadosSeguro_(motivo);
}

function continuarCruzamentoPedido_(mk, e) {
  const m = CRUZ_PEDIDO[mk];
  removerGatilhos_(m.funcao, e && e.triggerUid);
  const inicio = Date.now();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) { // outra execução em andamento: tenta de novo depois
    agendarGatilho_(m.funcao, CONFIG.PLANILHA.ESPERA_CONTINUACAO_MS);
    return;
  }
  zerarGravou_();
  try {
    const texto = PropertiesService.getScriptProperties().getProperty(m.estadoProp);
    if (!texto) return;
    console.log(executarCruzamentoPedido_(mk, JSON.parse(texto)));
    regerarPainelNoCruzamentoPedido_(mk, inicio);
  } finally {
    lock.releaseLock();
  }
}

/**
 * estado = { csv: retomada do CSV ou null, semAvanco, linhas: última linha da aba no início, alteradas }.
 * info (opcional, etapa da cadeia) recebe { concluida, erro }.
 */
function executarCruzamentoPedido_(mk, estado, info) {
  info = info || {};
  const cfg = CONFIG.PLANILHA;
  const m = CRUZ_PEDIDO[mk];
  const c = m.cruzamento;
  const ret = retornoDoCruzamento_(mk);
  const rotulo = 'Pedido (' + m.nome + ')';
  const aba = obterAbaRetornoExtensao_(true, ret);
  const fim = function (msg, erro) {
    info.concluida = true;
    info.erro = !!erro;
    limparCruzamentoPedido_(mk);
    if (aba) registrarCruzamentoPedido_(aba, c, msg);
    (erro ? console.warn : console.log)(msg);
    return msg;
  };
  if (!aba) return fim(rotulo + ': aba "' + ret.aba + '" não encontrada; importe a ' + ret.nome + ' primeiro.', true);

  estado.semAvanco = (estado.semAvanco || 0) + 1;
  if (estado.semAvanco > cfg.MAX_FALHAS) {
    return fim(rotulo + ': interrompido após ' + cfg.MAX_FALHAS + ' execuções seguidas sem avanço. Rode de novo pelo menu.', true);
  }
  // as posições das linhas são guardadas entre as partes: se a aba mudou, a rodada não vale mais
  if (estado.csv && estado.linhas !== aba.getLastRow()) {
    return fim(rotulo + ': a aba ' + aba.getName() + ' mudou durante o cruzamento; rode de novo pelo menu.', true);
  }
  estado.linhas = aba.getLastRow();
  // rede de segurança: se o Apps Script encerrar esta execução à força, retoma do último ponto salvo
  salvarEstadoCruzamentoPedido_(mk, estado);
  agendarGatilho_(m.funcao, cfg.ESPERA_SEGURANCA_MS);

  let r;
  try {
    r = executarEtapaCruzamento_(aba, c, Date.now() + cfg.TEMPO_MAXIMO_MS, estado.csv, estado.csv ? estado.alteradas : 0);
  } catch (e) {
    return fim(rotulo + ': ERRO – ' + mensagemErro_(e), true);
  }
  if (!r.concluida) {
    estado.alteradas = (estado.csv ? estado.alteradas || 0 : 0) + (r.alteradas || 0);
    estado.csv = r.retomada;
    estado.semAvanco = 0;
    info.concluida = false;
    salvarEstadoCruzamentoPedido_(mk, estado);
    agendarGatilho_(m.funcao, cfg.ESPERA_CONTINUACAO_MS);
    return rotulo + ': ' + r.progresso + '% do ' + c.arquivo + ' lido. Continua sozinho em ~1 min; o resultado fica na nota do cabeçalho "' + c.colunas[0].base + '".';
  }
  return fim(rotulo + ': ' + r.msg);
}

function salvarEstadoCruzamentoPedido_(mk, estado) {
  PropertiesService.getScriptProperties().setProperty(CRUZ_PEDIDO[mk].estadoProp, JSON.stringify(estado));
}

// Fim, erro ou cancelamento: apaga estado, mapas de bits e gatilho pendente
function limparCruzamentoPedido_(mk) {
  const m = CRUZ_PEDIDO[mk];
  PropertiesService.getScriptProperties().deleteProperty(m.estadoProp);
  apagarBits_(m.cruzamento.id);
  removerGatilhos_(m.funcao);
}

// "Cancelar continuação automática": todos os marketplaces
function limparCruzamentoShopee_() {
  Object.keys(CRUZ_PEDIDO).forEach(limparCruzamentoPedido_);
}

// Cancela uma rodada em andamento; devolve true se havia uma
function cancelarCruzamentoPedido_(mk) {
  const havia = !!PropertiesService.getScriptProperties().getProperty(CRUZ_PEDIDO[mk].estadoProp);
  if (havia) limparCruzamentoPedido_(mk);
  return havia;
}

function cancelarCruzamentoShopee_() { return cancelarCruzamentoPedido_('shopee'); }

// Resultado como nota no cabeçalho da coluna "Pedido" (a nota da chave é da importação)
function registrarCruzamentoPedido_(aba, c, msg) {
  const col = indiceColuna_(aba, c.colunas[0].base);
  if (!col) return;
  const quando = Utilities.formatDate(new Date(), aba.getParent().getSpreadsheetTimeZone(), 'dd/MM/yyyy HH:mm');
  aba.getRange(CONFIG.PLANILHA.LINHA_CABECALHO, col)
    .setNote('Último cruzamento com o ' + c.arquivo + ' (' + quando + '):\n' + msg);
}

/**
 * Etapa "pedidos" da cadeia (fase 4 dos satélites, dez/2026): o Pedido das abas Retorno_Extensão_Shopee, _Amazon e _Meli,
 * depois da Ordem de serviço e da Lista MSPC e antes do Payload_Tracking (que usa a coluna Pedido das abas de retorno nas
 * coletas). Só com o pacote do Satélite Anymarket em dia: os três numa execução, uma regeneração do painel no fim.
 * Satélite atrasado ou sem pacote: a etapa é pulada com alerta (a cadeia segue; rodar pelo menu se precisar já).
 * Rodada do menu em andamento num marketplace: esse fica de fora. Devolve o texto (MSG_OCUPADO com a trava ocupada).
 */
function etapaPedidosCadeia_() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return MSG_OCUPADO;
  zerarGravou_();
  const inicio = Date.now();
  const props = PropertiesService.getScriptProperties();
  const resultados = [], alertas = [];
  let pulada = null;
  try {
    let d;
    try {
      d = descricaoPacoteSatelite_(CRUZAMENTO_SHOPEE.satelite, CRUZAMENTO_SHOPEE);
    } catch (e) {
      d = { ok: false, motivo: mensagemErro_(e) };
    }
    if (!d.ok) {
      pulada = 'Pedido das abas de retorno não cruzado na cadeia: ' + d.motivo +
        '. Sem o Satélite Anymarket em dia, só pelo menu Correios › "Cruzar Retorno_Extensão_… com Anymarket (Pedido)".';
    } else {
      Object.keys(CRUZ_PEDIDO).forEach(function (mk) {
        const m = CRUZ_PEDIDO[mk];
        if (props.getProperty(m.estadoProp)) { alertas.push('Pedido (' + m.nome + '): rodada pelo menu em andamento, não refeito na cadeia'); return; }
        if (Date.now() - inicio > CONFIG.PLANILHA.TEMPO_MAXIMO_MS) { alertas.push('Pedido (' + m.nome + '): sem tempo nesta execução da cadeia'); return; }
        const info = {};
        let msg;
        try {
          msg = executarCruzamentoPedido_(mk, { csv: null, semAvanco: 0 }, info);
        } catch (e) {
          msg = 'Pedido (' + m.nome + '): ERRO – ' + mensagemErro_(e);
          info.erro = true;
          limparCruzamentoPedido_(mk);
        }
        resultados.push(msg);
        if (info.erro) alertas.push(msg);
        else if (!info.concluida) alertas.push('Pedido (' + m.nome + '): pacote não usado; continua pelo relatório fora da cadeia');
      });
    }
    if (gravouNaExecucao_()) marcarPainelPendente_();
    if (!pulada) regerarPainelSeCouber_(inicio, 'cruzamento do Pedido (cadeia)');
  } finally {
    lock.releaseLock();
  }
  if (pulada) {
    avancarCadeia_('pedidos', pulada);
    return pulada;
  }
  avancarCadeia_('pedidos', alertas.length ? alertas.join(' | ') : null);
  return resultados.join(' | ');
}
