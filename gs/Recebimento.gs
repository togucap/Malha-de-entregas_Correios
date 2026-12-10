/**
 * Recebimento (caixa IN do painel, dez/2026): o operador bipa o código do objeto (leitor de código de barras ou
 * digitação + Enter) e o painel procura na Base_Dados por "Autorização Postagem" ou "Código convertido".
 *
 * Cada bipagem vira uma linha na aba **Recebimento** (criada sozinha; fica visível, é o registro do dia):
 *   Data/Hora, Código bipado, Encontrado (Sim/Não), Campo (Autorização Postagem / Código convertido), Protocolo,
 *   Pedido, Parceiro_Nome, Cliente Prime, Status tracking, Observação (ex.: "Repetido: já bipado hoje às 10:32",
 *   "2 protocolos com este código"), Por.
 * A Base_Dados não é alterada (a importação e os cruzamentos regravam a base; e gravar nela exigiria a trava do
 * script, que o tracking segura por minutos). A gravação usa a trava curta do documento (comTravaRegistro_), então o
 * recebimento funciona com o tracking, a importação ou os cruzamentos rodando.
 *
 * JSON do dia: arquivo "Recebimento_AAAA-MM-DD" (application/json) na pasta RECEBIMENTO.PASTA_JSON do Drive (a mesma
 * do Payload_Tracking), sobrescrito a cada geração. Gerado pelo botão da tela, pelo menu Correios › "Gerar JSON do
 * recebimento (hoje)" ou por um acionador diário em gerarJsonRecebimentoHoje (ex.: às 23 h).
 *
 * Funções do navegador: painelRecebimentoBipar(codigo), painelRecebimentoDia(data), painelRecebimentoGerarJson(data).
 */

const RECEBIMENTO = {
  ABA: 'Recebimento',
  COLUNAS: ['Data/Hora', 'Código bipado', 'Encontrado', 'Campo', 'Protocolo', 'Pedido', 'Parceiro_Nome', 'Cliente Prime',
    'Status tracking', 'Observação', 'Por'],
  // colunas da Base_Dados procuradas (nesta ordem) e trazidas
  BUSCA: ['Autorização Postagem', 'Código convertido'],
  TRAZER: ['Protocolo', 'Pedido', 'Parceiro_Nome', 'Cliente Prime', 'Status tracking', 'Autorização Postagem', 'Código convertido'],
  PASTA_JSON: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe', // mesma pasta do Payload_Tracking
  PREFIXO_JSON: 'Recebimento_',
  VERSAO_JSON: 1,
  MIN_CODIGO: 6,
  MAX_CODIGO: 60,
  MAX_CANDIDATAS: 50, // o localizador achou mais que isso (trecho comum): confere a coluna inteira
  BLOCO_LEITURA: 2000 // linhas lidas de cada vez (de baixo para cima) ao procurar as bipagens do dia
};

/* ---------- Navegador ---------- */

