/**
 * Coletas das transportadoras (dez/2026, pedido do usuário): produtos que estão voltando por transportadora e não
 * aparecem nos relatórios que extraímos. A base é mantida por um script em OUTRA planilha do Google, que grava na aba
 * "Resumo_Tranportadora" (grafia da origem) um payload JSON:
 *   - A1 = versão: { "versao": 1, "geradoEm": "14/12/2026 16:06:58", "total": 2109 };
 *   - demais células = os registros, por Pedido: { "<Pedido>": { Transportadora, Pedido, "NF Coleta", "Data Solicitada",
 *     "Previsão de coleta", Status, "Data Coleta", Parceiro, parceiro_pedido } }. Aceita um registro por célula, um mapa
 *     por célula ou o JSON dividido em pedaços em várias células (lidos linha a linha, da esquerda para a direita).
 *
 * Conferência da versão: lê só a A1 da origem e compara com a última importada (TRANSPORTADORA.VERSAO_PROP). Igual (e a
 * aba já com dados) = nada a fazer; diferente = lê o payload e regrava a aba "Base_Transportadora" desta planilha
 * (espelho da origem: pedido que sai da origem sai da aba; colunas extras da aba mantidas pelo Pedido). Depois regera os
 * dados do painel (vistas Shopee e Amazon; futuramente Meli): os pedidos ganham cartão em "Em transporte" (ou "Entregue"
 * se o Status for de entrega) — ver js/DadosPainel (coletasDoMarketplace).
 *
 * Entradas: manutenção do painel (manterPainelDados, a cada 1 h desde dez/2026: só confere a versão), cadeia (etapa da importação),
 * menu Correios › "Importar coletas das transportadoras (Resumo_Tranportadora)" e importarTransportadora() no editor
 * (esses dois importam mesmo com a versão igual).
 * A conta que executa o script precisa de acesso de leitura à planilha de origem.
 * parceiro_pedido em notação científica (ex.: "2,00002E+15", número longo convertido pelo Sheets na origem) não tem os
 * dígitos certos: vai vazio e a mensagem avisa (corrigir na origem gravando a coluna como texto).
 */

const TRANSPORTADORA = {
  planilha: '1p3I7sG_8eAo0-fG-V_YnvEHNssaiwm-JwTQ4hXTohG4', // planilha de origem (outro script a abastece)
  abasOrigem: ['Resumo_Tranportadora', 'Resumo_Transportadora'], // achada sem acento/maiúsculas
  aba: 'Base_Transportadora',   // aba desta planilha (criada se faltar)
  nome: 'Base_Transportadora',
  chave: 'Pedido',
  // campo do JSON = título da coluna na aba (campo achado sem acento/maiúsculas)
  colunas: ['Pedido', 'Parceiro', 'parceiro_pedido', 'Transportadora', 'NF Coleta', 'Data Solicitada', 'Previsão de coleta', 'Data Coleta', 'Status'],
  VERSAO_PROP: 'TRANSP_VERSAO',  // A1 da origem na última importação
  GRAVANDO_CACHE: 'TRANSP_GRAVANDO', // importação gravando a aba agora (dez/2026; no lugar da trava do registro)
  ULTIMA_PROP: 'TRANSP_ULTIMA'   // { em, versao, total, msg } da última conferência (diagnóstico)
};

// Menu: importa mesmo com a mesma versão
function menuImportarTransportadora() {
  const ss = SpreadsheetApp.getActive();
  ss.toast('Lendo a aba ' + TRANSPORTADORA.abasOrigem[0] + ' da planilha de origem...', 'Correios', 10);
  const r = importarTransportadora_({ forcar: true, origem: 'menu' });
  ss.toast(r.msg, r.ok ? 'Correios' : 'Correios – erro', 60);
}

// Para o editor (importa mesmo com a mesma versão)
function importarTransportadora() {
  return importarTransportadora_({ forcar: true, origem: 'editor' }).msg;
}

