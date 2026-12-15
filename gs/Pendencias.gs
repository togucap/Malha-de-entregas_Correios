/**
 * Vista "Pendências" (caixa IN do painel, dez/2026): tudo o que foi bipado na vista Recebimento (aba Recebimento),
 * encontrado ou não, uma linha por código (normalizado como na conferência: sem espaços, maiúsculas, só dígitos sem
 * zeros à esquerda), com os dados das bases:
 *   - Base_Dados, pelo código na "Autorização Postagem" ou no "Código convertido": Protocolo, Pedido, Pedido_Parceiro,
 *     Parceiro_Nome, Código do Produto, Descrição do Produto, Etiqueta, Qtd Produtos, Status tracking;
 *   - Base_Correios, pelo "Nº do Objeto" bipado ou pela "Nº Autorização" = Autorização Postagem da linha da Base_Dados:
 *     Classificação e, só nas classificações de PENDENCIAS.CONTROLE_CLASSIFICACOES (Assistência), "Controle do Cliente".
 *     Objeto achado só na Base_Correios: a linha da Base_Dados com a mesma autorização completa os dados; sem ela, o
 *     "Número do Pedido" e o "Nome do produto" da Base_Correios (cruzamento com a Ordem de serviço) entram no lugar do
 *     Pedido e da Descrição do Produto.
 * Vários protocolos com o mesmo código: valores distintos juntos com ", ".
 *
 * Só leitura (nada é gravado nas abas). O resultado fica no CacheService (gzip/base64 em pedaços) e é refeito quando
 * há bipagem nova (última linha da aba Recebimento), quando o índice do Recebimento muda (a base mudou) ou depois de
 * PENDENCIAS.VALIDADE_MIN; o botão Atualizar da tela refaz se tiver mais de 1 min. O navegador confere a cada 60 s com
 * a vista aberta (painelPendencias) e só recebe os dados quando mudaram.
 *
 * Saída da lista: ainda não definida (dez/2026) — por enquanto tudo o que foi bipado fica.
 */

const PENDENCIAS = {
  // Base_Dados (aba CONFIG.PLANILHA.ABA): colunas de código e colunas trazidas (campo → título na base)
  BUSCA_BASE: ['Autorização Postagem', 'Código convertido'],
  AUTORIZACAO_BASE: 'Autorização Postagem',
  BASE: {
    protocolo: 'Protocolo', pedido: 'Pedido', pedidoParceiro: 'Pedido_Parceiro', parceiro: 'Parceiro_Nome',
    codigoProduto: 'Código do Produto', descricaoProduto: 'Descrição do Produto', etiqueta: 'Etiqueta',
    qtdProdutos: 'Qtd Produtos', status: 'Status tracking'
  },
  // Base_Correios
  CORREIOS: {
    aba: 'Base_Correios', objeto: 'Nº do Objeto', autorizacao: 'Nº Autorização', classificacao: 'Classificação',
    controle: 'Controle do Cliente', pedido: 'Número do Pedido', produto: 'Nome do produto'
  },
  CONTROLE_CLASSIFICACOES: ['Assistência'], // "Controle do Cliente" só nestas classificações (lista vazia = em todas)
  // linhas da tela, nesta ordem (campo, título)
  COLUNAS: [
    ['ultima', 'Bipado em'], ['codigo', 'Código bipado'], ['encontrado', 'Encontrado'], ['protocolo', 'Protocolo'],
    ['pedido', 'Pedido'], ['pedidoParceiro', 'Pedido parceiro'], ['parceiro', 'Parceiro'], ['classificacao', 'Classificação'],
    ['controle', 'Controle do Cliente'], ['codigoProduto', 'Código do Produto'], ['descricaoProduto', 'Descrição do Produto'],
    ['etiqueta', 'Etiqueta'], ['qtdProdutos', 'Qtd Produtos'], ['status', 'Status tracking'], ['bipagens', 'Bipagens'],
    // fora da tabela (dica e filtros)
    ['primeira', 'Primeira bipagem'], ['base', 'Base'], ['achadoDepois', 'Achado depois']
  ],
  CACHE: 'PENDENCIAS_',
  CACHE_SEG: 21600,  // máximo do CacheService (6 h)
  PEDACO: 90000,     // caracteres por chave do cache (limite de 100 KB)
  VALIDADE_MIN: 30,  // sem bipagem nova, refaz depois disso (a base pode ter mudado)
  FORCAR_MIN_SEG: 60 // "Atualizar" da tela: refaz se o resultado tiver mais que isso
};

/* ---------- Navegador ---------- */

/**
 * Dados da vista: { tipo: 'nada'|'completo', versao, texto (JSON, só em 'completo') }.
 * versaoCliente = versão que o navegador já tem; forcar = botão Atualizar.
 */