// Bipagem: procura o código na base, registra na aba Recebimento e devolve o resultado (JSON)
function painelRecebimentoBipar(codigo) {
  const bruto = String(codigo == null ? '' : codigo).trim();
  const cod = normalizarCodigoRecebimento_(bruto); // comparado (sem zeros à esquerda)
  const lido = bruto.replace(/\s+/g, '').toUpperCase(); // gravado como foi bipado
  if (!cod) return JSON.stringify({ ok: false, msg: 'Código vazio.' });
  if (cod.length < RECEBIMENTO.MIN_CODIGO) return JSON.stringify({ ok: false, msg: 'Código curto demais (' + cod + '). Bipe a etiqueta inteira.' });
  if (cod.length > RECEBIMENTO.MAX_CODIGO) return JSON.stringify({ ok: false, msg: 'Código longo demais (' + cod.length + ' caracteres).' });

  const aba = obterAba_();
  const fuso = aba.getParent().getSpreadsheetTimeZone();
  const achados = procurarNaBaseRecebimento_(aba, cod, fuso); // leitura, sem trava
  const agora = new Date();
  const por = usuarioAtual_();

  return comTravaRegistro_(20000, function () {
    const abaR = obterAbaRecebimento_(aba.getParent());
    const anterior = bipagemAnteriorHoje_(abaR, cod, agora, fuso);
    const p = achados.itens[0] || null;
    const obs = [];
    if (anterior) obs.push('Repetido: já bipado hoje às ' + anterior.hora + (anterior.encontrado ? '' : ' (não encontrado)'));
    if (achados.itens.length > 1) obs.push(achados.itens.length + ' protocolos com este código: ' + achados.itens.map(function (i) { return i.protocolo; }).join(', '));
    // vários protocolos: parceiros distintos juntos e Prime se algum for
    const itens = achados.itens;
    const parceiros = itens.map(function (i) { return i.parceiro; }).filter(function (x, k, a) { return x && a.indexOf(x) === k; });
    const prime = itens.some(function (i) { return i.prime; });
    const linha = [agora, lido, p ? 'Sim' : 'Não', p ? p.campo : '', p ? p.protocolo : '', p ? p.pedido : '', parceiros.join(', '),
      p ? (itens.length > 1 ? (prime ? 'Sim' : 'Não') : p.primeTexto) : '', p ? p.status : '', obs.join(' · '), por];
    const n = abaR.getLastRow() + 1;
    if (n > abaR.getMaxRows()) abaR.insertRowsAfter(abaR.getMaxRows(), 500);
    abaR.getRange(n, 2, 1, 8).setNumberFormat('@'); // texto antes de gravar: códigos com todos os dígitos
    abaR.getRange(n, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
    abaR.getRange(n, 1, 1, linha.length).setValues([linha]);
    return JSON.stringify({
      ok: true, codigo: lido, encontrado: !!p, itens: achados.itens, repetido: anterior,
      registro: registroRecebimentoParaTela_(linha, fuso), faltando: achados.faltando
    });
  });
}

// Bipagens de um dia ('dd/MM/yyyy'; vazio = hoje), mais recente primeiro
function painelRecebimentoDia(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const fuso = ss.getSpreadsheetTimeZone();
  const dia = diaRecebimento_(data, fuso);
  const abaR = obterAbaRecebimento_(ss, true);
  const linhas = abaR ? bipagensDoDia_(abaR, dia, fuso) : [];
  return JSON.stringify({ data: dia.texto, hoje: dia.hoje, linhas: linhas.map(function (l) { return registroRecebimentoParaTela_(l, fuso); }) });
}

function painelRecebimentoGerarJson(data) {
  return gerarJsonRecebimento_(data).msg;
}

/* ---------- Menu / acionador ---------- */

function menuGerarJsonRecebimento() {
  const ss = SpreadsheetApp.getActive();
  try {
    ss.toast(gerarJsonRecebimento_('').msg, 'Correios', 30);
  } catch (e) {
    ss.toast(mensagemErro_(e), 'Correios – erro', 30);
  }
}

// Para um acionador diário (ex.: 23 h): gera o JSON do dia
function gerarJsonRecebimentoHoje() {
  return gerarJsonRecebimento_('').msg;
}

/* ---------- Busca na base ---------- */

// Código como comparado: sem espaços, maiúsculas; só dígitos → sem zeros à esquerda (a planilha guarda como número)
function normalizarCodigoRecebimento_(v) {
  if (typeof v === 'number') v = Number.isInteger(v) ? v.toFixed(0) : String(v);
  let t = String(v == null ? '' : v).replace(/\s+/g, '').toUpperCase();
  if (/^\d+$/.test(t)) t = t.replace(/^0+(?=\d)/, '');
  return t;
}

// Códigos de uma célula (Código convertido pode ter mais de um, separados por espaço, vírgula, ponto e vírgula, / ou |)
function codigosDaCelulaRecebimento_(v) {
  if (v === '' || v == null) return [];
  if (typeof v === 'number') return [normalizarCodigoRecebimento_(v)];
  return String(v).split(/[\s,;\/|]+/).map(normalizarCodigoRecebimento_).filter(String);
}

/**
 * Procura o código nas colunas RECEBIMENTO.BUSCA. Primeiro pelo localizador do Sheets (rápido); se ele não achar,
 * confere a coluna inteira (número guardado sem zeros, formato diferente…). Devolve { itens, faltando }.
 */
function procurarNaBaseRecebimento_(aba, cod, fuso) {
  const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
  const largura = aba.getLastColumn();
  const total = Math.max(0, aba.getLastRow() - cab);
  const cabecalho = largura ? aba.getRange(cab, 1, 1, largura).getValues()[0].map(normalizarTexto_) : [];
  const indice = function (nome) { return cabecalho.indexOf(normalizarTexto_(nome)); };
  const busca = RECEBIMENTO.BUSCA.map(function (nome) { return { nome: nome, i: indice(nome) }; });
  const faltando = busca.filter(function (b) { return b.i < 0; }).map(function (b) { return b.nome; })
    .concat(['Parceiro_Nome', 'Cliente Prime'].filter(function (n) { return indice(n) < 0; }));
  if (!total) return { itens: [], faltando: faltando };

  const linhas = {}; // linha da planilha -> nome da coluna em que bateu (a primeira da lista BUSCA)
  const conferidas = {}; // colunas já lidas inteiras
  const conferirColuna = function (b) {
    conferidas[b.i] = true;
    aba.getRange(cab + 1, b.i + 1, total, 1).getValues().forEach(function (r, k) {
      const linha = cab + 1 + k;
      if (!(linha in linhas) && codigosDaCelulaRecebimento_(r[0]).indexOf(cod) >= 0) linhas[linha] = b.nome;
    });
  };
  busca.forEach(function (b) {
    if (b.i < 0) return;
    const rng = aba.getRange(cab + 1, b.i + 1, total, 1);
    let candidatas = null;
    try {
      if (typeof rng.createTextFinder === 'function') {
        candidatas = rng.createTextFinder(cod).matchCase(false).matchEntireCell(false).findAll()
          .map(function (r) { return r.getRow(); });
      }
    } catch (e) { candidatas = null; }
    // sem localizador ou trecho comum demais: confere a coluna inteira
    if (!candidatas || candidatas.length > RECEBIMENTO.MAX_CANDIDATAS) { conferirColuna(b); return; }
    candidatas.forEach(function (r) {
      if (!(r in linhas) && codigosDaCelulaRecebimento_(aba.getRange(r, b.i + 1).getValue()).indexOf(cod) >= 0) linhas[r] = b.nome;
    });
  });
  // nada achado: confere as colunas inteiras (o localizador compara o texto exibido; número sem os zeros à esquerda…)
  if (!Object.keys(linhas).length) busca.forEach(function (b) { if (b.i >= 0 && !conferidas[b.i]) conferirColuna(b); });

  const manual = (function () { try { return lerEstadoManual_().mapa || {}; } catch (e) { return {}; } })();
  const itens = Object.keys(linhas).map(Number).sort(function (a, b) { return a - b; }).map(function (n) {
    const r = aba.getRange(n, 1, 1, largura).getValues()[0];
    const v = function (nome, soData) { const i = indice(nome); return i < 0 ? '' : String(valorParaTela_(r[i], fuso, soData)).trim(); };
    const prime = v('Cliente Prime');
    const protocolo = v('Protocolo');
    return {
      linha: n, campo: linhas[n], protocolo: protocolo, pedido: v('Pedido'), parceiro: v('Parceiro_Nome'),
      prime: normalizarTexto_(prime) === 'sim', primeTexto: prime, status: v('Status tracking'),
      autorizacao: v('Autorização Postagem'), convertido: v('Código convertido'),
      dataOcorrencia: v('Data Ocorrencia'), entradaLista: v('Entrada_Lista'), assistencia: v('Assistencia_Tecnica'),
      finalizadoManual: !!manual[String(protocolo).toUpperCase()]
    };
  });
  return { itens: itens, faltando: faltando };
}

/* ---------- Aba Recebimento ---------- */

function obterAbaRecebimento_(ss, soLer) {
  let aba = ss.getSheetByName(RECEBIMENTO.ABA);
  if (aba || soLer) return aba;
  aba = ss.insertSheet(RECEBIMENTO.ABA);
  aba.getRange(1, 1, 1, RECEBIMENTO.COLUNAS.length).setValues([RECEBIMENTO.COLUNAS]).setFontWeight('bold');
  aba.setFrozenRows(1);
  // códigos e protocolos como texto (todos os dígitos, sem notação científica); cada bipagem também formata a sua linha
  if (aba.getMaxRows() > 1) aba.getRange(2, 2, aba.getMaxRows() - 1, 8).setNumberFormat('@');
  return aba;
}

// Hoje ou o dia pedido ('dd/MM/yyyy'): { texto, inicio, fim (ms), hoje }
function diaRecebimento_(data, fuso) {
  const hoje = Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy');
  const texto = /^\d{2}\/\d{2}\/\d{4}$/.test(String(data || '').trim()) ? String(data).trim() : hoje;
  const p = texto.split('/');
  const base = new Date(Number(p[2]), Number(p[1]) - 1, Number(p[0]), 12); // meio-dia: evita virar o dia no fuso
  // início do dia no fuso da planilha: ajusta pela diferença entre o fuso do script e o da planilha
  const desloc = Number(Utilities.formatDate(base, fuso, 'H')) - 12;
  const inicio = new Date(Number(p[2]), Number(p[1]) - 1, Number(p[0]), 0, 0, 0).getTime() - desloc * 3600000;
  return { texto: texto, inicio: inicio, fim: inicio + 864e5, hoje: texto === hoje };
}

// Linhas da aba com Data/Hora no dia (lidas de baixo para cima até passar do início do dia), mais recente primeiro
function bipagensDoDia_(abaR, dia, fuso) {
  const largura = RECEBIMENTO.COLUNAS.length;
  const ultima = abaR.getLastRow();
  const out = [];
  for (let fim = ultima; fim >= 2; fim -= RECEBIMENTO.BLOCO_LEITURA) {
    const ini = Math.max(2, fim - RECEBIMENTO.BLOCO_LEITURA + 1);
    const bloco = abaR.getRange(ini, 1, fim - ini + 1, largura).getValues();
    let antes = false;
    for (let k = bloco.length - 1; k >= 0; k--) {
      const ms = msRecebimento_(bloco[k][0]);
      if (ms === null) continue;
      if (ms < dia.inicio) { antes = true; continue; }
      if (ms < dia.fim) out.push(bloco[k]);
    }
    if (antes) break; // as linhas entram em ordem de tempo: o resto é de dias anteriores
  }
  return out;
}

function msRecebimento_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? null : v.getTime();
  const m = String(v || '').match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0)).getTime();
}

