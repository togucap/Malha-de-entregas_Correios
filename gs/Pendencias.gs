/**
 * Vista "Pendências" (caixa IN do painel, dez/2026): tudo o que foi bipado na vista Recebimento (aba Recebimento),
 * encontrado ou não, uma linha por código (normalizado como na conferência), até ser **triado** (entrada na Lista
 * MSPC, lida do histórico de triagem de outra planilha — ver "Triados" abaixo).
 *
 * Dados de cada código:
 *   - Base_Dados, pelo código na "Autorização Postagem" ou no "Código convertido": Pedido, Pedido_Parceiro,
 *     Parceiro_Nome, Código do Produto, Etiqueta, Descrição do Produto, Qtd Produtos;
 *   - Base_Correios, pelo "Nº do Objeto" bipado ou pela "Nº Autorização" = Autorização Postagem da linha da Base_Dados:
 *     Classificação e, só nas classificações de PENDENCIAS.CONTROLE_CLASSIFICACOES (Assistência), "Controle do Cliente".
 *     Objeto achado só na Base_Correios: a linha da Base_Dados com a mesma autorização completa os dados; sem ela, o
 *     "Número do Pedido" e o "Nome do produto" da Base_Correios entram no lugar do Pedido e da Descrição do Produto.
 *   Vários protocolos com o mesmo código: valores distintos juntos com ", ".
 *
 * Velocidade (dez/2026): o trabalho fica em duas camadas no CacheService:
 *   - "estado": as bipagens agrupadas por código + os dados das bases de cada código. Bases lidas de novo só quando a
 *     base muda (versão do índice do Recebimento), a cada VALIDADE_MIN ou no "Atualizar"; bipagem nova lê só as
 *     linhas novas da aba Recebimento e só os códigos novos vão às bases. Das bases, só as colunas de código são lidas
 *     inteiras; as colunas de dados só nos trechos com linhas achadas (lerLinhasPendencias_).
 *   - "saída": o JSON da tela, refeito do estado (sem ler as bases) quando há bipagem nova ou triado novo.
 *
 * Triados (pedido do usuário, dez/2026): a planilha PENDENCIAS.TRIADOS.PLANILHA, aba "Historico_Triados_JSON", coluna
 * "Payload JSON" (atualizada a cada ~15 min por outro processo) traz as entradas no RMA:
 * [{ etiquetaProduto, numPedido, dataEntradaRma, responsavelLogin, cdDestino, lojaNome, protocoloRastreio }].
 * As linhas novas são lidas (a partir da última lida) e guardadas na aba oculta Triados_MSPC (só pedido, objeto,
 * etiqueta, data e CD; o nome de quem triou não é guardado). Regra (triagemPendencia_): código com Pedido (Base_Dados
 * ou, nas assistências, o "Número do Pedido" da Base_Correios) → primeiro a chave Pedido + rastreio (numPedido +
 * protocoloRastreio), sem ela só o Pedido (numPedido); sem Pedido → só o rastreio (protocoloRastreio). Rastreios do
 * código: o próprio código bipado, a Autorização Postagem e o Código convertido (Base_Dados) e o Nº do Objeto
 * (Base_Correios). Triado sai da lista de pendentes (fica na visão "Triados" da tela). Conferido com a tela aberta (no
 * máximo a cada CONFERIR_SEG), na manutenção do painel (manterPainelDados, a cada 1 h desde dez/2026), pelo menu e por atualizarTriados().
 *
 * Remoção manual (dez/2026): painelPendenciaManual tira um código da pendência (produto enviado por um rastreio e
 * recebido em outro pedido/rastreio, que a triagem não pega) ou desfaz; aba oculta Pendencias_Manual + aba Eventos.
 * Triado vale antes da remoção manual (visão "Triados"); removido e não triado fica na visão "Removidos".
 *
 * Só leitura nas bases e na aba Recebimento.
 */

