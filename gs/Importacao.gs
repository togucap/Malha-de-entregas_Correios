/**
 * Alimenta a aba base (CONFIG.PLANILHA.ABA) com o relatório consolidado de protocolos do Drive.
 * Botão de menu "Importar protocolos do Drive". Ordem:
 *   1) lê o relatório (se falhar, a base não é alterada);
 *   2) na base, remove linhas sem "Autorização Postagem" e protocolos duplicados (fica a primeira ocorrência);
 *   3) acrescenta no fim os protocolos do relatório que ainda não estão na base e têm "Autorização Postagem"
 *      (protocolo que já existe é ignorado; repetido no relatório entra uma vez só), só com as colunas da base.
 * Valor do protocolo (dez/2026): "Valor Venda" do relatório vai para a coluna "Valor_Protocolo" da base (criada no
 * fim se faltar, formato R$) nos protocolos novos e também nos que já estavam na base (o relatório é a fonte do valor;
 * valor vazio no relatório não apaga o da base). Relatório sem a coluna: importa o resto e avisa.
 * Produtos e etiqueta (dez/2026): "Qtd Produtos", "Código do Produto", "Descrição do Produto" e "Etiqueta" do relatório
 * vão para colunas de mesmo nome na base, com a mesma regra do valor (códigos e etiqueta em texto, com todos os dígitos).
 * Antes de gravar, guarda uma cópia oculta da aba ("<aba>_backup", substitui a anterior).
 * A chave (Protocolo) é comparada como nos cruzamentos (chaveCruzamento_).
 */

const IMPORTACAO_PROTOCOLOS = {
  pasta: '1ToW75FtXeEYTDGD7261WAuze8Af-t3rB', // ID da pasta (ou do próprio arquivo) no Drive
  arquivo: 'Consolidado_Protocolos',          // .xlsx; achado com ou sem extensão
  aba: '',                                    // aba do relatório; vazio = primeira
  satelite: 'protocolos', // dez/2026: pacote do Satélite Protocolos no lugar do .xlsx quando estiver em dia (gs/Satelites)
  chave: 'Protocolo',
  obrigatoria: 'Autorização Postagem',        // linha sem esta informação não fica na base
  // colunas copiadas do relatório para a base (o relatório tem mais; as demais são ignoradas)
  colunas: ['Protocolo', 'Pedido', 'Cliente Prime', 'Dt. autorização', 'Dt. postagem',
    'Autorização Postagem', 'Tipo da Solicitação', 'Tipo abertura'],
  // colunas do relatório gravadas em coluna de outro nome na base, atualizadas também nos protocolos que já existiam
  // (texto: true = coluna em formato texto "@", número vira texto com todos os dígitos)
  valores: [
    { relatorio: 'Valor Venda', base: 'Valor_Protocolo', formato: '"R$" #,##0.00' },
    { relatorio: 'Qtd Produtos', base: 'Qtd Produtos', formato: '0' },
    { relatorio: 'Código do Produto', base: 'Código do Produto', formato: '@', texto: true },
    { relatorio: 'Descrição do Produto', base: 'Descrição do Produto', formato: '@', texto: true },
    { relatorio: 'Etiqueta', base: 'Etiqueta', formato: '@', texto: true }
  ]
};

// Menu: importa e dispara a cadeia (relatórios do Drive -> tracking -> Payload_Tracking), ver Cadeia.gs
function menuImportarProtocolos() {
  const ss = SpreadsheetApp.getActive();
  ss.toast('Importando protocolos do relatório consolidado...', 'Correios', 10);
  try {
    ss.toast(executarCadeiaCompleta('menu'), 'Correios', 60);
  } catch (e) {
    ss.toast(mensagemErro_(e), 'Correios – erro', 60);
  }
}

// Só a importação, sem a cadeia (para uso no editor)
function importarProtocolos() {
  const msg = executarImportacao_('editor').msg;
  console.log(msg); // aparece no registro de execuções do editor
  return msg;
}

/**
 * Importação com lock e registro no painel de execuções. Devolve { ok, msg };
 * ok = false quando não rodou (lock ocupado, cruzamentos em andamento) ou deu erro (base não mudou).
 */