// Dez/2026 (erro "Outra alteração está sendo salva agora" nas ações do painel): a gravação da aba não usa mais a
// trava do registro (segurava a trava das pessoas por segundos). Só esta importação escreve na aba; duas ao mesmo tempo
// (manutenção + menu) são evitadas por uma marca no CacheService (5 min): a segunda desiste e a versão não é anotada,
// então a próxima conferência importa de novo.
function comMarcaTransportadora_(fn) {
  const cache = CacheService.getScriptCache();
  const outra = cache.get(TRANSPORTADORA.GRAVANDO_CACHE);
  if (outra) throw new Error('outra importação das coletas está gravando a aba agora (desde ' + outra + '); tente de novo em instantes');
  cache.put(TRANSPORTADORA.GRAVANDO_CACHE, Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'HH:mm:ss'), 300);
  try {
    return fn();
  } finally {
    cache.remove(TRANSPORTADORA.GRAVANDO_CACHE);
  }
}

// Manutenção (manterPainelDados): só importa se a versão da origem mudou
function manterTransportadora_() {
  const r = importarTransportadora_({ forcar: false, origem: 'manutenção' });
  console.log(r.msg);
  return r;
}

/**
 * opc: { forcar, origem, semPainel }. Devolve { ok, msg, importou }; erro não lança (a aba fica como estava).
 * Grava só a aba Base_Transportadora (ninguém mais escreve nela): sem a trava do script (funciona com o tracking
 * rodando) e, desde dez/2026, sem a trava do registro (comMarcaTransportadora_: não prende as ações do painel). O Painel_JSON é regerado se a trava do script vier em até 5 s; senão fica
 * pendente (fim da execução do tracking ou a manutenção regeram).
 */
function importarTransportadora_(opc) {
  const o = opc || {};
  const props = PropertiesService.getScriptProperties();
  const nome = TRANSPORTADORA.nome;
  let r;
  try {
    const origem = abrirOrigemTransportadora_();
    const versao = String(origem.aba.getRange(1, 1).getValue() == null ? '' : origem.aba.getRange(1, 1).getValue()).trim();
    const meta = metaTransportadora_(versao);
    const local = SpreadsheetApp.getActive().getSheetByName(TRANSPORTADORA.aba);
    if (!o.forcar && versao && versao === props.getProperty(TRANSPORTADORA.VERSAO_PROP) && local && local.getLastRow() > 1) {
      r = { ok: true, importou: false, msg: nome + ': sem mudança na origem (versão ' + textoMetaTransportadora_(meta) + ').' };
    } else {
      const lidos = lerPayloadTransportadora_(origem.aba);
      const gravado = comMarcaTransportadora_(function () { return gravarAbaTransportadora_(lidos.registros, meta); });
      props.setProperty(TRANSPORTADORA.VERSAO_PROP, versao);
      const avisos = [];
      if (meta && meta.total != null && Number(meta.total) !== lidos.registros.length) {
        avisos.push('a versão diz ' + meta.total + ' pedido(s) e o payload tem ' + lidos.registros.length);
      }
      if (lidos.semPedido) avisos.push(lidos.semPedido + ' registro(s) sem Pedido ignorado(s)');
      if (lidos.repetidos) avisos.push(lidos.repetidos + ' Pedido(s) repetido(s) (fica o primeiro)');
      if (gravado.cientifico) {
        avisos.push(gravado.cientifico + ' parceiro_pedido em notação científica (ex.: 2,00002E+15) gravado(s) vazio(s): na planilha de origem, ' +
          'formate a coluna como texto para manter todos os dígitos');
      }
      const porParceiro = Object.keys(gravado.porParceiro).sort().map(function (p) { return (p || '(sem parceiro)') + ': ' + gravado.porParceiro[p]; });
      r = { ok: true, importou: true,
        msg: nome + ' atualizada: ' + gravado.linhas + ' pedido(s) (versão ' + textoMetaTransportadora_(meta) + '; ' + gravado.entregues + ' entregue(s); ' +
          porParceiro.join(', ') + ').' + (avisos.length ? ' Atenção: ' + avisos.join('; ') + '.' : '') };
      if (!o.semPainel) r.msg += ' ' + regerarPainelPelaTransportadora_();
      // dez/2026: as coletas vão no Payload_Tracking; fora da cadeia (que gera o JSON na última etapa) ele é refeito já
      if (o.origem !== 'cadeia' && typeof gerarPayloadTracking === 'function' && PAYLOAD_TRACKING.COLETAS) {
        try { gerarPayloadTracking('transportadora'); r.msg += ' Payload_Tracking refeito com as coletas.'; }
        catch (e) { r.msg += ' Payload_Tracking não refeito (' + mensagemErro_(e) + '); sai na próxima geração.'; }
      }
    }
  } catch (e) {
    r = { ok: false, importou: false, msg: nome + ' não atualizada: ' + mensagemErro_(e) };
  }
  try {
    props.setProperty(TRANSPORTADORA.ULTIMA_PROP, JSON.stringify({ em: Date.now(), origem: o.origem || '', ok: r.ok, importou: r.importou, msg: r.msg }));
  } catch (e) { /* só diagnóstico */ }
  return r;
}