const PENDENCIAS = {
  // Base_Dados (aba CONFIG.PLANILHA.ABA): colunas de código e colunas trazidas (campo → título na base)
  BUSCA_BASE: ['Autorização Postagem', 'Código convertido'],
  AUTORIZACAO_BASE: 'Autorização Postagem',
  BASE: {
    pedido: 'Pedido', pedidoParceiro: 'Pedido_Parceiro', parceiro: 'Parceiro_Nome', codigoProduto: 'Código do Produto',
    etiqueta: 'Etiqueta', descricaoProduto: 'Descrição do Produto', qtdProdutos: 'Qtd Produtos'
  },
  // Base_Correios
  CORREIOS: {
    aba: 'Base_Correios', objeto: 'Nº do Objeto', autorizacao: 'Nº Autorização', classificacao: 'Classificação',
    controle: 'Controle do Cliente', pedido: 'Número do Pedido', produto: 'Nome do produto'
  },
  CONTROLE_CLASSIFICACOES: ['Assistência'], // "Controle do Cliente" só nestas classificações (lista vazia = em todas)
  // aba Recebimento: posição (0 = coluna A) das colunas lidas (RECEBIMENTO.COLUNAS)
  RECEB: { data: 0, codigo: 1, encontrado: 2, pedido: 5, parceiro: 6, classificacao: 12 },
  // tabela da tela, nesta ordem (campo, título) — pedido do usuário, dez/2026
  COLUNAS: [
    ['pedido', 'Pedido'], ['pedidoParceiro', 'Pedido parceiro'], ['parceiro', 'Parceiro'], ['codigoProduto', 'Código do Produto'],
    ['etiqueta', 'Etiqueta'], ['descricaoProduto', 'Descrição do Produto'], ['codigo', 'Código bipado'], ['encontrado', 'Encontrado'],
    ['classificacao', 'Classificação'], ['controle', 'Controle do Cliente'], ['ultima', 'Bipado em'], ['qtdProdutos', 'Qtd Produtos'],
    // fora da tabela (dicas, marcas e visão)
    ['primeira', 'Primeira bipagem'], ['bipagens', 'Bipagens'], ['base', 'Base'], ['achadoDepois', 'Achado depois'],
    ['triado', 'Triado em'], ['triadoPor', 'Triado por'], ['cdTriagem', 'CD da triagem'],
    ['removido', 'Removido em'], ['removidoPor', 'Removido por'], ['removidoComentario', 'Comentário da remoção']
  ],
  FORMATO_ESTADO: 3,     // sobe quando muda o que o estado guarda por código (3 = rastreios para a triagem)
  CACHE: 'PENDENCIAS_',  // saída: META + P<n>; estado: EMETA + EP<n>
  CACHE_SEG: 21600,      // máximo do CacheService (6 h)
  PEDACO: 90000,         // caracteres por chave do cache (limite de 100 KB)
  VALIDADE_MIN: 30,      // relê as bases depois disso (mudanças que não mudam a versão do índice)
  FORCAR_MIN_SEG: 60,    // "Atualizar" da tela: relê as bases se o estado tiver mais que isso
  JUNTAR_LINHAS: 200,    // linhas achadas a até N linhas uma da outra são lidas num trecho só
  CUSTO_LEITURA: 2000,   // custo de uma leitura na planilha, em linhas (decide entre trechos e a coluna inteira)

  TRIADOS: {
    PLANILHA: '12lzx1q9VayVNxVGUQqErKmpc1cE8169owXRpD952USg',
    ABA: 'Historico_Triados_JSON', // achada sem acento/maiúsculas
    COLUNA: 'Payload JSON',
    ABA_LOCAL: 'Triados_MSPC',
    CABECALHO: ['Pedido', 'Nº do Objeto', 'Etiqueta', 'Entrada RMA', 'CD destino'],
    CONFERIR_SEG: 120,     // com a tela aberta, confere a origem no máximo a cada N s
    LINHA_PROP: 'TRIADOS_LINHA',         // última linha lida da origem
    MARCA_PROP: 'TRIADOS_MARCA',         // marca do conteúdo dessa linha (origem reescrita = relê tudo)
    VERSAO_PROP: 'TRIADOS_VERSAO',       // muda quando entra triado novo
    CONFERIDO_PROP: 'TRIADOS_CONFERIDO', // última conferência (ms)
    ESTADO_PROP: 'TRIADOS_ESTADO',       // { em, ok, msg } da última conferência
    CACHE_SINC: 'TRIADOS_SINC'           // marca no CacheService enquanto alguém confere
  },

  // Remoção manual da pendência (produto recebido em outro pedido/rastreio, que a triagem não pega): aba oculta
  MANUAL: {
    ABA: 'Pendencias_Manual',
    CABECALHO: ['Código', 'Código bipado', 'Pedido', 'Situação', 'Comentário', 'Por', 'Em'],
    SITUACAO: 'Removido manualmente',
    VERSAO_PROP: 'PEND_MANUAL_VERSAO',   // muda a cada remoção/desfazer (refaz a saída)
    MAX: 500,
    MAX_COMENTARIO: 500,
    ACOES: { remover: 'Remover da pendência', desfazer: 'Desfazer remoção da pendência' }
  }
};

/* ---------- Navegador ---------- */

/**
 * Dados da vista: { tipo: 'nada'|'completo', versao, texto (JSON, só em 'completo'), triados: { em, ok, msg } }.
 * versaoCliente = versão que o navegador já tem; forcar = botão Atualizar.
 */
function painelPendencias(versaoCliente, forcar) {
  return comNovaTentativa_(function () {
    try { sincronizarTriados_(false, 'tela'); } catch (e) { /* o estado da conferência fica na propriedade */ }
    let atual = lerCachePendencias_('');
    const assinatura = assinaturaPendencias_();
    const idade = atual ? Date.now() - atual.meta.em : Infinity;
    const vencido = !atual || atual.meta.assinatura !== assinatura || idade > PENDENCIAS.VALIDADE_MIN * 60000 ||
      (forcar && idade > PENDENCIAS.FORCAR_MIN_SEG * 1000);
    if (vencido) {
      const cache = CacheService.getScriptCache();
      // outra pessoa já está montando e há um resultado anterior: usa o anterior (a próxima conferência traz o novo)
      if (!(atual && cache.get(PENDENCIAS.CACHE + 'GERANDO'))) {
        cache.put(PENDENCIAS.CACHE + 'GERANDO', '1', 120);
        try { atual = gravarSaidaPendencias_(montarPendencias_({ forcar: !!forcar }), assinatura); }
        finally { cache.remove(PENDENCIAS.CACHE + 'GERANDO'); }
      }
    }
    const versao = String(atual.meta.em);
    const triados = estadoTriados_();
    if (String(versaoCliente || '') === versao) return JSON.stringify({ tipo: 'nada', versao: versao, triados: triados });
    return JSON.stringify({ tipo: 'completo', versao: versao, texto: atual.texto, triados: triados });
  });
}

/* ---------- Montagem ---------- */

// Bipagem nova (última linha da aba Recebimento), base mudou (versão do índice do Recebimento), triado novo ou remoção manual
function assinaturaPendencias_() {
  const abaR = obterAbaRecebimento_(SpreadsheetApp.getActiveSpreadsheet(), true);
  const props = PropertiesService.getScriptProperties();
  return 'f' + PENDENCIAS.FORMATO_ESTADO + '|' + (abaR ? abaR.getLastRow() : 0) + '|' + (props.getProperty(RECEBIMENTO_INDICE.VERSAO_PROP) || '') + '|' +
    (props.getProperty(PENDENCIAS.TRIADOS.VERSAO_PROP) || '') + '|' + (props.getProperty(PENDENCIAS.MANUAL.VERSAO_PROP) || '');
}

/**
 * Atualiza o estado (bipagens + dados das bases por código) e monta o JSON da tela:
 * { formato, geradoEm, colunas: [{ campo, titulo }], linhas: [[…]], bipagens, faltando, triados: { registros, codigos } }.
 * opcoes.forcar = "Atualizar" da tela.
 */