function executarImportacao_(origem) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { ok: false, msg: MSG_OCUPADO };
  try {
    // as linhas mudam de posição: não dá para importar no meio de uma rodada de cruzamentos (que guarda posições)
    if (PropertiesService.getScriptProperties().getProperty(CRUZ_ESTADO_PROP)) {
      return { ok: false, msg: 'Há uma rodada de cruzamentos em andamento. Aguarde terminar ou use "Cancelar continuação automática".' };
    }
    gravarStatus_('importacao', { estado: 'executando', inicio: Date.now(), fim: null, origem: origem, mensagem: 'Lendo ' + IMPORTACAO_PROTOCOLOS.arquivo + '.' });
    try {
      const msg = importar_();
      gravarStatus_('importacao', { estado: 'ok', fim: Date.now(), mensagem: msg });
      return { ok: true, msg: msg };
    } catch (e) {
      gravarStatus_('importacao', { estado: 'erro', fim: Date.now(), mensagem: mensagemErro_(e) });
      return { ok: false, msg: 'Erro: ' + mensagemErro_(e) };
    }
  } finally {
    lock.releaseLock();
  }
}

function importar_() {
  const imp = IMPORTACAO_PROTOCOLOS;
  const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
  const aba = obterAba_();
  const vazio = function (v) { return v === '' || v == null || String(v).trim() === ''; };
  const valores = imp.valores || [];

  // posição (0-based) de cada coluna importada na base
  const posBase = imp.colunas.map(function (nome) {
    const c = indiceColuna_(aba, nome);
    if (!c) throw new Error('coluna "' + nome + '" não encontrada na aba "' + aba.getName() + '"');
    return c - 1;
  });
  const jChave = imp.colunas.indexOf(imp.chave);
  const jObrig = imp.colunas.indexOf(imp.obrigatoria);
  const n = imp.colunas.length; // os valores (Valor Venda…) vêm depois das colunas da base, como opcionais

  // 1) relatório: candidatos com autorização, uma vez por protocolo; valor = o primeiro preenchido do protocolo
  const candidatos = [];
  const noRelatorio = Object.create(null);
  const valorRel = valores.map(function () { return Object.create(null); });
  let relSemAutorizacao = 0, relRepetidos = 0;
  const pedidas = imp.colunas.concat(valores.map(function (x) { return { nome: x.relatorio, opcional: true }; }));
  // com o Satélite Protocolos em dia, o pacote dele no lugar do .xlsx (mesmas linhas e valores; gs/Satelites)
  const rel = percorrerComSatelite_(imp, pedidas, function (v) {
    const chave = chaveCruzamento_(v[jChave]);
    if (!chave) return;
    valores.forEach(function (x, k) {
      if (!vazio(v[n + k]) && !(chave in valorRel[k])) {
        valorRel[k][chave] = x.texto ? String(numeroComoTexto_(v[n + k])).trim() : v[n + k];
      }
    });
    if (vazio(v[jObrig])) { relSemAutorizacao++; return; }
    if (noRelatorio[chave]) { relRepetidos++; return; }
    noRelatorio[chave] = true;
    candidatos.push({ chave: chave, valores: v });
  });
  const ausentes = rel.ausentes || [];
  // colunas de valor: criadas na base só se o relatório trouxer a coluna
  const posValor = valores.map(function (x) {
    return ausentes.indexOf(x.relatorio) >= 0 ? -1 : garantirColuna_(aba, x.base, x.formato) - 1;
  });

  // 2) base: remove linhas sem autorização e protocolos duplicados; atualiza os valores dos que estão no relatório
  const largura = aba.getLastColumn();
  const totalAntes = Math.max(0, aba.getLastRow() - cab);
  const linhas = totalAntes ? aba.getRange(cab + 1, 1, totalAntes, largura).getValues() : [];
  const naBase = Object.create(null);
  const final = [];
  let semAutorizacao = 0, duplicados = 0, vazias = 0, valoresAtualizados = 0;
  const aplicarValores = function (r, chave) {
    let mudou = false;
    posValor.forEach(function (pos, k) {
      if (pos < 0) return;
      if (valores[k].texto) r[pos] = numeroComoTexto_(r[pos]); // número já gravado mantém todos os dígitos
      if (!(chave in valorRel[k])) return;
      const novo = valorRel[k][chave];
      if (String(r[pos]) !== String(novo)) { r[pos] = novo; mudou = true; }
    });
    return mudou;
  };
  linhas.forEach(function (r) {
    if (vazio(r[posBase[jObrig]])) {
      if (r.every(vazio)) vazias++; else semAutorizacao++;
      return;
    }
    const chave = chaveCruzamento_(r[posBase[jChave]]);
    if (chave && naBase[chave]) { duplicados++; return; }
    if (chave) {
      naBase[chave] = true;
      if (aplicarValores(r, chave)) valoresAtualizados++;
    }
    final.push(r);
  });

  // 3) protocolos novos do relatório, no fim
  let adicionados = 0, jaExistiam = 0;
  candidatos.forEach(function (c) {
    if (naBase[c.chave]) { jaExistiam++; return; }
    naBase[c.chave] = true;
    const linha = [];
    for (let k = 0; k < largura; k++) linha.push('');
    posBase.forEach(function (pos, j) { linha[pos] = c.valores[j]; });
    aplicarValores(linha, c.chave);
    final.push(linha);
    adicionados++;
  });

  const nomesValor = valores.filter(function (x, k) { return posValor[k] >= 0; })
    .map(function (x) { return x.base; }).join(', ');
  const semColuna = valores.filter(function (x, k) { return posValor[k] < 0; });
  const resumo = rel.nome + ' (' + rel.linhas + ' linhas): ' + adicionados + ' protocolo(s) novo(s) adicionado(s), ' +
    jaExistiam + ' já existiam' +
    (relSemAutorizacao ? ', ' + relSemAutorizacao + ' sem autorização ignorado(s)' : '') +
    (relRepetidos ? ', ' + relRepetidos + ' repetido(s) no relatório' : '') +
    '. Base: ' + duplicados + ' duplicado(s) removido(s), ' + semAutorizacao + ' sem autorização removido(s)' +
    (nomesValor ? ', ' + valoresAtualizados + ' protocolo(s) já existente(s) atualizado(s) em ' + nomesValor : '') +
    '. Total na base: ' + final.length + '.' +
    (semColuna.length ? ' Atenção: coluna(s) ' + semColuna.map(function (x) { return '"' + x.relatorio + '"'; }).join(', ') +
      ' não encontrada(s) no relatório; ' + semColuna.map(function (x) { return x.base; }).join(', ') + ' não atualizada(s).' : '') +
    (rel.nota ? ' [' + rel.nota + ']' : '');
  if (!adicionados && !duplicados && !semAutorizacao && !vazias && !valoresAtualizados) return resumo + ' Nada a alterar.';

  // 4) grava: cópia de segurança, bloco novo por cima e limpa as linhas que sobraram no fim
  fazerBackupAba_(aba);
  const faltam = cab + final.length - aba.getMaxRows();
  if (faltam > 0) aba.insertRowsAfter(aba.getMaxRows(), faltam);
  // formato das colunas de valor antes de gravar (texto "@" antes, para o Sheets não converter códigos em número;
  // garantirColuna_ só formata as linhas que já existiam ao criar a coluna)
  posValor.forEach(function (pos, k) {
    if (pos >= 0 && valores[k].formato && final.length) aba.getRange(cab + 1, pos + 1, final.length, 1).setNumberFormat(valores[k].formato);
  });
  if (final.length) aba.getRange(cab + 1, 1, final.length, largura).setValues(final);
  if (totalAntes > final.length) aba.getRange(cab + 1 + final.length, 1, totalAntes - final.length, largura).clearContent();
  regerarPainelDadosSeguro_('importação de protocolos');
  marcarPainelInPendente_(); // tela IN: a manutenção (manterPainelDados) regera em até 10 min

  // as linhas mudaram de posição: a atualização de status em andamento recomeça do início da planilha
  apagarCursoresTracking_(); // OUT e IN (gs/Planilha)
  if (typeof esquecerProtocolosCache_ === 'function') esquecerProtocolosCache_(); // lista das ações do painel (gs/EstadoManual)

  console.log(resumo);
  return resumo + ' Cópia anterior na aba oculta "' + aba.getName() + '_backup".';
}

// Cópia oculta da aba antes de uma alteração em massa (substitui a cópia anterior)
function fazerBackupAba_(aba) {
  const ss = aba.getParent();
  const nome = aba.getName() + '_backup';
  const anterior = ss.getSheetByName(nome);
  if (anterior) ss.deleteSheet(anterior);
  aba.copyTo(ss).setName(nome).hideSheet();
}
