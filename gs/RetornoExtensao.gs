/**
 * Aba "Retorno_Extensão_Shopee" (até dez/2026 "Retorno_Extensão"; o nome antigo ainda é aceito enquanto a aba
 * não for renomeada): abastecida com o arquivo JSON "Retorno_Extensao_Shopee" do Drive
 * (gerado pela extensão de retornos da Shopee). Para cada pedido grava Pedido_Shopee, situacao, prazo, origem,
 * statusSolicitacao, contestacao, link, DataProtocoloAbertura e statusTracking.
 *
 * Formato do arquivo (confirmado, versao 1):
 *   { versao, atualizadoEm, totalPedidos, pedidos: { "<pedido>": { pedido, primeiroEnvio, situacao,
 *     statusSolicitacao, prazo, venceAprox, origem, ultimoEnvio, enviadoPor, contestacao, link,
 *     DataProtocoloAbertura, statusTracking } } }
 * Só os campos de RETORNO_EXTENSAO.colunas são lidos; os demais (inclusive quem enviou) não são gravados.
 *
 * As linhas são regravadas a cada importação (o arquivo é a fonte; pedido que sai do arquivo sai da aba).
 * Colunas que não vêm do arquivo (ex.: "Pedido", preenchida pelo cruzamento de CruzamentoShopee.gs) são
 * mantidas: o valor acompanha o Pedido_Shopee (ou Pedido_Amazon) da linha. A ordem das colunas na aba é preservada.
 * Entradas: menu Correios › "Importar Retorno_Extensão (Shopee)", dentro da cadeia (logo após a
 * importação dos protocolos) e importarRetornoExtensao() para acionador/editor.
 *
 * Amazon (dez/2026): o mesmo motor (importarRetornoExtensao_(cfg)) com RETORNO_EXTENSAO_AMAZON — arquivo
 * "Retorno_Extensão_Amazon" (com ou sem acento/".json") → aba "Retorno_Extensão_Amazon" com Pedido_Amazon,
 * noPayloadTracking, linkAmazon, statusDevolucao e observacaoStatus (+ "Pedido", do cruzamento manual com o Anymarket).
 * Menu "Importar Retorno_Extensão (Amazon)" e cadeia.
 *
 * Mercado Livre (dez/2026, vista MELI): RETORNO_EXTENSAO_MELI — arquivo "Retorno_Extensão_Meli" → aba
 * "Retorno_Extensão_Meli" (Pedido_Meli, Pedido = pedidoKabum do arquivo, noPayloadTracking, linkMeli, statusDevolucao,
 * andamento, lista, prazo/vencimento, alerta, motivo, produto…). Menu "Importar Retorno_Extensão (Meli)" e cadeia.
 */

const RETORNO_EXTENSAO = {
  nome: 'Retorno_Extensão_Shopee',            // nas mensagens
  pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe', // drive compartilhado (a mesma do Consolidado_Anymarket_OUT)
  arquivo: 'Retorno_Extensao_Shopee',         // achado com ou sem ".json"
  aba: 'Retorno_Extensão_Shopee',             // localizada sem diferenciar acento/maiúsculas; criada se não existir
  abaAntiga: 'Retorno_Extensão',              // nome até dez/2026: usado enquanto a aba não for renomeada
  cruzamentoPedido: 'shopee',                 // as linhas mudam de posição: o cruzamento do "Pedido" pela metade não vale mais
  // campo do JSON -> título da coluna na aba (a primeira é a chave da linha)
  colunas: [
    { campo: 'pedido', titulo: 'Pedido_Shopee', tituloAntigo: 'pedido' }, // "pedido" = título até nov/2026
    { campo: 'situacao', titulo: 'situacao' },
    { campo: 'prazo', titulo: 'prazo' },
    { campo: 'origem', titulo: 'origem' },
    { campo: 'statusSolicitacao', titulo: 'statusSolicitacao' }, // nov/2026: entra no fim das abas que já existiam
    { campo: 'contestacao', titulo: 'contestacao' },             // nov/2026: "Prazo inicial" / "Prazo final" ou vazio
    { campo: 'link', titulo: 'link' },                           // nov/2026: página da devolução no portal do vendedor
    // dez/2026: gravada como texto, como veio no arquivo ("01/12/2026"), para o Sheets não trocar dia e mês
    { campo: 'DataProtocoloAbertura', titulo: 'DataProtocoloAbertura', texto: true, contarVazios: true },
    { campo: 'statusTracking', titulo: 'statusTracking' }               // dez/2026: gravado como veio no arquivo
  ]
};

