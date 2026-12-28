/**
 * Aba "Base_Correios" (dez/2026): consolida o relatório Consolidado_Correios (.xlsx) do Drive, com as autorizações
 * de postagem emitidas no sistema dos Correios. Só 5 colunas do relatório são trazidas (Nº Autorização, Nº do Objeto,
 * Controle do Cliente, Data da Postagem, Remetente); Situação, Data de Solicitação e Destinatário ficam de fora.
 *
 * Consolidação (a aba guarda o histórico; o relatório pode trazer só um período):
 *   - autorização que ainda não está na aba entra no fim;
 *   - autorização que já está na aba tem as 5 colunas atualizadas com o valor do relatório (vazio no relatório não
 *     apaga o que está na aba; autorização repetida no relatório = primeiro valor preenchido de cada coluna);
 *   - colunas que não vêm do relatório (ex.: "Nome do produto" e "Número do Pedido", do cruzamento com a Ordem de
 *     serviço, item osCorreios de CRUZAMENTOS) ficam como estão.
 * Códigos (Nº Autorização, Nº do Objeto, Controle do Cliente) em texto "@", com todos os dígitos.
 * Entradas: cadeia (etapa da importação, junto com os protocolos), menu Correios › "Importar Consolidado_Correios
 * (Base_Correios)" e importarBaseCorreios() no editor. Usa a trava do script; não roda com uma rodada de
 * cruzamentos em andamento (os cruzamentos guardam posições de linha).
 * O Remetente é dado de cliente: fica só na aba, nunca em mensagens ou registros.
 *
 * Classificação (dez/2026): ao fim de cada importação, toda linha da aba recebe na coluna "Classificação" (criada no
 * fim se faltar) o resultado das regras de BASE_CORREIOS.classificacao sobre o Remetente, na ordem da lista (a
 * primeira que casar vale): nome de assistência técnica → "Assistência"; começa com "DQS" → "MAGALU"; contém "_"
 * → "MAGALU" (por isso as assistências vêm antes: "ROM_TECNOLOGIA" tem "_"). Nenhuma regra = célula vazia.
 * A coluna é recalculada inteira a cada importação (mudou a lista, vale na próxima). Nomes comparados sem
 * acento/maiúsculas, com "_", "-" e espaços repetidos valendo um espaço.
 */

const BASE_CORREIOS = {
  pasta: '1bm1oo_pf5nuay-DWKm_ZWfyGF7ChnZI2', // ID da pasta (ou do próprio arquivo) no Drive
  arquivo: 'Consolidado_Correios',             // .xlsx; achado com ou sem extensão
  abaRelatorio: '',                            // aba do relatório; vazio = primeira
  satelite: 'correios', // dez/2026 (fase 3): pacote do satélite no lugar do .xlsx quando estiver em dia (gs/Satelites)
  aba: 'Base_Correios',                        // aba da planilha (criada se faltar)
  chave: 'Nº Autorização',
  colunas: [
    { nome: 'Nº Autorização', formato: '@', texto: true },
    { nome: 'Nº do Objeto', formato: '@', texto: true },
    { nome: 'Controle do Cliente', formato: '@', texto: true },
    { nome: 'Data da Postagem', formato: 'dd/mm/yyyy' },
    { nome: 'Remetente' }
  ],
  // Classificação pelo Remetente (a primeira regra que casar vale; nenhuma = vazio)
  classificacao: {
    coluna: 'Classificação',
    origem: 'Remetente',
    regras: [
      { rotulo: 'Assistência', nomes: ['ROM_TECNOLOGIA', 'ROM TECNOLOGIA EIRELI', 'CNS - ROM TECNOLOGIA EIRELI', 'DEAL4B', 'DEAL4B SOLUCOES EM TECNOLOGIA LTDA'] },
      { rotulo: 'MAGALU', comecaCom: ['DQS'] },
      { rotulo: 'MAGALU', contem: ['_'] }
    ]
  }
};

function menuImportarBaseCorreios() {
  const ss = SpreadsheetApp.getActive();
  ss.toast('Importando o ' + BASE_CORREIOS.arquivo + ' na aba ' + BASE_CORREIOS.aba + '...', 'Correios', 10);
  const r = importarBaseCorreios_('menu');
  ss.toast(r.msg, r.ok ? 'Correios' : 'Correios – erro', 60);
}

// Para o editor
function importarBaseCorreios() {
  return importarBaseCorreios_('editor').msg;
}