function painelPendencias(versaoCliente, forcar) {
  return comNovaTentativa_(function () {
    let atual = lerCachePendencias_();
    const assinatura = assinaturaPendencias_();
    const idade = atual ? Date.now() - atual.meta.em : Infinity;
    const vencido = !atual || atual.meta.assinatura !== assinatura || idade > PENDENCIAS.VALIDADE_MIN * 60000 ||
      (forcar && idade > PENDENCIAS.FORCAR_MIN_SEG * 1000);
    if (vencido) {
      const cache = CacheService.getScriptCache();
      // outra pessoa já está montando e há um resultado anterior: usa o anterior (a próxima conferência traz o novo)
      if (!(atual && cache.get(PENDENCIAS.CACHE + 'GERANDO'))) {
        cache.put(PENDENCIAS.CACHE + 'GERANDO', '1', 120);
        try { atual = gravarCachePendencias_(montarPendencias_(), assinatura); }
        finally { cache.remove(PENDENCIAS.CACHE + 'GERANDO'); }
      }
    }
    const versao = String(atual.meta.em);
    if (String(versaoCliente || '') === versao) return JSON.stringify({ tipo: 'nada', versao: versao });
    return JSON.stringify({ tipo: 'completo', versao: versao, texto: atual.texto });
  });
}

/* ---------- Montagem ---------- */

// Bipagem nova (última linha da aba Recebimento) ou índice do Recebimento regerado (a base mudou)
function assinaturaPendencias_() {
  const abaR = obterAbaRecebimento_(SpreadsheetApp.getActiveSpreadsheet(), true);
  const versaoIndice = PropertiesService.getScriptProperties().getProperty(RECEBIMENTO_INDICE.VERSAO_PROP) || '';
  return (abaR ? abaR.getLastRow() : 0) + '|' + versaoIndice;
}

/**
 * Lê a aba Recebimento, a Base_Correios e a Base_Dados (só as colunas usadas) e devolve o JSON da tela:
 * { formato, geradoEm, colunas: [{ campo, titulo }], linhas: [[…]], bipagens, faltando }.
 */