// Última bipagem do mesmo código hoje (antes desta): { hora, encontrado } ou null
function bipagemAnteriorHoje_(abaR, cod, agora, fuso) {
  const dia = diaRecebimento_(Utilities.formatDate(agora, fuso, 'dd/MM/yyyy'), fuso);
  const linhas = bipagensDoDia_(abaR, dia, fuso);
  for (let k = 0; k < linhas.length; k++) {
    if (normalizarCodigoRecebimento_(linhas[k][1]) === cod) {
      const d = linhas[k][0];
      return { hora: Object.prototype.toString.call(d) === '[object Date]' ? Utilities.formatDate(d, fuso, 'HH:mm') : String(d),
        encontrado: normalizarTexto_(linhas[k][2]) === 'sim' };
    }
  }
  return null;
}

function registroRecebimentoParaTela_(l, fuso) {
  const txt = function (v) { return String(valorParaTela_(v, fuso, false) == null ? '' : valorParaTela_(v, fuso, false)).trim(); };
  const d = l[0];
  return {
    dataHora: Object.prototype.toString.call(d) === '[object Date]' ? Utilities.formatDate(d, fuso, 'dd/MM/yyyy HH:mm:ss') : txt(d),
    codigo: txt(l[1]), encontrado: normalizarTexto_(l[2]) === 'sim', campo: txt(l[3]), protocolo: txt(l[4]), pedido: txt(l[5]),
    parceiro: txt(l[6]), prime: normalizarTexto_(l[7]) === 'sim', status: txt(l[8]), observacao: txt(l[9]), por: txt(l[10])
  };
}