// Amazon (dez/2026): mesma importação, outro arquivo e outra aba; campos pedidos pelo operacional
const RETORNO_EXTENSAO_AMAZON = {
  nome: 'Retorno_Extensão_Amazon',
  pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe',
  arquivo: ['Retorno_Extensão_Amazon', 'Retorno_Extensao_Amazon'], // o primeiro que existir (com ou sem ".json")
  aba: 'Retorno_Extensão_Amazon',
  cruzamentoPedido: 'amazon', // cruzamento do "Pedido" com o Anymarket (CruzamentoShopee.gs)
  colunas: [
    { campo: 'Pedido_Amazon', titulo: 'Pedido_Amazon' }, // sem o campo no registro, usa a chave do objeto "pedidos"
    { campo: 'noPayloadTracking', titulo: 'noPayloadTracking' }, // "Encontrado" / "Não encontrado" no Payload_Tracking
    { campo: 'linkAmazon', titulo: 'linkAmazon' },               // pedido no Seller Central
    { campo: 'statusDevolucao', titulo: 'statusDevolucao' },
    { campo: 'observacaoStatus', titulo: 'observacaoStatus' }     // dez/2026: entra no fim da aba que já existia
  ]
};

// Mercado Livre (dez/2026, vista MELI): JSON da extensão de devoluções do Mercado Livre (origem "meli-devolucoes").
// O "Pedido" (KaBuM!) vem no próprio arquivo (pedidoKabum): sem cruzamento com o Anymarket. Não são gravados
// primeiroEnvio, ultimoEnvio, enviadoPor (e-mail de quem enviou), origem nem o campo "pedido" (= Pedido_Meli).
// Datas como texto ("23/12/2026"), para o Sheets não trocar dia e mês.
const RETORNO_EXTENSAO_MELI = {
  nome: 'Retorno_Extensão_Meli',
  pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe', // suposta igual à da Shopee/Amazon: trocar se o arquivo estiver em outra
  arquivo: ['Retorno_Extensão_Meli', 'Retorno_Extensao_Meli'],
  aba: 'Retorno_Extensão_Meli',
  colunas: [
    { campo: 'Pedido_Meli', titulo: 'Pedido_Meli' },             // sem o campo no registro, usa a chave do objeto "pedidos"
    { campo: 'pedidoKabum', titulo: 'Pedido', texto: true },     // pedido KaBuM! (como a coluna Pedido das outras abas)
    { campo: 'noPayloadTracking', titulo: 'noPayloadTracking' }, // "Encontrado" / "Não encontrado" no Payload_Tracking
    { campo: 'linkMeli', titulo: 'linkMeli' },                   // mediação/reclamação no Mercado Livre
    { campo: 'statusDevolucao', titulo: 'statusDevolucao' },
    { campo: 'andamento', titulo: 'andamento' },
    { campo: 'lista', titulo: 'lista' },
    { campo: 'quemResponde', titulo: 'quemResponde' },
    { campo: 'prazo', titulo: 'prazo', texto: true },
    { campo: 'diasParaVencer', titulo: 'diasParaVencer', texto: true },
    { campo: 'vencimento', titulo: 'vencimento' },
    { campo: 'alerta', titulo: 'alerta' },
    { campo: 'motivo', titulo: 'motivo' },
    { campo: 'produto', titulo: 'produto' },
    { campo: 'idReclamacao', titulo: 'idReclamacao' },
    { campo: 'chegouNoCD', titulo: 'chegouNoCD' },
    { campo: 'codigoPostagem', titulo: 'codigoPostagem', texto: true },
    { campo: 'statusRastreio', titulo: 'statusRastreio' },
    { campo: 'dataRastreio', titulo: 'dataRastreio', texto: true },
    { campo: 'previsaoEntrega', titulo: 'previsaoEntrega', texto: true },
    { campo: 'time', titulo: 'time' },
    { campo: 'resultado', titulo: 'resultado' },
    { campo: 'resultadoRobo', titulo: 'resultadoRobo' },
    { campo: 'porque', titulo: 'porque' }
  ]
};