function montarPendencias_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const fuso = ss.getSpreadsheetTimeZone();
  const faltando = [];
  const txt = function (v) { const t = valorParaTela_(v, fuso, false); return String(t == null ? '' : t).trim(); };

  // 1) bipagens agrupadas pelo código
  const porCodigo = {};
  const ordem = [];
  let bipagens = 0;
  const abaR = obterAbaRecebimento_(ss, true);
  if (abaR && abaR.getLastRow() >= 2) {
    const largura = Math.min(RECEBIMENTO.COLUNAS.length, abaR.getMaxColumns());
    abaR.getRange(2, 1, abaR.getLastRow() - 1, largura).getValues().forEach(function (l) {
      const cod = normalizarCodigoRecebimento_(l[1]);
      const ms = msRecebimento_(l[0]);
      if (!cod || ms === null) return;
      bipagens++;
      let p = porCodigo[cod];
      if (!p) { p = porCodigo[cod] = { cod: cod, lido: '', primeira: ms, ultima: ms, n: 0, encontrado: false, regs: [] }; ordem.push(cod); }
      p.n++;
      if (ms <= p.primeira) p.primeira = ms;
      if (ms >= p.ultima) { p.ultima = ms; p.lido = txt(l[1]); }
      if (normalizarTexto_(l[2]) === 'sim') p.encontrado = true;
      p.regs.push(l); // dados gravados na bipagem: reserva se a base não tiver mais a linha
    });
  }

  // 2) Base_Correios: objeto bipado → linhas; autorização → linhas
  const cor = lerColunasPendencias_(abaFonteRecebimento_(ss, { aba: PENDENCIAS.CORREIOS.aba }), PENDENCIAS.CORREIOS.aba,
    ['objeto', 'autorizacao', 'classificacao', 'controle', 'pedido', 'produto'].map(function (k) { return [k, PENDENCIAS.CORREIOS[k]]; }),
    faltando, ['pedido', 'produto']);
  const corPorObjeto = {}, corPorAut = {};
  for (let r = 0; r < cor.total; r++) {
    codigosDaCelulaRecebimento_(cor.col.objeto ? cor.col.objeto[r][0] : '').forEach(function (c) {
      if (porCodigo[c]) (corPorObjeto[c] = corPorObjeto[c] || []).push(r);
    });
    codigosDaCelulaRecebimento_(cor.col.autorizacao ? cor.col.autorizacao[r][0] : '').forEach(function (a) {
      (corPorAut[a] = corPorAut[a] || []).push(r);
    });
  }
  // autorizações dos objetos bipados: ligam à linha da Base_Dados
  const autDoObjeto = {};
  Object.keys(corPorObjeto).forEach(function (c) {
    corPorObjeto[c].forEach(function (r) {
      codigosDaCelulaRecebimento_(cor.col.autorizacao ? cor.col.autorizacao[r][0] : '').forEach(function (a) { autDoObjeto[a] = true; });
    });
  });

  // 3) Base_Dados: código bipado (Autorização Postagem / Código convertido) ou autorização de objeto bipado
  const camposBase = Object.keys(PENDENCIAS.BASE).map(function (k) { return [k, PENDENCIAS.BASE[k]]; });
  const base = lerColunasPendencias_(obterAba_(), 'Base_Dados',
    PENDENCIAS.BUSCA_BASE.map(function (n, i) { return ['busca' + i, n]; }).concat(camposBase), faltando);
  const iAut = PENDENCIAS.BUSCA_BASE.indexOf(PENDENCIAS.AUTORIZACAO_BASE);
  const basePorCodigo = {}, basePorAut = {}, autDaLinha = {};
  for (let r = 0; r < base.total; r++) {
    PENDENCIAS.BUSCA_BASE.forEach(function (n, i) {
      const col = base.col['busca' + i];
      if (!col) return;
      codigosDaCelulaRecebimento_(col[r][0]).forEach(function (c) {
        if (porCodigo[c]) (basePorCodigo[c] = basePorCodigo[c] || []).push(r);
        if (i === iAut) {
          (autDaLinha[r] = autDaLinha[r] || []).push(c);
          if (autDoObjeto[c]) (basePorAut[c] = basePorAut[c] || []).push(r);
        }
      });
    });
  }

  // 4) uma linha por código
  const distintos = function (lista) {
    return lista.map(function (v) { return String(v == null ? '' : v).trim(); })
      .filter(function (v, k, a) { return v && a.indexOf(v) === k; }).join(', ');
  };
  const controleVale = function (classif) {
    const lista = PENDENCIAS.CONTROLE_CLASSIFICACOES || [];
    return !lista.length || lista.some(function (c) { return normalizarTexto_(c) === normalizarTexto_(classif); });
  };
  const dh = function (ms) { return Utilities.formatDate(new Date(ms), fuso, 'dd/MM/yyyy HH:mm'); };

  const linhas = ordem.map(function (cod) {
    const p = porCodigo[cod];
    const corRows = uniao_(corPorObjeto[cod] || []);
    let baseRows = (basePorCodigo[cod] || []).slice();
    corRows.forEach(function (r) {
      codigosDaCelulaRecebimento_(cor.col.autorizacao ? cor.col.autorizacao[r][0] : '').forEach(function (a) {
        baseRows = baseRows.concat(basePorAut[a] || []);
      });
    });
    baseRows = uniao_(baseRows);
    // Base_Correios também pela autorização das linhas da Base_Dados achadas
    let corTodas = corRows.slice();
    baseRows.forEach(function (r) { (autDaLinha[r] || []).forEach(function (a) { corTodas = corTodas.concat(corPorAut[a] || []); }); });
    corTodas = uniao_(corTodas);

    const b = function (k) { return base.col[k] ? distintos(baseRows.map(function (r) { return txt(base.col[k][r][0]); })) : ''; };
    const c = function (k) { return cor.col[k] ? distintos(corTodas.map(function (r) { return txt(cor.col[k][r][0]); })) : ''; };
    const classificacoes = corTodas.map(function (r) { return cor.col.classificacao ? txt(cor.col.classificacao[r][0]) : ''; });
    const controle = cor.col.controle ? distintos(corTodas.filter(function (r, k) { return controleVale(classificacoes[k]); })
      .map(function (r) { return txt(cor.col.controle[r][0]); })) : '';
    const achadoAgora = baseRows.length > 0 || corTodas.length > 0;
    // sem linha nas bases agora: o que foi gravado na bipagem (Protocolo, Pedido, Parceiro, Status, Classificação)
    const gravado = function (i) { return distintos(p.regs.map(function (l) { return txt(l[i]); })); };
    const v = {
      ultima: dh(p.ultima), primeira: dh(p.primeira), codigo: p.lido || cod, bipagens: String(p.n),
      encontrado: (achadoAgora || p.encontrado) ? 'Sim' : 'Não',
      achadoDepois: achadoAgora && !p.encontrado ? 'Sim' : '',
      protocolo: baseRows.length ? b('protocolo') : gravado(4),
      pedido: (baseRows.length ? b('pedido') : gravado(5)) || c('pedido'),
      pedidoParceiro: b('pedidoParceiro'),
      parceiro: baseRows.length ? b('parceiro') : gravado(6),
      classificacao: distintos(classificacoes) || (achadoAgora ? '' : gravado(12)),
      controle: controle,
      codigoProduto: b('codigoProduto'),
      descricaoProduto: b('descricaoProduto') || c('produto'),
      etiqueta: b('etiqueta'),
      qtdProdutos: b('qtdProdutos'),
      status: baseRows.length ? b('status') : gravado(8),
      base: [baseRows.length ? 'Base_Dados' : '', corTodas.length ? 'Base_Correios' : ''].filter(String).join(', ')
    };
    return PENDENCIAS.COLUNAS.map(function (col) { return v[col[0]]; });
  });
  // mais recente primeiro
  const ms = {};
  ordem.forEach(function (cod, k) { ms[k] = porCodigo[cod].ultima; });
  const idx = linhas.map(function (l, k) { return k; }).sort(function (a, b) { return ms[b] - ms[a]; });

  return {
    formato: 1,
    geradoEm: Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm'),
    colunas: PENDENCIAS.COLUNAS.map(function (c) { return { campo: c[0], titulo: c[1] }; }),
    linhas: idx.map(function (k) { return linhas[k]; }),
    bipagens: bipagens,
    faltando: faltando
  };
}