function montarPendencias_(opcoes) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const fuso = ss.getSpreadsheetTimeZone();
  const props = PropertiesService.getScriptProperties();
  const baseVersao = props.getProperty(RECEBIMENTO_INDICE.VERSAO_PROP) || '';
  const abaR = obterAbaRecebimento_(ss, true);
  const ultimaR = abaR ? abaR.getLastRow() : 0;

  let estado = lerEstadoPendencias_();
  const idade = estado ? Date.now() - estado.em : Infinity;
  const relerBases = !estado || estado.formato !== PENDENCIAS.FORMATO_ESTADO || estado.baseVersao !== baseVersao || ultimaR < estado.recebLinhas ||
    idade > PENDENCIAS.VALIDADE_MIN * 60000 || ((opcoes || {}).forcar && idade > PENDENCIAS.FORCAR_MIN_SEG * 1000);

  const mudou = relerBases || ultimaR > estado.recebLinhas;
  if (relerBases) {
    estado = { formato: PENDENCIAS.FORMATO_ESTADO, em: Date.now(), baseVersao: baseVersao, recebLinhas: 1, bipagens: 0, faltando: [], cods: {} };
    lerBipagensPendencias_(abaR, estado, ultimaR, fuso);
    const resolvidos = resolverCodigosPendencias_(ss, Object.keys(estado.cods), fuso, estado.faltando);
    Object.keys(estado.cods).forEach(function (c) { estado.cods[c].d = resolvidos[c] || null; estado.cods[c].r = 1; });
  } else if (ultimaR > estado.recebLinhas) {
    // bipagens novas: só elas são lidas; só os códigos novos vão às bases
    lerBipagensPendencias_(abaR, estado, ultimaR, fuso);
    const novos = Object.keys(estado.cods).filter(function (c) { return !estado.cods[c].r; });
    if (novos.length) {
      const faltando = [];
      const resolvidos = resolverCodigosPendencias_(ss, novos, fuso, faltando);
      novos.forEach(function (c) { estado.cods[c].d = resolvidos[c] || null; estado.cods[c].r = 1; });
      estado.faltando = uniao_(estado.faltando.concat(faltando));
    }
  }
  if (mudou) gravarEstadoPendencias_(estado); // só triado novo: o estado não muda
  return saidaPendencias_(estado, lerTriados_(ss), lerManualPendencias_(ss).mapa, fuso);
}

/**
 * Bipagens da aba Recebimento a partir de estado.recebLinhas + 1 (só as colunas usadas), agrupadas pelo código em
 * estado.cods: { l (como lido na última), p / u (primeira / última, ms), n, e (1 = encontrado na bipagem),
 *   g: { pedido, parceiro, classificacao } (gravados na bipagem, distintos), d (dados das bases), r (1 = já procurado) }.
 */
function lerBipagensPendencias_(abaR, estado, ultimaR, fuso) {
  const ini = estado.recebLinhas + 1;
  estado.recebLinhas = Math.max(estado.recebLinhas, ultimaR);
  if (!abaR || ultimaR < ini) return;
  const n = ultimaR - ini + 1;
  const largura = abaR.getMaxColumns();
  const R = PENDENCIAS.RECEB;
  const bloco = function (c0, c1) { return c1 < largura ? abaR.getRange(ini, c0 + 1, n, c1 - c0 + 1).getValues() : null; };
  const abc = bloco(R.data, R.encontrado);       // Data/Hora, Código, Encontrado
  const fg = bloco(R.pedido, R.parceiro);        // Pedido, Parceiro_Nome
  const m = bloco(R.classificacao, R.classificacao);
  const txt = function (v) { const t = valorParaTela_(v, fuso, false); return String(t == null ? '' : t).trim(); };
  const junta = function (lista, v) { v = txt(v); if (v && lista.indexOf(v) < 0) lista.push(v); };
  for (let k = 0; k < n; k++) {
    const cod = normalizarCodigoRecebimento_(abc[k][1]);
    const ms = msRecebimento_(abc[k][0]);
    if (!cod || ms === null) continue;
    estado.bipagens = (estado.bipagens || 0) + 1;
    let p = estado.cods[cod];
    if (!p) p = estado.cods[cod] = { l: '', p: ms, u: ms, n: 0, e: 0, g: { pedido: [], parceiro: [], classificacao: [] }, d: null, r: 0 };
    p.n++;
    if (ms <= p.p) p.p = ms;
    if (ms >= p.u) { p.u = ms; p.l = txt(abc[k][1]); }
    if (normalizarTexto_(abc[k][2]) === 'sim') p.e = 1;
    if (fg) { junta(p.g.pedido, fg[k][0]); junta(p.g.parceiro, fg[k][1]); }
    if (m) junta(p.g.classificacao, m[k][0]);
  }
}

/**
 * Dados das bases para os códigos: { código: { naBase, naCor, pedidoBase, pedidoCor, pedidoParceiro, parceiro,
 * codigoProduto, etiqueta, descricaoBase, produtoCor, qtdProdutos, classificacao, controle, pedidos, rastreios } }
 * (código sem linha nas bases não entra). Colunas de código lidas inteiras; colunas de dados só nas linhas achadas.
 */