function menuImportarRetornoExtensaoMeli() {
  const ss = SpreadsheetApp.getActive();
  const r = importarRetornoExtensao_(RETORNO_EXTENSAO_MELI);
  ss.toast(r.msg, r.ok ? 'Correios' : 'Correios – erro', 30);
}

// Para acionador ou editor
function importarRetornoExtensaoMeli() {
  return importarRetornoExtensao_(RETORNO_EXTENSAO_MELI).msg;
}

function menuImportarRetornoExtensaoAmazon() {
  const ss = SpreadsheetApp.getActive();
  const r = importarRetornoExtensao_(RETORNO_EXTENSAO_AMAZON);
  ss.toast(r.msg, r.ok ? 'Correios' : 'Correios – erro', 30);
}

// Para acionador ou editor
function importarRetornoExtensaoAmazon() {
  return importarRetornoExtensao_(RETORNO_EXTENSAO_AMAZON).msg;
}

function menuImportarRetornoExtensao() {
  const ss = SpreadsheetApp.getActive();
  const r = importarRetornoExtensao_();
  ss.toast(r.msg, r.ok ? 'Correios' : 'Correios – erro', 30);
}

// Para acionador ou editor
function importarRetornoExtensao() {
  return importarRetornoExtensao_().msg;
}

/** Lê o JSON e regrava as linhas da aba. Devolve { ok, msg, linhas }; erro não lança (a aba fica como estava). */
function importarRetornoExtensao_(configuracao) {
  const cfg = configuracao || RETORNO_EXTENSAO;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, msg: cfg.nome + ' não atualizada: ' + MSG_OCUPADO, linhas: 0 };
  try {
    const arquivo = acharArquivoRetorno_(cfg);
    let dados;
    try {
      dados = JSON.parse(arquivo.getBlob().getDataAsString('UTF-8').replace(/^﻿/, ''));
    } catch (e) {
      throw new Error('"' + arquivo.getName() + '" não é um JSON válido (' + mensagemErro_(e) + ')');
    }

    // "pedidos" como objeto { pedido: {...} } (formato atual) ou lista [{...}]
    const pedidos = dados && dados.pedidos;
    if (!pedidos || typeof pedidos !== 'object') throw new Error('"' + arquivo.getName() + '" não tem a lista "pedidos"');
    const chave = cfg.colunas[0].campo;
    const registros = Array.isArray(pedidos) ? pedidos : Object.keys(pedidos).map(function (k) {
      const r = pedidos[k] || {};
      if (r[chave]) return r;
      const comChave = Object.assign({}, r);
      comChave[chave] = k;
      return comChave;
    });
    const texto = function (v) { return v == null ? '' : String(v).trim(); };
    const novos = registros.filter(function (r) { return texto(r[chave]) !== ''; });

    const aba = obterAbaRetornoExtensao_(false, cfg);
    const anterior = lerRetornoExtensao_(aba, cfg);
    const cabecalho = anterior.cabecalho;
    const posCampo = cfg.colunas.map(function (c) { return cabecalho.map(normalizarTexto_).indexOf(normalizarTexto_(c.titulo)); });
    const iChave = posCampo[0];
    const extras = [];
    cabecalho.forEach(function (_, i) { if (posCampo.indexOf(i) < 0) extras.push(i); });

    // colunas extras: valor da importação anterior, pelo Pedido_Shopee (antes de limpar a aba)
    const extrasPorChave = Object.create(null);
    anterior.linhas.forEach(function (l) {
      const k = chaveCruzamento_(l[iChave]);
      if (k && !extrasPorChave[k]) extrasPorChave[k] = l;
    });
    const extrasTexto = extras.filter(function (i) {
      return anterior.linhas.length && aba.getRange(2, i + 1).getNumberFormat() === '@';
    });

    const linhas = novos.map(function (r) {
      const antiga = extrasPorChave[chaveCruzamento_(texto(r[chave]))];
      return cabecalho.map(function (_, i) {
        const k = posCampo.indexOf(i);
        if (k >= 0) return texto(valorCampoRetorno_(r, cfg.colunas[k].campo));
        return antiga ? antiga[i] : '';
      });
    });

    if (aba.getLastRow() > 1) aba.getRange(2, 1, aba.getLastRow() - 1, Math.max(aba.getLastColumn(), cabecalho.length)).clearContent();
    aba.getRange(1, 1, 1, cabecalho.length).setValues([cabecalho]);
    posCampo.forEach(function (i) { aba.getRange(1, i + 1).setFontWeight('bold'); });
    if (linhas.length) {
      // Pedido_Shopee (e extras que já eram texto, como "Pedido") como texto: códigos só com dígitos não viram número
      const doArquivoTexto = posCampo.filter(function (i, k) { return i >= 0 && cfg.colunas[k].texto; });
      [iChave].concat(extrasTexto, doArquivoTexto).forEach(function (i) { aba.getRange(2, i + 1, linhas.length, 1).setNumberFormat('@'); });
      aba.getRange(2, 1, linhas.length, cabecalho.length).setValues(linhas);
    }
    aba.setFrozenRows(1);
    regerarPainelDadosSeguro_(cfg.nome);

    const fuso = aba.getParent().getSpreadsheetTimeZone();
    const agora = Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm');
    aba.getRange(1, iChave + 1).setNote('Importado de "' + arquivo.getName() + '" em ' + agora +
      (dados.atualizadoEm ? ' (arquivo atualizado em ' + dados.atualizadoEm + ')' : '') +
      '. As linhas são regravadas a cada importação; colunas que não vêm do arquivo acompanham o ' + cfg.colunas[0].titulo + '.');

    // as linhas mudaram de posição: um cruzamento do "Pedido" pela metade não vale mais
    const cancelado = cfg.cruzamentoPedido ? cancelarCruzamentoPedido_(cfg.cruzamentoPedido) : false;
    const nomesExtras = extras.map(function (i) { return cabecalho[i]; }).filter(String);
    // diagnóstico: campos que vieram vazios no próprio arquivo (ex.: pedido que a extensão ainda não completou)
    const vazios = cfg.colunas.filter(function (c) { return c.contarVazios; }).map(function (c) {
      const n = novos.filter(function (r) { return !texto(valorCampoRetorno_(r, c.campo)); }).length;
      return n ? c.titulo + ' vazia no arquivo em ' + n + ' de ' + novos.length + ' pedido(s)' : '';
    }).filter(String);
    const msg = cfg.nome + ': ' + linhas.length + ' pedido(s) gravado(s) de "' + arquivo.getName() + '"' +
      (dados.totalPedidos != null && Number(dados.totalPedidos) !== linhas.length ? ' (o arquivo informa ' + dados.totalPedidos + ')' : '') +
      (nomesExtras.length ? '; coluna(s) mantida(s) pelo ' + cfg.colunas[0].titulo + ': ' + nomesExtras.join(', ') : '') + '.' +
      (vazios.length ? ' ' + vazios.join('; ') + '.' : '') +
      (cancelado ? ' O cruzamento do "Pedido" em andamento foi cancelado (as linhas mudaram); rode de novo pelo menu.' : '');
    console.log(msg);
    return { ok: true, msg: msg, linhas: linhas.length };
  } catch (e) {
    const msg = cfg.nome + ' não atualizada: ' + mensagemErro_(e) + '.';
    console.warn(msg);
    return { ok: false, msg: msg, linhas: 0 };
  } finally {
    lock.releaseLock();
  }
}