/** Devolve { ok, msg }; ok = false quando não rodou (trava ocupada, cruzamentos em andamento) ou deu erro. */
function importarBaseCorreios_(origem) {
  const nome = BASE_CORREIOS.aba;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, msg: nome + ' não atualizada: ' + MSG_OCUPADO };
  try {
    if (PropertiesService.getScriptProperties().getProperty(CRUZ_ESTADO_PROP)) {
      return { ok: false, msg: nome + ' não atualizada: há uma rodada de cruzamentos em andamento (aguarde terminar).' };
    }
    const msg = consolidarBaseCorreios_();
    console.log(nome + ' (' + origem + '): ' + msg);
    // a aba é uma das bases da vista Recebimento (Nº do Objeto): o índice da conferência precisa ser refeito
    if (typeof marcarIndiceRecebimentoPendente_ === 'function') marcarIndiceRecebimentoPendente_(true);
    return { ok: true, msg: nome + ': ' + msg };
  } catch (e) {
    return { ok: false, msg: nome + ' não atualizada: ' + mensagemErro_(e) };
  } finally {
    lock.releaseLock();
  }
}

// Valor do relatório como vai para a aba (códigos em texto com todos os dígitos)
function valorBaseCorreios_(col, v) {
  if (col.texto) return String(numeroComoTexto_(v)).trim();
  return typeof v === 'string' ? v.trim() : v;
}

function vazioBaseCorreios_(v) {
  return v === '' || v == null || String(v).trim() === '';
}

// Nome para comparar: sem acento/maiúsculas; "_", "-" e espaços repetidos = um espaço
function nomeClassificacao_(v) {
  return normalizarTexto_(v).replace(/[\s_\-]+/g, ' ').trim();
}

// Regras com os nomes já normalizados (montadas dentro da função, nunca no nível superior)
function regrasClassificacao_() {
  return BASE_CORREIOS.classificacao.regras.map(function (r) {
    const nomes = Object.create(null);
    (r.nomes || []).forEach(function (n) { nomes[nomeClassificacao_(n)] = true; });
    return {
      rotulo: r.rotulo,
      nomes: r.nomes && r.nomes.length ? nomes : null,
      comecaCom: (r.comecaCom || []).map(function (p) { return normalizarTexto_(p); }),
      contem: r.contem || []
    };
  });
}

/** Classificação de um Remetente ('' = nenhuma regra). */
function classificarRemetente_(remetente, regras) {
  const bruto = String(remetente == null ? '' : remetente).trim();
  if (!bruto) return '';
  const nome = nomeClassificacao_(bruto);
  const inicio = normalizarTexto_(bruto);
  for (let i = 0; i < regras.length; i++) {
    const r = regras[i];
    if (r.nomes && r.nomes[nome]) return r.rotulo;
    if (r.comecaCom.some(function (p) { return p && inicio.indexOf(p) === 0; })) return r.rotulo;
    if (r.contem.some(function (t) { return t && bruto.indexOf(t) >= 0; })) return r.rotulo;
  }
  return '';
}

function iguaisBaseCorreios_(a, b) {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return String(a) === String(b);
}

// Aba Base_Correios (sem diferenciar acento/maiúsculas); criar = cria com as colunas do relatório
function obterAbaBaseCorreios_(criar) {
  const ss = obterAba_().getParent();
  const alvo = normalizarTexto_(BASE_CORREIOS.aba);
  let aba = ss.getSheets().filter(function (a) { return normalizarTexto_(a.getName()) === alvo; })[0] || null;
  if (aba || !criar) return aba;
  aba = ss.insertSheet(BASE_CORREIOS.aba);
  BASE_CORREIOS.colunas.forEach(function (c) { garantirColuna_(aba, c.nome, c.formato); });
  const n = BASE_CORREIOS.colunas.length;
  if (aba.getMaxColumns() > n) aba.deleteColumns(n + 1, aba.getMaxColumns() - n); // sem as 26 colunas vazias padrão
  aba.getRange(CONFIG.PLANILHA.LINHA_CABECALHO, 1, 1, n).setFontWeight('bold');
  aba.setFrozenRows(CONFIG.PLANILHA.LINHA_CABECALHO);
  return aba;
}