function resolverCodigosPendencias_(ss, codigos, fuso, faltando) {
  const out = {};
  if (!codigos.length) return out;
  const procurados = {};
  codigos.forEach(function (c) { procurados[c] = true; });
  const C = PENDENCIAS.CORREIOS;

  // Base_Correios: objeto bipado → linhas; autorização → linhas
  const cor = abrirAbaPendencias_(abaFonteRecebimento_(ss, { aba: C.aba }), C.aba,
    { objeto: C.objeto, autorizacao: C.autorizacao, classificacao: C.classificacao, controle: C.controle, pedido: C.pedido, produto: C.produto },
    faltando, ['pedido', 'produto']);
  const corObj = colunaInteiraPendencias_(cor, 'objeto');
  const corAut = colunaInteiraPendencias_(cor, 'autorizacao');
  const autDoCor = function (r) { return corAut ? codigosDaCelulaRecebimento_(corAut[r][0]) : []; };
  const corPorObjeto = {}, corPorAut = {};
  for (let r = 0; r < cor.total; r++) {
    if (corObj) codigosDaCelulaRecebimento_(corObj[r][0]).forEach(function (c) { if (procurados[c]) (corPorObjeto[c] = corPorObjeto[c] || []).push(r); });
    autDoCor(r).forEach(function (a) { (corPorAut[a] = corPorAut[a] || []).push(r); });
  }
  const autDoObjeto = {};
  Object.keys(corPorObjeto).forEach(function (c) { corPorObjeto[c].forEach(function (r) { autDoCor(r).forEach(function (a) { autDoObjeto[a] = true; }); }); });

  // Base_Dados: código bipado (Autorização Postagem / Código convertido) ou autorização de objeto bipado
  const camposBase = { busca0: PENDENCIAS.BUSCA_BASE[0], busca1: PENDENCIAS.BUSCA_BASE[1] };
  Object.keys(PENDENCIAS.BASE).forEach(function (k) { camposBase[k] = PENDENCIAS.BASE[k]; });
  const base = abrirAbaPendencias_(obterAba_(), 'Base_Dados', camposBase, faltando);
  const busca = [colunaInteiraPendencias_(base, 'busca0'), colunaInteiraPendencias_(base, 'busca1')];
  const iAut = PENDENCIAS.BUSCA_BASE.indexOf(PENDENCIAS.AUTORIZACAO_BASE);
  const basePorCodigo = {}, basePorAut = {};
  for (let r = 0; r < base.total; r++) {
    busca.forEach(function (col, i) {
      if (!col) return;
      codigosDaCelulaRecebimento_(col[r][0]).forEach(function (c) {
        if (procurados[c]) (basePorCodigo[c] = basePorCodigo[c] || []).push(r);
        if (i === iAut && autDoObjeto[c]) (basePorAut[c] = basePorAut[c] || []).push(r);
      });
    });
  }
  const autDaLinha = function (r) { return busca[iAut] ? codigosDaCelulaRecebimento_(busca[iAut][r][0]) : []; };

  // linhas de cada código
  const ligacoes = {};
  const linhasBase = [], linhasCor = [];
  codigos.forEach(function (cod) {
    const corRows = uniao_(corPorObjeto[cod] || []);
    let baseRows = (basePorCodigo[cod] || []).slice();
    corRows.forEach(function (r) { autDoCor(r).forEach(function (a) { baseRows = baseRows.concat(basePorAut[a] || []); }); });
    baseRows = uniao_(baseRows);
    let corTodas = corRows.slice();
    baseRows.forEach(function (r) { autDaLinha(r).forEach(function (a) { corTodas = corTodas.concat(corPorAut[a] || []); }); });
    corTodas = uniao_(corTodas);
    ligacoes[cod] = { base: baseRows, cor: corTodas };
    Array.prototype.push.apply(linhasBase, baseRows);
    Array.prototype.push.apply(linhasCor, corTodas);
  });

  // colunas de dados só nas linhas achadas
  const dB = lerLinhasPendencias_(base, linhasBase, Object.keys(PENDENCIAS.BASE));
  const dC = lerLinhasPendencias_(cor, linhasCor, ['classificacao', 'controle', 'pedido', 'produto']);
  const txt = function (v) { const t = valorParaTela_(v, fuso, false); return String(t == null ? '' : t).trim(); };
  const distintos = function (lista) { return uniao_(lista.map(txt).filter(String)).join(', '); };
  const controleVale = function (classif) {
    const lista = PENDENCIAS.CONTROLE_CLASSIFICACOES || [];
    return !lista.length || lista.some(function (c) { return normalizarTexto_(c) === normalizarTexto_(classif); });
  };
  const norm = function (lista) { return uniao_(lista.map(normalizarCodigoRecebimento_).filter(String)); };

  codigos.forEach(function (cod) {
    const lig = ligacoes[cod];
    if (!lig.base.length && !lig.cor.length) return;
    const b = function (k) { return dB[k] ? distintos(lig.base.map(function (r) { return dB[k][r]; })) : ''; };
    const c = function (k) { return dC[k] ? distintos(lig.cor.map(function (r) { return dC[k][r]; })) : ''; };
    const classif = lig.cor.map(function (r) { return dC.classificacao ? txt(dC.classificacao[r]) : ''; });
    const controle = dC.controle ? distintos(lig.cor.filter(function (r, k) { return controleVale(classif[k]); })
      .map(function (r) { return dC.controle[r]; })) : '';
    const pedidos = (dB.pedido ? lig.base.map(function (r) { return txt(dB.pedido[r]); }) : [])
      .concat(dC.pedido ? lig.cor.map(function (r) { return txt(dC.pedido[r]); }) : []);
    // rastreios da linha para a triagem: Autorização Postagem e Código convertido (Base_Dados) e Nº do Objeto (Base_Correios)
    const rastreios = [];
    lig.base.forEach(function (r) { busca.forEach(function (col) { if (col) Array.prototype.push.apply(rastreios, codigosDaCelulaRecebimento_(col[r][0])); }); });
    lig.cor.forEach(function (r) { if (corObj) Array.prototype.push.apply(rastreios, codigosDaCelulaRecebimento_(corObj[r][0])); });
    out[cod] = {
      naBase: lig.base.length > 0, naCor: lig.cor.length > 0,
      pedidoBase: b('pedido'), pedidoCor: c('pedido'), pedidoParceiro: b('pedidoParceiro'), parceiro: b('parceiro'),
      codigoProduto: b('codigoProduto'), etiqueta: b('etiqueta'), descricaoBase: b('descricaoProduto'), produtoCor: c('produto'),
      qtdProdutos: b('qtdProdutos'), classificacao: uniao_(classif.filter(String)).join(', '), controle: controle,
      pedidos: norm(pedidos), rastreios: norm(rastreios)
    };
  });
  return out;
}

/**
 * JSON da tela a partir do estado e dos triados (sem ler as bases). Mais recente primeiro.
 */