// Campo do registro pelo nome exato ou, se faltar, sem diferenciar maiúsculas/acentos
function valorCampoRetorno_(r, campo) {
  if (r[campo] != null) return r[campo];
  const alvo = normalizarTexto_(campo);
  const k = Object.keys(r).filter(function (x) { return normalizarTexto_(x) === alvo; })[0];
  return k ? r[k] : '';
}

/**
 * Cabeçalho e linhas atuais da aba. O cabeçalho mantém a ordem e os títulos existentes; as colunas do
 * arquivo que faltam entram no fim. "pedido" (título antigo da chave) vira "Pedido_Shopee".
 */
function lerRetornoExtensao_(aba, configuracao) {
  const cfg = configuracao || RETORNO_EXTENSAO;
  const largura = aba.getLastColumn();
  const altura = aba.getLastRow();
  let cabecalho = largura ? aba.getRange(1, 1, 1, largura).getValues()[0].map(function (v) { return String(v == null ? '' : v).trim(); }) : [];
  while (cabecalho.length && cabecalho[cabecalho.length - 1] === '') cabecalho.pop();
  const linhas = altura > 1 && cabecalho.length ? aba.getRange(2, 1, altura - 1, cabecalho.length).getValues() : [];

  const norm = cabecalho.map(normalizarTexto_);
  const chave = cfg.colunas[0];
  if (chave.tituloAntigo && norm.indexOf(normalizarTexto_(chave.titulo)) < 0) {
    const antigo = norm.indexOf(normalizarTexto_(chave.tituloAntigo));
    if (antigo >= 0) cabecalho[antigo] = chave.titulo;
  }
  cfg.colunas.forEach(function (c) {
    if (cabecalho.map(normalizarTexto_).indexOf(normalizarTexto_(c.titulo)) < 0) cabecalho.push(c.titulo);
  });
  return { cabecalho: cabecalho, linhas: linhas };
}