/* ---------- JSON do dia ---------- */

function gerarJsonRecebimento_(data) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const fuso = ss.getSpreadsheetTimeZone();
  const dia = diaRecebimento_(data, fuso);
  const abaR = obterAbaRecebimento_(ss, true);
  const regs = (abaR ? bipagensDoDia_(abaR, dia, fuso) : []).reverse().map(function (l) { return registroRecebimentoParaTela_(l, fuso); });
  const encontrados = regs.filter(function (r) { return r.encontrado; });
  const json = {
    versao: RECEBIMENTO.VERSAO_JSON,
    data: dia.texto,
    geradoEm: Utilities.formatDate(new Date(), fuso, "yyyy-MM-dd'T'HH:mm:ssXXX"),
    total: regs.length,
    encontrados: encontrados.length,
    naoEncontrados: regs.length - encontrados.length,
    prime: encontrados.filter(function (r) { return r.prime; }).length,
    comParceiro: encontrados.filter(function (r) { return r.parceiro; }).length,
    // quem bipou (e-mail) fica só na aba; o arquivo leva o que foi recebido
    bipagens: regs.map(function (r) {
      return { dataHora: r.dataHora, codigo: r.codigo, encontrado: r.encontrado ? 'Sim' : 'Não', campo: r.campo, protocolo: r.protocolo,
        pedido: r.pedido, parceiro: r.parceiro, prime: r.prime ? 'Sim' : 'Não', status: r.status, observacao: r.observacao };
    })
  };
  const p = dia.texto.split('/');
  const nome = RECEBIMENTO.PREFIXO_JSON + p[2] + '-' + p[1] + '-' + p[0];
  gravarArquivoJson_(RECEBIMENTO.PASTA_JSON, nome, JSON.stringify(json));
  return { msg: nome + ' gravado no Drive: ' + regs.length + ' bipagem(ns) de ' + dia.texto + ' (' + encontrados.length +
    ' encontrada(s), ' + (regs.length - encontrados.length) + ' não encontrada(s)).', nome: nome, json: json };
}