function saidaPendencias_(estado, triados, manual, fuso) {
  const dh = function (ms) { return Utilities.formatDate(new Date(ms), fuso, 'dd/MM/yyyy HH:mm'); };
  const partes = function (t) { return String(t || '').split(', ').map(normalizarCodigoRecebimento_).filter(String); };
  const cods = Object.keys(estado.cods).sort(function (a, b) { return estado.cods[b].u - estado.cods[a].u; });
  manual = manual || {};
  let nTriados = 0, nRemovidos = 0;
  const linhas = cods.map(function (cod) {
    const p = estado.cods[cod];
    const d = p.d || {};
    const achado = !!(d.naBase || d.naCor);
    const pedido = (d.naBase ? d.pedidoBase : p.g.pedido.join(', ')) || d.pedidoCor || '';
    const tri = triagemPendencia_(triados, uniao_(partes(pedido).concat(d.pedidos || [])),
      uniao_([cod].concat(d.rastreios || d.objetos || [])));
    const man = manual[cod] || null;
    if (tri) nTriados++; else if (man) nRemovidos++;
    const v = {
      pedido: pedido, pedidoParceiro: d.pedidoParceiro || '',
      parceiro: d.naBase ? d.parceiro : p.g.parceiro.join(', '),
      codigoProduto: d.codigoProduto || '', etiqueta: d.etiqueta || '',
      descricaoProduto: d.descricaoBase || d.produtoCor || '',
      codigo: p.l || cod, encontrado: (achado || p.e) ? 'Sim' : 'Não',
      classificacao: d.classificacao || (achado ? '' : p.g.classificacao.join(', ')), controle: d.controle || '',
      ultima: dh(p.u), qtdProdutos: d.qtdProdutos || '',
      primeira: dh(p.p), bipagens: String(p.n),
      base: [d.naBase ? 'Base_Dados' : '', d.naCor ? 'Base_Correios' : ''].filter(String).join(', '),
      achadoDepois: achado && !p.e ? 'Sim' : '',
      triado: tri ? (tri.em || 'Sim') : '', triadoPor: tri ? tri.por : '', cdTriagem: tri ? tri.cd : '',
      removido: man ? (man.em || 'Sim') : '', removidoPor: man ? man.por : '', removidoComentario: man ? man.comentario : ''
    };
    return PENDENCIAS.COLUNAS.map(function (col) { return v[col[0]]; });
  });
  return {
    formato: 2,
    geradoEm: Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm'),
    colunas: PENDENCIAS.COLUNAS.map(function (c) { return { campo: c[0], titulo: c[1] }; }),
    linhas: linhas,
    bipagens: estado.bipagens || 0,
    faltando: estado.faltando,
    triados: { registros: triados.registros, codigos: nTriados },
    removidos: nRemovidos
  };
}

/**
 * Entrada na Lista MSPC do código (pedido do usuário, dez/2026), ou null:
 *   com Pedido: primeiro a chave Pedido + rastreio (numPedido + protocoloRastreio); sem ela, só o Pedido (numPedido);
 *   sem Pedido: só o rastreio (protocoloRastreio).
 * rastreios = código bipado + Autorização Postagem / Código convertido (Base_Dados) + Nº do Objeto (Base_Correios).
 * Devolve { em, cd, por } (por = como casou, para a dica da tela).
 */
function triagemPendencia_(triados, pedidos, rastreios) {
  const achar = function (mapa, chaves) {
    for (let k = 0; k < chaves.length; k++) if (mapa[chaves[k]]) return mapa[chaves[k]];
    return null;
  };
  const com = function (info, por) { return info ? { em: info.em, cd: info.cd, por: por } : null; };
  if (pedidos.length) {
    const chaves = [];
    pedidos.forEach(function (p) { rastreios.forEach(function (r) { chaves.push(p + '|' + r); }); });
    return com(achar(triados.porChave || {}, chaves), 'Pedido e rastreio') || com(achar(triados.porPedido, pedidos), 'Pedido');
  }
  return com(achar(triados.porObjeto, rastreios), 'Protocolo de rastreio');
}

// valores distintos, na ordem
function uniao_(lista) {
  return lista.filter(function (x, k, a) { return a.indexOf(x) === k; });
}

/* ---------- Leitura das bases ---------- */

/**
 * Posição das colunas de uma aba pelo título (cabeçalho em CONFIG.PLANILHA.LINHA_CABECALHO). campos = { chave: título }.
 * Devolve { aba, cab, total, idx: { chave: posição (0 = A) ou -1 } }. Coluna ausente vai para faltando ("Aba: coluna"),
 * exceto as de opcionais (vêm de cruzamentos que podem não ter rodado).
 */
function abrirAbaPendencias_(aba, nomeAba, campos, faltando, opcionais) {
  const idx = {};
  Object.keys(campos).forEach(function (k) { idx[k] = -1; });
  if (!aba) { faltando.push(nomeAba + ' (aba)'); return { aba: null, cab: 0, total: 0, idx: idx }; }
  const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
  const largura = aba.getLastColumn();
  const total = largura ? Math.max(0, aba.getLastRow() - cab) : 0;
  const cabecalho = largura ? aba.getRange(cab, 1, 1, largura).getValues()[0].map(normalizarTexto_) : [];
  Object.keys(campos).forEach(function (k) {
    idx[k] = cabecalho.indexOf(normalizarTexto_(campos[k]));
    if (idx[k] < 0 && !(opcionais || []).some(function (o) { return o === k; })) faltando.push(nomeAba + ': ' + campos[k]);
  });
  return { aba: aba, cab: cab, total: total, idx: idx };
}

// coluna inteira (colunas de código) ou null
function colunaInteiraPendencias_(info, campo) {
  if (!info.total || info.idx[campo] < 0) return null;
  return info.aba.getRange(info.cab + 1, info.idx[campo] + 1, info.total, 1).getValues();
}

/**
 * Valores das colunas de dados só nas linhas pedidas (posição 0 = primeira linha de dados): linhas próximas
 * (até JUNTAR_LINHAS) viram um trecho; se os trechos custarem mais que ler a coluna inteira, lê a coluna inteira.
 * Devolve { campo: { linha: valor } } (campo ausente na aba = null).
 */
function lerLinhasPendencias_(info, linhas, campos) {
  const out = {};
  const cols = campos.filter(function (k) { out[k] = null; return info.idx[k] >= 0; });
  if (!info.total || !cols.length) return out;
  const ordem = uniao_(linhas).sort(function (a, b) { return a - b; });
  cols.forEach(function (k) { out[k] = {}; });
  if (!ordem.length) return out;
  let trechos = [];
  ordem.forEach(function (r) {
    const t = trechos[trechos.length - 1];
    if (t && r - t.fim <= PENDENCIAS.JUNTAR_LINHAS) t.fim = r; else trechos.push({ ini: r, fim: r });
  });
  const custo = trechos.reduce(function (s, t) { return s + PENDENCIAS.CUSTO_LEITURA + t.fim - t.ini + 1; }, 0);
  if (custo >= PENDENCIAS.CUSTO_LEITURA + info.total) trechos = [{ ini: 0, fim: info.total - 1 }];
  cols.forEach(function (k) {
    const mapa = out[k];
    let j = 0;
    trechos.forEach(function (t) {
      const vals = info.aba.getRange(info.cab + 1 + t.ini, info.idx[k] + 1, t.fim - t.ini + 1, 1).getValues();
      while (j < ordem.length && ordem[j] < t.ini) j++;
      for (; j < ordem.length && ordem[j] <= t.fim; j++) mapa[ordem[j]] = vals[ordem[j] - t.ini][0];
    });
  });
  return out;
}