// Aba pelo nome sem diferenciar acentos/maiúsculas ("Retorno_Extensão_Shopee" = "retorno_extensao_shopee");
// sem ela, a de nome antigo (cfg.abaAntiga, ainda não renomeada); cria com o nome novo se faltar
// cfg: RETORNO_EXTENSAO (padrão) ou RETORNO_EXTENSAO_AMAZON
function obterAbaRetornoExtensao_(naoCriar, configuracao) {
  const cfg = configuracao || RETORNO_EXTENSAO;
  const ss = CONFIG.PLANILHA.ID ? SpreadsheetApp.openById(CONFIG.PLANILHA.ID) : SpreadsheetApp.getActiveSpreadsheet();
  const abas = ss.getSheets();
  const achar = function (nome) {
    const alvo = normalizarTexto_(nome);
    return abas.filter(function (a) { return normalizarTexto_(a.getName()) === alvo; })[0] || null;
  };
  const existente = achar(cfg.aba) || (cfg.abaAntiga ? achar(cfg.abaAntiga) : null);
  if (existente || naoCriar) return existente;
  return ss.insertSheet(cfg.aba);
}

// A aba editada (nome normalizado) é a aba de retorno de cfg? (nome novo ou, enquanto não renomeada, o antigo)
function ehAbaRetorno_(cfg, nomeNormalizado) {
  if (nomeNormalizado !== normalizarTexto_(cfg.aba) && !(cfg.abaAntiga && nomeNormalizado === normalizarTexto_(cfg.abaAntiga))) return false;
  const aba = obterAbaRetornoExtensao_(true, cfg);
  return !!aba && normalizarTexto_(aba.getName()) === nomeNormalizado;
}

// Arquivo do JSON: cfg.arquivo pode ser um nome ou uma lista de nomes (vale o primeiro que existir)
function acharArquivoRetorno_(cfg) {
  const nomes = [].concat(cfg.arquivo);
  let ultimoErro = null;
  for (let i = 0; i < nomes.length; i++) {
    try { return acharArquivoRelatorio_(cfg.pasta, nomes[i]); } catch (e) { ultimoErro = e; }
  }
  throw ultimoErro;
}