function abrirOrigemTransportadora_() {
  let ss;
  try {
    ss = SpreadsheetApp.openById(TRANSPORTADORA.planilha);
  } catch (e) {
    throw new Error('sem acesso à planilha de origem (' + mensagemErro_(e) + '). A conta que executa o script precisa poder ler a planilha.');
  }
  const nomes = TRANSPORTADORA.abasOrigem.map(normalizarTexto_);
  const aba = ss.getSheets().filter(function (a) { return nomes.indexOf(normalizarTexto_(a.getName())) >= 0; })[0];
  if (!aba) throw new Error('aba ' + TRANSPORTADORA.abasOrigem[0] + ' não encontrada na planilha de origem.');
  return { ss: ss, aba: aba };
}

function metaTransportadora_(texto) {
  try { const m = JSON.parse(texto); return m && typeof m === 'object' ? m : null; } catch (e) { return null; }
}

function textoMetaTransportadora_(meta) {
  if (!meta) return 'sem informação na A1';
  return [meta.versao != null ? 'v' + meta.versao : '', meta.geradoEm ? 'gerada em ' + meta.geradoEm : '', meta.total != null ? meta.total + ' pedido(s)' : '']
    .filter(Boolean).join(', ');
}

/**
 * Payload da origem (tudo menos a A1). Primeiro tenta cada célula que começa com "{" ou "[" como um JSON inteiro
 * (um registro ou um mapa por célula); se alguma não abrir, junta todas as células preenchidas, na ordem, e abre como
 * um JSON só (dividido em pedaços por causa do limite de 50 mil caracteres por célula).
 * Devolve { registros: [{ campo: texto }], semPedido, repetidos }.
 */