/* ---------- Triados (histórico de triagem da Lista MSPC) ---------- */

/**
 * Lê as linhas novas da coluna "Payload JSON" da aba Historico_Triados_JSON (outra planilha) e guarda os registros
 * novos na aba oculta Triados_MSPC. forcar = sem esperar CONFERIR_SEG (e erro sobe). Devolve a mensagem ('' se não
 * conferiu). Origem reescrita (menos linhas ou a última lida mudou): relê tudo (os já guardados ficam; registro
 * repetido não entra de novo). JSON dividido em várias células: as células são juntadas até formar um JSON válido; o
 * que ficar incompleto no fim é lido de novo na próxima conferência.
 */
function sincronizarTriados_(forcar, origem) {
  const T = PENDENCIAS.TRIADOS;
  const props = PropertiesService.getScriptProperties();
  const agora = Date.now();
  if (!forcar && agora - Number(props.getProperty(T.CONFERIDO_PROP) || 0) < T.CONFERIR_SEG * 1000) return '';
  const cache = CacheService.getScriptCache();
  if (cache.get(T.CACHE_SINC)) return forcar ? 'A conferência dos triados já está em andamento.' : '';
  cache.put(T.CACHE_SINC, '1', 120);
  props.setProperty(T.CONFERIDO_PROP, String(agora));
  try {
    const ext = SpreadsheetApp.openById(T.PLANILHA);
    const alvo = normalizarTexto_(T.ABA);
    const aba = ext.getSheetByName(T.ABA) || ext.getSheets().filter(function (a) { return normalizarTexto_(a.getName()) === alvo; })[0];
    if (!aba) throw new Error('aba "' + T.ABA + '" não encontrada na planilha de triagem');
    const largura = aba.getLastColumn();
    const cab = largura ? aba.getRange(1, 1, 1, largura).getValues()[0].map(normalizarTexto_) : [];
    const col = cab.indexOf(normalizarTexto_(T.COLUNA)) + 1;
    if (!col) throw new Error('coluna "' + T.COLUNA + '" não encontrada na aba ' + T.ABA);

    const ultima = aba.getLastRow();
    let ptr = Math.max(1, Number(props.getProperty(T.LINHA_PROP) || 1));
    let releu = false;
    if (ultima < ptr) { ptr = 1; releu = true; }
    else if (ptr > 1 && marcaTriados_(aba.getRange(ptr, col).getValue()) !== props.getProperty(T.MARCA_PROP)) { ptr = 1; releu = true; }
    if (ultima <= ptr) {
      const msg = 'Triados: nada novo em ' + T.ABA + '.';
      props.setProperty(T.ESTADO_PROP, JSON.stringify({ em: agora, ok: true, msg: msg }));
      return msg;
    }

    const valores = aba.getRange(ptr + 1, col, ultima - ptr, 1).getValues();
    const registros = [];
    let buffer = '', inicioBuffer = -1, invalidas = 0, lidaAte = ptr;
    valores.forEach(function (l, k) {
      const linha = ptr + 1 + k;
      const t = String(l[0] == null ? '' : l[0]).trim();
      if (!t) { if (!buffer) lidaAte = linha; return; }
      const tentativa = buffer ? buffer + t : t;
      let json = null;
      try { json = JSON.parse(tentativa); } catch (e) { json = null; }
      if (json === null && buffer) {
        // o que estava juntado não era um JSON dividido: a célula vale sozinha?
        try { json = JSON.parse(t); } catch (e) { json = null; }
        if (json !== null) { invalidas++; buffer = ''; inicioBuffer = -1; }
      }
      if (json !== null) {
        Array.prototype.push.apply(registros, registrosTriados_(json));
        buffer = ''; inicioBuffer = -1; lidaAte = linha;
      } else if (buffer || /^[\[{]/.test(t)) {
        if (!buffer) inicioBuffer = linha;
        buffer = tentativa;
        if (buffer.length > 5000000) { invalidas++; buffer = ''; inicioBuffer = -1; lidaAte = linha; }
      } else {
        invalidas++; lidaAte = linha;
      }
    });
    const gravados = gravarTriadosLocais_(registros);
    props.setProperty(T.LINHA_PROP, String(lidaAte));
    props.setProperty(T.MARCA_PROP, lidaAte > 1 ? marcaTriados_(aba.getRange(lidaAte, col).getValue()) : '');
    if (gravados.novos) props.setProperty(T.VERSAO_PROP, String(Date.now()));
    const msg = 'Triados: ' + gravados.novos + ' registro(s) novo(s) de ' + registros.length + ' lido(s) em ' + (ultima - ptr) +
      ' linha(s) de ' + T.ABA + (releu ? ' (origem reescrita: relida inteira)' : '') + '; ' + gravados.total + ' guardado(s) em ' + T.ABA_LOCAL + '.' +
      (invalidas ? ' ' + invalidas + ' célula(s) com JSON inválido ignorada(s).' : '') +
      (inicioBuffer >= 0 ? ' JSON incompleto a partir da linha ' + inicioBuffer + ': lido na próxima conferência.' : '');
    props.setProperty(T.ESTADO_PROP, JSON.stringify({ em: agora, ok: true, msg: msg }));
    console.log(msg + ' (' + (origem || '-') + ')');
    return msg;
  } catch (e) {
    const msg = 'Triados (Lista MSPC) não conferidos: ' + mensagemErro_(e);
    props.setProperty(T.ESTADO_PROP, JSON.stringify({ em: agora, ok: false, msg: msg }));
    console.warn(msg);
    if (forcar) throw new Error(msg);
    return msg;
  } finally {
    cache.remove(T.CACHE_SINC);
  }
}

// marca do conteúdo de uma célula (detecta a origem reescrita)
function marcaTriados_(v) {
  const t = String(v == null ? '' : v);
  let h = 5381;
  for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0;
  return t.length + ':' + h.toString(36);
}

// registros de um JSON da coluna: lista, objeto único ou objeto com uma lista dentro
function registrosTriados_(json) {
  if (Array.isArray(json)) return json.filter(function (x) { return x && typeof x === 'object' && !Array.isArray(x); });
  if (!json || typeof json !== 'object') return [];
  const chaves = Object.keys(json).map(normalizarTexto_);
  if (chaves.indexOf('numpedido') >= 0 || chaves.indexOf('protocolorastreio') >= 0) return [json];
  const valores = Object.keys(json).map(function (k) { return json[k]; });
  const lista = valores.filter(Array.isArray)[0];
  if (lista) return registrosTriados_(lista);
  return valores.filter(function (x) { return x && typeof x === 'object' && !Array.isArray(x); });
}

// acrescenta na aba Triados_MSPC os registros que ainda não estão (chave pedido|objeto|etiqueta). { novos, total }
function gravarTriadosLocais_(registros) {
  const T = PENDENCIAS.TRIADOS;
  const valor = function (r, nome) {
    const alvo = normalizarTexto_(nome);
    const k = Object.keys(r).filter(function (c) { return normalizarTexto_(c) === alvo; })[0];
    const v = k ? r[k] : '';
    return v == null ? '' : String(v).trim();
  };
  const linhas = registros.map(function (r) {
    return [valor(r, 'numPedido'), valor(r, 'protocoloRastreio'), valor(r, 'etiquetaProduto'), valor(r, 'dataEntradaRma'), valor(r, 'cdDestino')];
  }).filter(function (l) { return l[0] || l[1]; });
  const chave = function (l) { return [l[0], l[1], l[2]].map(normalizarCodigoRecebimento_).join('|'); };
  // processo de fundo: cede a vez às ações das pessoas (ocupada → erro, conferido de novo na próxima vez; dez/2026)
  return comTravaRegistro_(5000, function () {
    const aba = obterAbaPainel_(T.ABA_LOCAL, T.CABECALHO);
    const ultima = aba.getLastRow();
    const vistos = {};
    if (ultima > 1) aba.getRange(2, 1, ultima - 1, 3).getValues().forEach(function (l) { vistos[chave(l)] = true; });
    const novas = linhas.filter(function (l) { const k = chave(l); if (vistos[k]) return false; vistos[k] = true; return true; });
    if (novas.length) {
      const ini = Math.max(ultima, 1) + 1;
      garantirLinhas_(aba, ini + novas.length - 1);
      aba.getRange(ini, 1, novas.length, T.CABECALHO.length).setValues(novas.map(function (l) {
        return l.map(function (v) { return /^[=+@]/.test(v) ? "'" + v : v; });
      }));
    }
    return { novos: novas.length, total: Math.max(0, ultima - 1) + novas.length };
  }, 'Triados (Pendências)');
}

// { porPedido: { PEDIDO: { em, cd } }, porObjeto: { RASTREIO: … }, porChave: { 'PEDIDO|RASTREIO': … }, registros } da aba Triados_MSPC
function lerTriados_(ss) {
  const out = { porPedido: {}, porObjeto: {}, porChave: {}, registros: 0 };
  const aba = ss.getSheetByName(PENDENCIAS.TRIADOS.ABA_LOCAL);
  if (!aba || aba.getLastRow() < 2) return out;
  aba.getRange(2, 1, aba.getLastRow() - 1, PENDENCIAS.TRIADOS.CABECALHO.length).getValues().forEach(function (l) {
    out.registros++;
    const info = { em: String(l[3] || '').trim(), cd: String(l[4] || '').trim() };
    const p = normalizarCodigoRecebimento_(l[0]), o = normalizarCodigoRecebimento_(l[1]);
    if (p && !out.porPedido[p]) out.porPedido[p] = info;
    if (o && !out.porObjeto[o]) out.porObjeto[o] = info;
    if (p && o && !out.porChave[p + '|' + o]) out.porChave[p + '|' + o] = info;
  });
  return out;
}

// última conferência para a tela: { em: 'dd/MM HH:mm', ok, msg }
function estadoTriados_() {
  try {
    const e = JSON.parse(PropertiesService.getScriptProperties().getProperty(PENDENCIAS.TRIADOS.ESTADO_PROP) || 'null');
    if (!e) return null;
    return { em: Utilities.formatDate(new Date(e.em), Session.getScriptTimeZone(), 'dd/MM HH:mm'), ok: e.ok, msg: e.msg };
  } catch (err) {
    return null;
  }
}

// Manutenção do painel (manterPainelDados; a cada 1 h desde dez/2026): confere a origem dos triados
function manterTriados_() {
  sincronizarTriados_(false, 'manutenção');
}

// Editor / acionador opcional (ex.: a cada 15 min, no ritmo da origem)
function atualizarTriados() {
  return sincronizarTriados_(true, 'editor');
}

// Menu Correios › "Atualizar triados da Lista MSPC (Pendências)"
function menuAtualizarTriados() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  try {
    ss.toast(sincronizarTriados_(true, 'menu'), 'Correios', 15);
  } catch (e) {
    ss.toast(mensagemErro_(e), 'Correios – erro', 30);
  }
}

/* ---------- Remoção manual ---------- */

/**
 * Painel: tira (ou devolve) códigos da lista de pendentes à mão — produto enviado por um rastreio e recebido em outro
 * pedido/rastreio, que a triagem não pega. Entrada JSON { acao: 'remover'|'desfazer', itens: [{ codigo, pedido }],
 * comentario }. Aba oculta Pendencias_Manual (uma linha por código) + aba Eventos. Trava curta do registro (funciona
 * com o tracking rodando). Devolve JSON { ok, msg, manual: { CÓDIGO: { situacao, comentario, por, em } }, desfeitos }.
 */
function painelPendenciaManual(entrada) {
  const M = PENDENCIAS.MANUAL;
  const dados = typeof entrada === 'string' ? JSON.parse(entrada) : (entrada || {});
  const acao = dados.acao;
  if (!M.ACOES[acao]) throw new Error('Ação desconhecida: ' + acao);
  const vistos = {};
  const itens = (dados.itens || []).map(function (it) {
    it = typeof it === 'object' && it ? it : { codigo: it };
    return { codigo: normalizarCodigoRecebimento_(it.codigo), lido: String(it.codigo == null ? '' : it.codigo).trim(),
      pedido: String(it.pedido == null ? '' : it.pedido).trim() };
  }).filter(function (it) { if (!it.codigo || vistos[it.codigo]) return false; vistos[it.codigo] = true; return true; });
  if (!itens.length) throw new Error('Nenhum código informado.');
  if (itens.length > M.MAX) throw new Error('Máximo de ' + M.MAX + ' códigos por vez.');
  const comentario = String(dados.comentario == null ? '' : dados.comentario).replace(/\s+/g, ' ').trim().slice(0, M.MAX_COMENTARIO);
  const usuario = usuarioAtual_();

  return comTravaRegistro_(15000, function () {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const quando = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'dd/MM/yyyy HH:mm');
    const est = lerManualPendencias_(ss, true);
    const resultado = { manual: {}, desfeitos: [], jaEstavam: 0 };
    const eventos = [];
    itens.forEach(function (it) {
      if (acao === 'remover') {
        if (est.mapa[it.codigo]) resultado.jaEstavam++;
        const reg = { lido: it.lido, pedido: it.pedido, situacao: M.SITUACAO, comentario: comentario, por: usuario, em: quando };
        est.mapa[it.codigo] = reg;
        resultado.manual[it.codigo] = publicoManualPendencia_(reg);
      } else {
        if (!est.mapa[it.codigo]) return;
        delete est.mapa[it.codigo];
        resultado.desfeitos.push(it.codigo);
      }
      eventos.push(['', it.pedido, M.ACOES[acao], usuario, 'painel',
        'Código bipado: ' + (it.lido || it.codigo) + (comentario && acao === 'remover' ? ' · ' + comentario : '')]);
    });
    if (eventos.length) {
      gravarManualPendencias_(est.aba, est.mapa);
      registrarEventos_(eventos);
      PropertiesService.getScriptProperties().setProperty(M.VERSAO_PROP, String(Date.now()));
    }
    const n = acao === 'remover' ? Object.keys(resultado.manual).length : resultado.desfeitos.length;
    resultado.ok = true;
    resultado.msg = acao === 'remover'
      ? n + ' código(s) removido(s) da pendência em ' + quando + '.'
      : n ? 'Remoção desfeita: ' + n + ' código(s) de volta às pendências.' : 'Nada a desfazer (o código já estava nas pendências).';
    return JSON.stringify(resultado);
  }, acao === 'remover' ? 'Remover da pendência' : 'Desfazer remoção da pendência');
}