// índices distintos, na ordem
function uniao_(lista) {
  return lista.filter(function (x, k, a) { return a.indexOf(x) === k; });
}

/**
 * Colunas de uma aba pelo título (cabeçalho em CONFIG.PLANILHA.LINHA_CABECALHO), uma por vez (a base tem muitas
 * outras). campos = [[chave, título]]. Devolve { total, col: { chave: valores | null } }. Coluna ausente vai para
 * faltando ("Aba: coluna"), exceto as de opcionais (vêm de cruzamentos que podem não ter rodado).
 */
function lerColunasPendencias_(aba, nomeAba, campos, faltando, opcionais) {
  const col = {};
  campos.forEach(function (c) { col[c[0]] = null; });
  if (!aba) { faltando.push(nomeAba + ' (aba)'); return { total: 0, col: col }; }
  const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
  const largura = aba.getLastColumn();
  const total = Math.max(0, aba.getLastRow() - cab);
  if (!largura) return { total: 0, col: col };
  const cabecalho = aba.getRange(cab, 1, 1, largura).getValues()[0].map(normalizarTexto_);
  campos.forEach(function (c) {
    const i = cabecalho.indexOf(normalizarTexto_(c[1]));
    if (i < 0) {
      if (!(opcionais || []).some(function (o) { return o === c[0]; })) faltando.push(nomeAba + ': ' + c[1]);
      return;
    }
    if (total) col[c[0]] = aba.getRange(cab + 1, i + 1, total, 1).getValues();
  });
  return { total: total, col: col };
}

/* ---------- Cache (gzip/base64 em pedaços) ---------- */

function gravarCachePendencias_(dados, assinatura) {
  const texto = JSON.stringify(dados);
  const meta = { em: Date.now(), assinatura: assinatura, pedacos: 0, codigos: dados.linhas.length };
  try {
    const b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(texto, 'application/json')).getBytes());
    const pedacos = {};
    let n = 0;
    for (let i = 0; i < b64.length; i += PENDENCIAS.PEDACO) pedacos[PENDENCIAS.CACHE + 'P' + (n++)] = b64.slice(i, i + PENDENCIAS.PEDACO);
    meta.pedacos = n;
    pedacos[PENDENCIAS.CACHE + 'META'] = JSON.stringify(meta);
    CacheService.getScriptCache().putAll(pedacos, PENDENCIAS.CACHE_SEG);
  } catch (e) {
    console.warn('Pendências: cache não gravado (' + mensagemErro_(e) + ').');
  }
  return { meta: meta, texto: texto };
}

function lerCachePendencias_() {
  try {
    const cache = CacheService.getScriptCache();
    const bruto = cache.get(PENDENCIAS.CACHE + 'META');
    if (!bruto) return null;
    const meta = JSON.parse(bruto);
    const chaves = [];
    for (let k = 0; k < meta.pedacos; k++) chaves.push(PENDENCIAS.CACHE + 'P' + k);
    const p = cache.getAll(chaves);
    let b64 = '';
    for (let k = 0; k < chaves.length; k++) {
      if (p[chaves[k]] == null) return null; // pedaço expirou: monta de novo
      b64 += p[chaves[k]];
    }
    const texto = Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(b64), 'application/x-gzip')).getDataAsString('UTF-8');
    return { meta: meta, texto: texto };
  } catch (e) {
    return null;
  }
}