function lerPayloadTransportadora_(aba) {
  const linhas = aba.getLastRow(), colunas = aba.getLastColumn();
  const celulas = [];
  if (linhas && colunas) {
    aba.getRange(1, 1, linhas, colunas).getValues().forEach(function (l, i) {
      l.forEach(function (v, j) {
        if (i === 0 && j === 0) return; // A1 = versão
        const t = v == null ? '' : String(v);
        if (t.trim()) celulas.push(t);
      });
    });
  }
  if (!celulas.length) throw new Error('a aba de origem não tem o payload (só a versão na A1).');

  let objetos = null;
  const jsons = celulas.filter(function (t) { return /^\s*[\[{]/.test(t); });
  if (jsons.length) {
    try { objetos = jsons.map(function (t) { return JSON.parse(t); }); } catch (e) { objetos = null; }
  }
  if (!objetos) {
    try {
      objetos = [JSON.parse(celulas.join(''))];
    } catch (e) {
      throw new Error('o payload da origem não é um JSON válido (' + mensagemErro_(e) + '). Grave um registro por célula ou o JSON ' +
        'em pedaços de até 50 mil caracteres, em sequência.');
    }
  }

  const brutos = [];
  objetos.forEach(function (ob) { juntarRegistrosTransportadora_(ob, brutos); });
  const vistos = Object.create(null);
  const registros = [];
  let semPedido = 0, repetidos = 0;
  brutos.forEach(function (b) {
    const reg = {};
    TRANSPORTADORA.colunas.forEach(function (c) { reg[c] = valorCampoTransportadora_(b.r, c); });
    if (!reg.Pedido && b.k) reg.Pedido = String(b.k).trim();
    if (!reg.Pedido) { semPedido++; return; }
    const k = chaveCruzamento_(reg.Pedido);
    if (vistos[k]) { repetidos++; return; }
    vistos[k] = true;
    registros.push(reg);
  });
  return { registros: registros, semPedido: semPedido, repetidos: repetidos };
}

// registro (tem algum campo conhecido) | lista de registros | { pedidos: ... } | mapa { Pedido: registro }
function juntarRegistrosTransportadora_(ob, saida, chave) {
  if (!ob || typeof ob !== 'object') return;
  if (Array.isArray(ob)) { ob.forEach(function (x) { juntarRegistrosTransportadora_(x, saida); }); return; }
  const campos = TRANSPORTADORA.colunas.map(normalizarTexto_);
  const ehRegistro = Object.keys(ob).some(function (k) { return campos.indexOf(normalizarTexto_(k)) >= 0; });
  if (ehRegistro) { saida.push({ r: ob, k: chave }); return; }
  if (ob.pedidos && typeof ob.pedidos === 'object') { juntarRegistrosTransportadora_(ob.pedidos, saida); return; }
  Object.keys(ob).forEach(function (k) {
    const v = ob[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) juntarRegistrosTransportadora_(v, saida, k);
  });
}

function valorCampoTransportadora_(r, campo) {
  const alvo = normalizarTexto_(campo);
  const k = Object.keys(r).filter(function (x) { return normalizarTexto_(x) === alvo; })[0];
  const v = k == null ? '' : r[k];
  return v == null ? '' : String(v).trim();
}

// "2,00002E+15" / "2.00002e15": número longo que o Sheets da origem converteu (perdeu dígitos)
function notacaoCientifica_(v) {
  return /^\d+([.,]\d+)?E[+-]?\d+$/i.test(String(v == null ? '' : v).trim());
}

function obterAbaTransportadora_() {
  const ss = SpreadsheetApp.getActive();
  let aba = ss.getSheetByName(TRANSPORTADORA.aba);
  if (!aba) {
    const alvo = normalizarTexto_(TRANSPORTADORA.aba);
    aba = ss.getSheets().filter(function (a) { return normalizarTexto_(a.getName()) === alvo; })[0] || null;
  }
  if (!aba) {
    aba = ss.insertSheet(TRANSPORTADORA.aba);
    aba.getRange(1, 1, 1, TRANSPORTADORA.colunas.length).setValues([TRANSPORTADORA.colunas]).setFontWeight('bold');
    aba.setFrozenRows(1);
  }
  return aba;
}

/**
 * Regrava as linhas da aba com os registros (na ordem da origem). Colunas da aba que não vêm da origem ficam com o
 * valor anterior do mesmo Pedido. Tudo em texto "@" (datas "dd/MM/aaaa" como vêm, códigos com todos os dígitos).
 * Devolve { linhas, entregues, porParceiro, cientifico }.
 */
function gravarAbaTransportadora_(registros, meta) {
  const aba = obterAbaTransportadora_();
  const largura = Math.max(1, aba.getLastColumn());
  const cabecalho = aba.getRange(1, 1, 1, largura).getValues()[0].map(function (v) { return String(v == null ? '' : v).trim(); });
  while (cabecalho.length && !cabecalho[cabecalho.length - 1]) cabecalho.pop();
  const normal = cabecalho.map(normalizarTexto_);
  TRANSPORTADORA.colunas.forEach(function (c) {
    if (normal.indexOf(normalizarTexto_(c)) < 0) { cabecalho.push(c); normal.push(normalizarTexto_(c)); }
  });
  if (cabecalho.length > aba.getMaxColumns()) aba.insertColumnsAfter(aba.getMaxColumns(), cabecalho.length - aba.getMaxColumns());
  aba.getRange(1, 1, 1, cabecalho.length).setValues([cabecalho]).setFontWeight('bold');

  const pos = TRANSPORTADORA.colunas.map(function (c) { return normal.indexOf(normalizarTexto_(c)); });
  const iChave = pos[0];
  const extras = [];
  cabecalho.forEach(function (_, i) { if (pos.indexOf(i) < 0) extras.push(i); });
  const anteriores = Object.create(null);
  const total = Math.max(0, aba.getLastRow() - 1);
  if (extras.length && total) {
    aba.getRange(2, 1, total, cabecalho.length).getValues().forEach(function (l) {
      const k = chaveCruzamento_(l[iChave]);
      if (k && !anteriores[k]) anteriores[k] = l;
    });
  }

  let cientifico = 0, entregues = 0;
  const porParceiro = {};
  const linhas = registros.map(function (reg) {
    if (notacaoCientifica_(reg.parceiro_pedido)) { cientifico++; reg.parceiro_pedido = ''; }
    const p = String(reg.Parceiro || '').trim();
    porParceiro[p] = (porParceiro[p] || 0) + 1;
    if (statusEntregaTransportadora_(reg.Status)) entregues++;
    const antiga = anteriores[chaveCruzamento_(reg.Pedido)];
    return cabecalho.map(function (_, i) {
      const k = pos.indexOf(i);
      if (k >= 0) return reg[TRANSPORTADORA.colunas[k]];
      return antiga ? antiga[i] : '';
    });
  });

  if (total) aba.getRange(2, 1, total, Math.max(aba.getLastColumn(), cabecalho.length)).clearContent();
  if (linhas.length) {
    if (aba.getMaxRows() < linhas.length + 1) aba.insertRowsAfter(aba.getMaxRows(), linhas.length + 1 - aba.getMaxRows());
    const faixa = aba.getRange(2, 1, linhas.length, cabecalho.length);
    pos.forEach(function (i) { aba.getRange(2, i + 1, linhas.length, 1).setNumberFormat('@'); });
    faixa.setValues(linhas);
  }
  aba.setFrozenRows(1);
  try {
    const fuso = aba.getParent().getSpreadsheetTimeZone();
    aba.getRange(1, iChave + 1).setNote('Importado em ' + Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm') + ' da aba ' +
      TRANSPORTADORA.abasOrigem[0] + ' (planilha de origem; versão ' + textoMetaTransportadora_(meta) + '). As linhas são regravadas a cada versão nova.');
  } catch (e) { /* nota é só informação */ }
  return { linhas: linhas.length, entregues: entregues, porParceiro: porParceiro, cientifico: cientifico };
}

/**
 * Registros da aba Base_Transportadora (sem criar a aba), para o Payload_Tracking: { existe, registros: [{ Pedido,
 * Parceiro, parceiro_pedido, Transportadora, ... }] } com os títulos de TRANSPORTADORA.colunas (valores em texto).
 */
function lerColetasTransportadora_() {
  const ss = SpreadsheetApp.getActive();
  const alvo = normalizarTexto_(TRANSPORTADORA.aba);
  const aba = ss.getSheetByName(TRANSPORTADORA.aba) ||
    ss.getSheets().filter(function (a) { return normalizarTexto_(a.getName()) === alvo; })[0] || null;
  if (!aba) return { existe: false, registros: [] };
  const n = aba.getLastRow() - 1;
  const largura = aba.getLastColumn();
  if (n < 1 || largura < 1) return { existe: true, registros: [] };
  const valores = aba.getRange(1, 1, n + 1, largura).getDisplayValues();
  const cab = valores[0].map(normalizarTexto_);
  const pos = TRANSPORTADORA.colunas.map(function (c) { return cab.indexOf(normalizarTexto_(c)); });
  if (pos[0] < 0) return { existe: true, registros: [] };
  const registros = [];
  for (let i = 1; i < valores.length; i++) {
    const reg = {};
    TRANSPORTADORA.colunas.forEach(function (c, k) { reg[c] = pos[k] < 0 ? '' : String(valores[i][pos[k]] == null ? '' : valores[i][pos[k]]).trim(); });
    if (reg.Pedido) registros.push(reg);
  }
  return { existe: true, registros: registros };
}

// Status da coleta que é entrega (a mesma regra dos kanbans: contém "entregue", exceto "não entregue" e "ao remetente")
function statusEntregaTransportadora_(status) {
  const t = normalizarTexto_(status);
  return t.indexOf('entregue') >= 0 && t.indexOf('nao entregue') < 0 && t.indexOf('remetente') < 0;
}

function regerarPainelPelaTransportadora_() {
  if (typeof regerarPainelDadosComTrava_ !== 'function') return '';
  try {
    regerarPainelDadosComTrava_(TRANSPORTADORA.nome, 5000);
    return 'Dados do painel regerados.';
  } catch (e) {
    marcarPainelPendente_();
    return 'Dados do painel: ' + (String(mensagemErro_(e)) === String(MSG_OCUPADO) ? 'outro processo em andamento; ' : mensagemErro_(e) + '; ') +
      'serão regerados ao fim dele ou na manutenção (até 10 min).';
  }
}