function publicoManualPendencia_(m) {
  return { situacao: m.situacao, comentario: m.comentario, por: m.por, em: m.em };
}

// { aba (só com criar), mapa: { CÓDIGO: { lido, pedido, situacao, comentario, por, em } } } da aba Pendencias_Manual
function lerManualPendencias_(ss, criar) {
  const M = PENDENCIAS.MANUAL;
  const aba = criar ? obterAbaPainel_(M.ABA, M.CABECALHO) : ss.getSheetByName(M.ABA);
  const mapa = {};
  if (aba && aba.getLastRow() > 1) {
    const fuso = ss.getSpreadsheetTimeZone();
    aba.getRange(2, 1, aba.getLastRow() - 1, M.CABECALHO.length).getValues().forEach(function (r) {
      const cod = normalizarCodigoRecebimento_(r[0]);
      if (!cod) return;
      const em = Object.prototype.toString.call(r[6]) === '[object Date]' ? Utilities.formatDate(r[6], fuso, 'dd/MM/yyyy HH:mm') : String(r[6] || '');
      mapa[cod] = { lido: String(r[1] || ''), pedido: String(r[2] || ''), situacao: String(r[3] || M.SITUACAO),
        comentario: String(r[4] || ''), por: String(r[5] || ''), em: em };
    });
  }
  return { aba: aba, mapa: mapa };
}