function consolidarBaseCorreios_() {
  const cfg = BASE_CORREIOS;
  const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
  const cols = cfg.colunas;
  const n = cols.length;
  const jChave = cols.map(function (c) { return c.nome; }).indexOf(cfg.chave);

  // 1) relatório (se falhar, a aba não muda): um registro por autorização, primeiro valor preenchido de cada coluna
  const registros = Object.create(null);
  const ordem = [];
  let semChave = 0, repetidos = 0;
  // com o satélite em dia, o pacote dele no lugar do .xlsx (mesmas linhas e valores; gs/Satelites)
  const fonte = { satelite: cfg.satelite, pasta: cfg.pasta, arquivo: cfg.arquivo, aba: cfg.abaRelatorio };
  const rel = percorrerComSatelite_(fonte, cols.map(function (c) { return c.nome; }), function (v) {
    if (v.every(vazioBaseCorreios_)) return;
    const chave = chaveCruzamento_(valorBaseCorreios_(cols[jChave], v[jChave]));
    if (!chave) { semChave++; return; }
    let r = registros[chave];
    if (r) repetidos++;
    else { r = registros[chave] = []; for (let j = 0; j < n; j++) r.push(''); ordem.push(chave); }
    for (let j = 0; j < n; j++) if (r[j] === '' && !vazioBaseCorreios_(v[j])) r[j] = valorBaseCorreios_(cols[j], v[j]);
  });

  // 2) aba: atualiza as autorizações que já estão nela
  const aba = obterAbaBaseCorreios_(true);
  const pos = cols.map(function (c) { return garantirColuna_(aba, c.nome, c.formato) - 1; });
  const cls = cfg.classificacao;
  const jOrigem = cols.map(function (c) { return c.nome; }).indexOf(cls.origem);
  const pClass = garantirColuna_(aba, cls.coluna) - 1;
  const largura = aba.getLastColumn();
  const totalAntes = Math.max(0, aba.getLastRow() - cab);
  const linhas = totalAntes ? aba.getRange(cab + 1, 1, totalAntes, largura).getValues() : [];
  const naAba = Object.create(null);
  let atualizadas = 0, repetidasNaAba = 0;
  linhas.forEach(function (r) {
    cols.forEach(function (c, j) { if (c.texto) r[pos[j]] = numeroComoTexto_(r[pos[j]]); });
    const chave = chaveCruzamento_(r[pos[jChave]]);
    if (!chave) return;
    if (chave in naAba) { repetidasNaAba++; return; } // só a primeira linha da autorização é atualizada
    naAba[chave] = true;
    const novo = registros[chave];
    if (!novo) return;
    let mudou = false;
    for (let j = 0; j < n; j++) {
      if (novo[j] !== '' && !iguaisBaseCorreios_(r[pos[j]], novo[j])) { r[pos[j]] = novo[j]; mudou = true; }
    }
    if (mudou) atualizadas++;
  });

  // 3) autorizações novas, no fim (na ordem do relatório)
  let novas = 0;
  ordem.forEach(function (chave) {
    if (naAba[chave]) return;
    const linha = [];
    for (let k = 0; k < largura; k++) linha.push('');
    for (let j = 0; j < n; j++) linha[pos[j]] = registros[chave][j];
    linhas.push(linha);
    novas++;
  });

  // 4) classificação de todas as linhas pelo Remetente (recalculada a cada importação)
  const regras = regrasClassificacao_();
  const contagem = Object.create(null);
  let semClasse = 0, classesMudaram = 0;
  linhas.forEach(function (r) {
    const c = classificarRemetente_(r[pos[jOrigem]], regras);
    if (c) contagem[c] = (contagem[c] || 0) + 1; else semClasse++;
    if (String(r[pClass] == null ? '' : r[pClass]) !== c) { r[pClass] = c; classesMudaram++; }
  });
  const textoClasses = Object.keys(contagem).map(function (k) { return contagem[k] + ' ' + k; });
  if (semClasse) textoClasses.push(semClasse + ' sem classificação');

  const resumo = rel.nome + ' (' + rel.linhas + ' linhas): ' + novas + ' autorização(ões) nova(s), ' + atualizadas + ' atualizada(s)' +
    (semChave ? ', ' + semChave + ' sem "' + cfg.chave + '" ignorada(s)' : '') +
    (repetidos ? ', ' + repetidos + ' repetida(s) no relatório' : '') +
    (repetidasNaAba ? ', ' + repetidasNaAba + ' linha(s) repetida(s) na aba (só a primeira é atualizada)' : '') +
    '. Total na aba: ' + linhas.length + '.' +
    (linhas.length ? ' ' + cls.coluna + ': ' + textoClasses.join(', ') + '.' : '') +
    (rel.nota ? ' [' + rel.nota + ']' : '');
  if (!novas && !atualizadas && !classesMudaram) return resumo + ' Nada a alterar.';

  // 5) grava: formato das colunas antes (texto "@" antes de gravar, para o Sheets não converter códigos em número)
  const faltam = cab + linhas.length - aba.getMaxRows();
  if (faltam > 0) aba.insertRowsAfter(aba.getMaxRows(), faltam);
  cols.forEach(function (c, j) { if (c.formato) aba.getRange(cab + 1, pos[j] + 1, linhas.length, 1).setNumberFormat(c.formato); });
  aba.getRange(cab + 1, 1, linhas.length, largura).setValues(linhas);
  const quando = Utilities.formatDate(new Date(), aba.getParent().getSpreadsheetTimeZone(), 'dd/MM/yyyy HH:mm');
  aba.getRange(cab, pos[jChave] + 1).setNote('Última importação do ' + cfg.arquivo + ' (' + quando + '):\n' + resumo);
  return resumo;
}