// regrava a aba inteira (aba em texto puro; textos com = + @ no início vão com ')
function gravarManualPendencias_(aba, mapa) {
  const largura = PENDENCIAS.MANUAL.CABECALHO.length;
  const txt = function (v) { v = String(v == null ? '' : v); return /^[=+@]/.test(v) ? "'" + v : v; };
  const linhas = Object.keys(mapa).map(function (k) {
    const m = mapa[k];
    return [k, m.lido, m.pedido, m.situacao, m.comentario, m.por, m.em].map(txt);
  });
  const antes = Math.max(aba.getLastRow() - 1, 0);
  if (linhas.length) {
    garantirLinhas_(aba, linhas.length + 1);
    aba.getRange(2, 1, linhas.length, largura).setValues(linhas);
  }
  if (antes > linhas.length) aba.getRange(linhas.length + 2, 1, antes - linhas.length, largura).clearContent();
}

/* ---------- Cache (gzip/base64 em pedaços) ---------- */

// prefixo '' = saída (JSON da tela); 'E' = estado
function gravarCachePedacosPendencias_(prefixo, texto, meta) {
  try {
    const b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(texto, 'application/json')).getBytes());
    const pedacos = {};
    let n = 0;
    for (let i = 0; i < b64.length; i += PENDENCIAS.PEDACO) pedacos[PENDENCIAS.CACHE + prefixo + 'P' + (n++)] = b64.slice(i, i + PENDENCIAS.PEDACO);
    meta.pedacos = n;
    pedacos[PENDENCIAS.CACHE + prefixo + 'META'] = JSON.stringify(meta);
    CacheService.getScriptCache().putAll(pedacos, PENDENCIAS.CACHE_SEG);
  } catch (e) {
    console.warn('Pendências: cache não gravado (' + mensagemErro_(e) + ').');
  }
}

function lerCachePendencias_(prefixo) {
  try {
    const cache = CacheService.getScriptCache();
    const bruto = cache.get(PENDENCIAS.CACHE + prefixo + 'META');
    if (!bruto) return null;
    const meta = JSON.parse(bruto);
    const chaves = [];
    for (let k = 0; k < meta.pedacos; k++) chaves.push(PENDENCIAS.CACHE + prefixo + 'P' + k);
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

function gravarSaidaPendencias_(dados, assinatura) {
  const texto = JSON.stringify(dados);
  const meta = { em: Date.now(), assinatura: assinatura, pedacos: 0, codigos: dados.linhas.length };
  gravarCachePedacosPendencias_('', texto, meta);
  return { meta: meta, texto: texto };
}

function gravarEstadoPendencias_(estado) {
  gravarCachePedacosPendencias_('E', JSON.stringify(estado), { em: estado.em });
}

function lerEstadoPendencias_() {
  const c = lerCachePendencias_('E');
  if (!c) return null;
  try { return JSON.parse(c.texto); } catch (e) { return null; }
}
