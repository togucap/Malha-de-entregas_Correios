/**
 * Recebimento (caixa IN do painel, dez/2026): o operador bipa o código do objeto (leitor de código de barras ou
 * digitação + Enter) e o painel confere nas bases (RECEBIMENTO.FONTES): a Base_Dados, por "Autorização Postagem"
 * ou "Código convertido", e a Base_Correios (dez/2026), pelo "Nº do Objeto" (traz só a "Classificação").
 *
 * Conferido = recebido (dez/2026): código bipado e encontrado sai do tracking (codigosRecebidos_, usado por
 * gs/Planilha e gs/StatusExecucoes), qualquer que seja o Status tracking. Vale para as linhas da Base_Dados com o
 * código na Autorização Postagem ou no Código convertido e, pelo Nº do Objeto da Base_Correios, para as linhas
 * com a mesma autorização (Nº Autorização = Autorização Postagem).
 *
 * Velocidade (v2, dez/2026): procurar na planilha a cada leitura levava ~10 s com 71 mil linhas. Agora o servidor
 * monta um **índice** das bases (só as colunas usadas, comprimido) na aba oculta **Recebimento_Indice**, o navegador
 * baixa uma vez (guarda no IndexedDB) e confere na hora, sem ir ao servidor. A gravação na aba Recebimento vai em
 * segundo plano, em lotes (painelRecebimentoRegistrar). Código que não está no índice (ex.: protocolo importado
 * depois da geração) é conferido na planilha pelo caminho antigo (painelRecebimentoBipar), que também grava.
 *
 * Índice: regerado quando a base muda (importação, cruzamentos, tracking, edição → marca pendente) por quem estiver
 * com a tela aberta (painelRecebimentoRegerarIndice) ou pela manutenção do painel (manterPainelDados, a cada 30 min), só se a tela
 * foi usada nas últimas horas (cota de execução).
 *
 * Cada bipagem vira uma linha na aba **Recebimento** (criada sozinha; visível, é o registro do dia):
 *   Data/Hora, Código bipado, Encontrado (Sim/Não), Campo, Protocolo, Pedido, Parceiro_Nome, Cliente Prime,
 *   Status tracking, Observação, Por, Base, Classificação (as duas últimas desde dez/2026; aba antiga ganha as colunas).
 * A Base_Dados não é alterada. A gravação usa a trava curta do documento (comTravaRegistro_): funciona com o tracking,
 * a importação ou os cruzamentos rodando.
 *
 * JSON do dia: "Recebimento_AAAA-MM-DD" na pasta RECEBIMENTO.PASTA_JSON (a do Payload_Tracking), sobrescrito a cada
 * geração (botão da tela, menu Correios › "Gerar JSON do recebimento (hoje)" ou acionador em gerarJsonRecebimentoHoje).
 */

const RECEBIMENTO = {
  ABA: 'Recebimento',
  COLUNAS: ['Data/Hora', 'Código bipado', 'Encontrado', 'Campo', 'Protocolo', 'Pedido', 'Parceiro_Nome', 'Cliente Prime',
    'Status tracking', 'Observação', 'Por', 'Base', 'Classificação'],
  /**
   * Bases conferidas, nesta ordem. aba vazia = a aba base (CONFIG.PLANILHA.ABA). busca = colunas com os códigos
   * (célula com vários códigos separados por espaço, vírgula, ponto e vírgula, / ou | vale por qualquer um).
   * campos = colunas trazidas (protocolo, pedido, parceiro, prime, status, classificacao; ausente = não tem).
   * Nova base: acrescentar um item (cabeçalho na linha CONFIG.PLANILHA.LINHA_CABECALHO); o índice é refeito sozinho
   * em até 24 h (ou regerarIndiceRecebimento() no editor). Aba achada sem diferenciar acento/maiúsculas.
   */
  FONTES: [
    { id: 'base', nome: 'Base_Dados', aba: '', busca: ['Autorização Postagem', 'Código convertido'],
      campos: { protocolo: 'Protocolo', pedido: 'Pedido', parceiro: 'Parceiro_Nome', prime: 'Cliente Prime', status: 'Status tracking' } },
    // dez/2026: objetos dos Correios (Consolidado_Correios); não passa pelo tracking, só informa a Classificação
    { id: 'correios', nome: 'Base_Correios', aba: 'Base_Correios', busca: ['Nº do Objeto'],
      campos: { classificacao: 'Classificação' },
      autorizacao: 'Nº Autorização' } // liga o objeto à linha da Base_Dados (Autorização Postagem) para o tracking pular
  ],
  CAMPOS: ['protocolo', 'pedido', 'parceiro', 'prime', 'status', 'classificacao'],
  PASTA_JSON: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe', // mesma pasta do Payload_Tracking
  PREFIXO_JSON: 'Recebimento_',
  VERSAO_JSON: 2, // 2 = campos base e classificacao (dez/2026)
  MIN_CODIGO: 6,
  MAX_CODIGO: 60,
  MAX_CANDIDATAS: 50,  // o localizador achou mais que isso (trecho comum): confere a coluna inteira
  BLOCO_LEITURA: 2000, // linhas lidas de cada vez (de baixo para cima) ao procurar as bipagens do dia
  MAX_LOTE: 200,       // bipagens por chamada de painelRecebimentoRegistrar
  MARCA_GRAVADO_S: 6 * 60 * 60 // bipagem gravada fica marcada no cache (reenvio do mesmo lote não duplica)
};

// Índice das bases para a conferência no navegador (formato de aba/cache igual ao do Painel_JSON: lerJsonPainel_)
const RECEBIMENTO_INDICE = {
  ABA_JSON: 'Recebimento_Indice',
  CACHE: 'RECEB_INDICE_',
  VERSAO_PROP: 'RECEB_INDICE_VERSAO',     // = Date.now() da geração
  PENDENTE_PROP: 'RECEB_INDICE_PENDENTE', // base mudou depois da geração: 'U…' urgente (protocolos novos), 'N…' normal (status)
  USO_PROP: 'RECEB_INDICE_USO',           // última vez que a tela pediu o índice (a manutenção só regera se foi usada há pouco)
  GERANDO: 'RECEB_INDICE_GERANDO',        // chave no CacheService enquanto alguém gera (evita duas gerações juntas)
  PEDACO: 45000,
  FORMATO: 2,         // 2 = Base_Correios + coluna classificacao (dez/2026); índice de formato antigo é refeito
  FORMATO_PROP: 'RECEB_INDICE_FORMATO',
  REGERAR_MIN: 15,    // pendente "normal" (status do tracking): regera quando o índice tiver essa idade
  MAX_IDADE_H: 24,    // sem pendência: regera depois disso mesmo assim
  USO_HORAS: 8        // manutenção de 30 min só regera se a tela foi usada nas últimas N horas
};

/* ---------- Navegador: índice ---------- */

/** Índice para o navegador: { tipo: 'nada'|'completo', versao, meta, dados (gzip base64), regerar }. */
function painelRecebimentoIndice(versaoCliente) {
  return comNovaTentativa_(function () {
    const props = PropertiesService.getScriptProperties();
    let versao = props.getProperty(RECEBIMENTO_INDICE.VERSAO_PROP);
    if (!versao) {
      gerarIndiceRecebimentoComTrava_('primeiro acesso');
      versao = props.getProperty(RECEBIMENTO_INDICE.VERSAO_PROP);
      if (!versao) throw new Error('O índice da base está sendo preparado. Tente de novo em instantes.');
    }
    marcarUsoIndiceRecebimento_(props);
    const regerar = indiceRecebimentoPrecisaRegerar_(props, versao);
    if (String(versaoCliente || '') === versao) return JSON.stringify({ tipo: 'nada', versao: versao, regerar: regerar });
    const snap = lerJsonPainel_(versao, RECEBIMENTO_INDICE);
    return JSON.stringify({ tipo: 'completo', versao: versao, meta: snap.meta, dados: snap.dados, regerar: regerar });
  });
}

/** Navegador sem DecompressionStream: o JSON do índice já aberto. */
function painelRecebimentoIndiceTexto() {
  return comNovaTentativa_(function () {
    const versao = PropertiesService.getScriptProperties().getProperty(RECEBIMENTO_INDICE.VERSAO_PROP);
    if (!versao) throw new Error('O índice da base ainda não foi gerado.');
    const snap = lerJsonPainel_(versao, RECEBIMENTO_INDICE);
    const texto = Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(snap.dados), 'application/x-gzip')).getDataAsString('UTF-8');
    return JSON.stringify({ versao: versao, meta: snap.meta, texto: texto });
  });
}

/** A tela viu o índice desatualizado: regera agora (quem chamou segue trabalhando com o atual). */
function painelRecebimentoRegerarIndice() {
  const props = PropertiesService.getScriptProperties();
  const versao = props.getProperty(RECEBIMENTO_INDICE.VERSAO_PROP);
  if (versao && !indiceRecebimentoPrecisaRegerar_(props, versao)) return 'Índice já atualizado.';
  return gerarIndiceRecebimentoComTrava_('tela');
}

/* ---------- Navegador: bipagens ---------- */

/**
 * Bipagens conferidas no navegador pelo índice: só grava (em lote). lista = JSON [{ id, ms, codigo, encontrado,
 * campo, protocolo, pedido, parceiro, prime, status, observacao, base, classificacao }]. Devolve { ok, ids }.
 */
function painelRecebimentoRegistrar(lista) {
  const itens = JSON.parse(String(lista || '[]'));
  if (!Array.isArray(itens) || !itens.length) return JSON.stringify({ ok: true, ids: [] });
  if (itens.length > RECEBIMENTO.MAX_LOTE) throw new Error('Lote grande demais (' + itens.length + ').');
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const agora = Date.now();
  const por = usuarioAtual_();
  const txt = function (v) { return textoSeguroRecebimento_(v); };
  const linhas = itens.map(function (b) {
    const ms = Number(b.ms);
    const quando = new Date(isFinite(ms) && Math.abs(ms - agora) < 15 * 60000 ? ms : agora); // relógio do navegador muito errado: hora do servidor
    return [quando, txt(String(b.codigo || '').replace(/\s+/g, '').toUpperCase()), b.encontrado ? 'Sim' : 'Não', txt(b.campo),
      txt(b.protocolo), txt(b.pedido), txt(b.parceiro), b.encontrado ? (b.prime ? 'Sim' : 'Não') : '', txt(b.status), txt(b.observacao), por,
      txt(b.base), txt(b.classificacao)];
  });
  // Lote reenviado (dez/2026): o navegador tenta de novo depois de 90 s sem resposta, mas a primeira chamada pode ter
  // gravado (planilha lenta). Cada bipagem gravada fica marcada no cache por 6 h e não é gravada de novo.
  const marcas = itens.map(function (b) { return marcaGravacaoRecebimento_(b); });
  return comTravaRegistro_(20000, function () {
    const cache = CacheService.getScriptCache();
    let ja = {};
    try { ja = cache.getAll(marcas) || {}; } catch (e) { ja = {}; }
    const novas = linhas.filter(function (l, i) { return !ja[marcas[i]]; });
    anexarRecebimento_(obterAbaRecebimento_(ss), novas);
    const gravadas = {};
    marcas.forEach(function (m, i) { if (!ja[m]) gravadas[m] = '1'; });
    try { if (novas.length) cache.putAll(gravadas, RECEBIMENTO.MARCA_GRAVADO_S); } catch (e) { /* sem a marca: só um reenvio poderia duplicar */ }
    return JSON.stringify({ ok: true, ids: itens.map(function (b) { return b.id; }), repetidas: linhas.length - novas.length });
  }, 'Gravação das bipagens (Recebimento)');
}

// Identifica uma bipagem do navegador (id da sessão da tela + hora da leitura + código): chave do cache (até 250 caracteres)
function marcaGravacaoRecebimento_(b) {
  return ('RECEB_GRAV_' + String(b.ms || '') + '_' + String(b.id || '') + '_' + String(b.codigo || '').replace(/\s+/g, '')).slice(0, 240);
}

/**
 * Conferência na planilha (sem índice, ou código fora do índice): procura nas bases, registra e devolve o resultado.
 * foraDoIndice = o navegador tinha índice e não achou: se achar aqui, o índice está atrasado (marca urgente).
 */
function painelRecebimentoBipar(codigo, foraDoIndice) {
  const bruto = String(codigo == null ? '' : codigo).trim();
  const cod = normalizarCodigoRecebimento_(bruto);             // comparado (sem zeros à esquerda)
  const lido = bruto.replace(/\s+/g, '').toUpperCase();         // gravado como foi bipado
  if (!cod) return JSON.stringify({ ok: false, msg: 'Código vazio.' });
  if (cod.length < RECEBIMENTO.MIN_CODIGO) return JSON.stringify({ ok: false, msg: 'Código curto demais (' + cod + '). Bipe a etiqueta inteira.' });
  if (cod.length > RECEBIMENTO.MAX_CODIGO) return JSON.stringify({ ok: false, msg: 'Código longo demais (' + cod.length + ' caracteres).' });

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const fuso = ss.getSpreadsheetTimeZone();
  const achados = procurarRecebimento_(cod, fuso); // leitura, sem trava
  if (foraDoIndice && achados.itens.length) marcarIndiceRecebimentoPendente_(true);
  const agora = new Date();
  const por = usuarioAtual_();

  return comTravaRegistro_(20000, function () {
    const abaR = obterAbaRecebimento_(ss);
    const anterior = bipagemAnteriorHoje_(abaR, cod, agora, fuso);
    const itens = achados.itens;
    const p = itens[0] || null;
    const obs = [];
    if (anterior) obs.push('Repetido: já bipado hoje às ' + anterior.hora + (anterior.encontrado ? '' : ' (não encontrado)'));
    const comProtocolo = itens.filter(function (i) { return i.protocolo; });
    if (comProtocolo.length > 1) obs.push(comProtocolo.length + ' protocolos com este código: ' + comProtocolo.map(function (i) { return i.protocolo; }).join(', '));
    // vários protocolos: parceiros distintos juntos e Prime se algum for; achado em mais de uma base: as bases juntas
    const distintos = function (campo) {
      return itens.map(function (i) { return i[campo]; }).filter(function (x, k, a) { return x && a.indexOf(x) === k; }).join(', ');
    };
    const prime = itens.some(function (i) { return i.prime; });
    const d = comProtocolo[0] || p; // protocolo/pedido/status: da linha da Base_Dados, se houver
    const linha = [agora, lido, p ? 'Sim' : 'Não', p ? p.campo : '', d ? d.protocolo : '', d ? d.pedido : '', distintos('parceiro'),
      p ? (prime ? 'Sim' : 'Não') : '', d ? d.status : '', obs.join(' · '), por, distintos('fonte'), distintos('classificacao')];
    anexarRecebimento_(abaR, [linha]);
    return JSON.stringify({
      ok: true, codigo: lido, encontrado: !!p, itens: itens, repetido: anterior,
      registro: registroRecebimentoParaTela_(linha, fuso), faltando: achados.faltando
    });
  }, 'Bipagem conferida na planilha (Recebimento)');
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

// No editor: gera o índice agora (mostra o tamanho no registro)
function regerarIndiceRecebimento() {
  const msg = gerarIndiceRecebimentoComTrava_('editor');
  console.log(msg);
  return msg;
}

/* ---------- Índice ---------- */

// Base mudou: o índice fica pendente (só se a tela já foi usada). urgente = protocolos novos/códigos (importação, cruzamentos)
function marcarIndiceRecebimentoPendente_(urgente) {
  try {
    const props = PropertiesService.getScriptProperties();
    if (!props.getProperty(RECEBIMENTO_INDICE.VERSAO_PROP)) return;
    const atual = props.getProperty(RECEBIMENTO_INDICE.PENDENTE_PROP) || '';
    if (atual.charAt(0) === 'U' || (atual && !urgente)) return; // já marcado (guarda a marca mais antiga)
    props.setProperty(RECEBIMENTO_INDICE.PENDENTE_PROP, (urgente ? 'U' : 'N') + Date.now());
  } catch (e) {
    console.warn('Índice do recebimento não marcado como pendente: ' + mensagemErro_(e));
  }
}

function indiceRecebimentoPrecisaRegerar_(props, versao) {
  // índice de formato antigo (ex.: sem a Base_Correios): refaz já
  if (Number(props.getProperty(RECEBIMENTO_INDICE.FORMATO_PROP) || 1) < RECEBIMENTO_INDICE.FORMATO) return true;
  const idadeMin = (Date.now() - Number(versao || 0)) / 60000;
  const pendente = props.getProperty(RECEBIMENTO_INDICE.PENDENTE_PROP) || '';
  if (idadeMin >= RECEBIMENTO_INDICE.MAX_IDADE_H * 60) return true;
  if (!pendente) return false;
  return pendente.charAt(0) === 'U' || idadeMin >= RECEBIMENTO_INDICE.REGERAR_MIN;
}

function marcarUsoIndiceRecebimento_(props) {
  const ultimo = Number(props.getProperty(RECEBIMENTO_INDICE.USO_PROP) || 0);
  if (Date.now() - ultimo > 5 * 60000) props.setProperty(RECEBIMENTO_INDICE.USO_PROP, String(Date.now()));
}

// Chamado pela manutenção do painel (manterPainelDados; no máximo a cada 30 min): regera se pendente e a tela foi usada há pouco
function manterIndiceRecebimento_() {
  const props = PropertiesService.getScriptProperties();
  const versao = props.getProperty(RECEBIMENTO_INDICE.VERSAO_PROP);
  if (!versao) return;
  const uso = Number(props.getProperty(RECEBIMENTO_INDICE.USO_PROP) || 0);
  if (Date.now() - uso > RECEBIMENTO_INDICE.USO_HORAS * 3600000) return;
  if (!indiceRecebimentoPrecisaRegerar_(props, versao)) return;
  console.log(gerarIndiceRecebimentoComTrava_('manutenção'));
}

/**
 * Gera o índice sem a trava do script (o tracking a segura por minutos; o índice só lê a base). Duas gerações juntas
 * são evitadas por uma marca no CacheService.
 */
function gerarIndiceRecebimentoComTrava_(motivo) {
  const cache = CacheService.getScriptCache();
  if (cache.get(RECEBIMENTO_INDICE.GERANDO)) return 'O índice já está sendo gerado por outra execução.';
  cache.put(RECEBIMENTO_INDICE.GERANDO, '1', 180);
  try {
    return gerarIndiceRecebimento_(motivo);
  } finally {
    cache.remove(RECEBIMENTO_INDICE.GERANDO);
  }
}

function gerarIndiceRecebimento_(motivo) {
  const inicio = Date.now();
  const props = PropertiesService.getScriptProperties();
  const pendenteAntes = props.getProperty(RECEBIMENTO_INDICE.PENDENTE_PROP) || '';
  const dados = montarIndiceRecebimento_();
  const texto = JSON.stringify(dados);
  const b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(texto, 'application/json')).getBytes());
  const pedacos = [];
  for (let i = 0; i < b64.length; i += RECEBIMENTO_INDICE.PEDACO) pedacos.push(b64.slice(i, i + RECEBIMENTO_INDICE.PEDACO));
  const versao = String(Date.now());
  const meta = { versao: versao, geradoEm: dados.geradoEm, pedacos: pedacos.length, tamanho: b64.length, bytesJson: texto.length,
    linhas: dados.n, codigos: dados.codigos, faltando: dados.faltando, motivo: motivo || '' };

  // bloco novo por cima e só depois limpa o que sobrou (quem lê no meio vê o antigo ou o novo)
  const aba = obterAbaPainel_(RECEBIMENTO_INDICE.ABA_JSON, null);
  const bloco = [[JSON.stringify(meta)]].concat(pedacos.map(function (p) { return ['P' + p]; }));
  garantirLinhas_(aba, bloco.length);
  aba.getRange(1, 1, bloco.length, 1).setValues(bloco);
  if (aba.getLastRow() > bloco.length) aba.getRange(bloco.length + 1, 1, aba.getLastRow() - bloco.length, 1).clearContent();
  guardarJsonNoCache_(meta, pedacos, RECEBIMENTO_INDICE);

  props.setProperty(RECEBIMENTO_INDICE.VERSAO_PROP, versao);
  props.setProperty(RECEBIMENTO_INDICE.FORMATO_PROP, String(RECEBIMENTO_INDICE.FORMATO));
  // pendência marcada durante a geração continua valendo
  if ((props.getProperty(RECEBIMENTO_INDICE.PENDENTE_PROP) || '') === pendenteAntes) props.deleteProperty(RECEBIMENTO_INDICE.PENDENTE_PROP);
  marcarUsoIndiceRecebimento_(props);

  return 'Índice do recebimento gerado (' + (motivo || '-') + '): ' + dados.n + ' linha(s), ' + dados.codigos + ' código(s), ' +
    Math.round(b64.length / 1024) + ' KB em ' + pedacos.length + ' célula(s), em ' + ((Date.now() - inicio) / 1000).toFixed(1) + ' s.' +
    (dados.faltando.length ? ' Faltando: ' + dados.faltando.join(', ') + '.' : '');
}

/**
 * Índice em colunas (comprime melhor): uma posição por linha das bases que tem algum código.
 * { formato, geradoEm, fontes: [{ id, nome, busca }], n, codigos, dic: { parceiro, status, classificacao },
 *   colunas: { fonte, protocolo, pedido, parceiro (nº no dic), prime (1/0), status (nº no dic), classificacao (nº no dic),
 *     codigos: [[por coluna de busca]] },
 *   faltando }
 * Códigos já normalizados (normalizarCodigoRecebimento_), vários na mesma célula separados por espaço.
 * Protocolo/pedido só com dígitos (sem zero à esquerda) vão como número.
 */
function montarIndiceRecebimento_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const fuso = ss.getSpreadsheetTimeZone();
  const maxBusca = Math.max.apply(null, RECEBIMENTO.FONTES.map(function (f) { return f.busca.length; }));
  const c = { fonte: [], protocolo: [], pedido: [], parceiro: [], prime: [], status: [], classificacao: [], codigos: [] };
  for (let k = 0; k < maxBusca; k++) c.codigos.push([]);
  const dic = { parceiro: [''], status: [''], classificacao: [''] };
  const pos = { parceiro: { '': 0 }, status: { '': 0 }, classificacao: { '': 0 } };
  const noDic = function (tipo, v) {
    if (!Object.prototype.hasOwnProperty.call(pos[tipo], v)) { pos[tipo][v] = dic[tipo].length; dic[tipo].push(v); }
    return pos[tipo][v];
  };
  const compacto = function (s) { return /^[1-9]\d{0,14}$/.test(s) ? Number(s) : s; };
  const faltando = [];
  let codigos = 0;

  RECEBIMENTO.FONTES.forEach(function (f, fi) {
    const aba = abaFonteRecebimento_(ss, f);
    if (!aba) { faltando.push(f.nome + ' (aba)'); return; }
    const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
    const largura = aba.getLastColumn();
    const total = Math.max(0, aba.getLastRow() - cab);
    if (!largura || !total) return;
    const cabecalho = aba.getRange(cab, 1, 1, largura).getValues()[0].map(normalizarTexto_);
    // lê só as colunas usadas, uma por vez (a base tem muitas outras)
    const coluna = function (nome) {
      const i = nome ? cabecalho.indexOf(normalizarTexto_(nome)) : -1;
      if (i < 0) { if (nome) faltando.push(f.nome + ': ' + nome); return null; }
      return aba.getRange(cab + 1, i + 1, total, 1).getValues();
    };
    const busca = f.busca.map(coluna);
    const campos = {};
    RECEBIMENTO.CAMPOS.forEach(function (k) { campos[k] = coluna(f.campos[k]); });
    const v = function (col, r) { return col ? String(valorParaTela_(col[r][0], fuso, false)).trim() : ''; };

    for (let r = 0; r < total; r++) {
      const cods = busca.map(function (col) { return col ? codigosDaCelulaRecebimento_(col[r][0]) : []; });
      if (!cods.some(function (l) { return l.length; })) continue;
      c.fonte.push(fi);
      c.protocolo.push(compacto(v(campos.protocolo, r)));
      c.pedido.push(compacto(v(campos.pedido, r)));
      c.parceiro.push(noDic('parceiro', v(campos.parceiro, r)));
      c.prime.push(normalizarTexto_(v(campos.prime, r)) === 'sim' ? 1 : 0);
      c.status.push(noDic('status', v(campos.status, r)));
      c.classificacao.push(noDic('classificacao', v(campos.classificacao, r)));
      for (let k = 0; k < maxBusca; k++) {
        const l = cods[k] || [];
        codigos += l.length;
        c.codigos[k].push(l.join(' '));
      }
    }
  });

  return {
    formato: RECEBIMENTO_INDICE.FORMATO,
    geradoEm: Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm'),
    fontes: RECEBIMENTO.FONTES.map(function (f) { return { id: f.id, nome: f.nome, busca: f.busca }; }),
    n: c.fonte.length, codigos: codigos, dic: dic, colunas: c, faltando: faltando
  };
}

// Aba de uma fonte: vazia = a aba base; senão pelo nome, sem diferenciar acento/maiúsculas
function abaFonteRecebimento_(ss, f) {
  if (!f.aba) return obterAba_();
  const alvo = normalizarTexto_(f.aba);
  return ss.getSheetByName(f.aba) || ss.getSheets().filter(function (a) { return normalizarTexto_(a.getName()) === alvo; })[0] || null;
}

/* ---------- Busca na planilha (sem índice) ---------- */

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

// Procura o código em todas as fontes. Devolve { itens, faltando }.
function procurarRecebimento_(cod, fuso) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const out = { itens: [], faltando: [] };
  RECEBIMENTO.FONTES.forEach(function (f) {
    const aba = abaFonteRecebimento_(ss, f);
    if (!aba) { out.faltando.push(f.nome + ' (aba)'); return; }
    const r = procurarNaFonteRecebimento_(aba, f, cod, fuso);
    out.itens = out.itens.concat(r.itens);
    out.faltando = out.faltando.concat(r.faltando);
  });
  return out;
}

/**
 * Procura o código nas colunas de busca de uma fonte. Primeiro pelo localizador do Sheets (rápido); se ele não achar,
 * confere a coluna inteira (número guardado sem zeros, formato diferente…). Devolve { itens, faltando }.
 */
function procurarNaFonteRecebimento_(aba, fonte, cod, fuso) {
  const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
  const largura = aba.getLastColumn();
  const total = Math.max(0, aba.getLastRow() - cab);
  const cabecalho = largura ? aba.getRange(cab, 1, 1, largura).getValues()[0].map(normalizarTexto_) : [];
  const indice = function (nome) { return nome ? cabecalho.indexOf(normalizarTexto_(nome)) : -1; };
  const busca = fonte.busca.map(function (nome) { return { nome: nome, i: indice(nome) }; });
  const faltando = busca.filter(function (b) { return b.i < 0; }).map(function (b) { return fonte.nome + ': ' + b.nome; })
    .concat(['parceiro', 'prime', 'classificacao'].filter(function (k) { return fonte.campos[k] && indice(fonte.campos[k]) < 0; })
      .map(function (k) { return fonte.nome + ': ' + fonte.campos[k]; }));
  if (!total) return { itens: [], faltando: faltando };

  const linhas = {}; // linha da planilha -> nome da coluna em que bateu (a primeira da lista)
  const conferidas = {};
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
    if (!candidatas || candidatas.length > RECEBIMENTO.MAX_CANDIDATAS) { conferirColuna(b); return; }
    candidatas.forEach(function (r) {
      if (!(r in linhas) && codigosDaCelulaRecebimento_(aba.getRange(r, b.i + 1).getValue()).indexOf(cod) >= 0) linhas[r] = b.nome;
    });
  });
  // nada achado: confere as colunas inteiras (o localizador compara o texto exibido; número sem os zeros à esquerda…)
  if (!Object.keys(linhas).length) busca.forEach(function (b) { if (b.i >= 0 && !conferidas[b.i]) conferirColuna(b); });

  const itens = Object.keys(linhas).map(Number).sort(function (a, b) { return a - b; }).map(function (n) {
    const r = aba.getRange(n, 1, 1, largura).getValues()[0];
    const v = function (k) { const i = indice(fonte.campos[k]); return i < 0 ? '' : String(valorParaTela_(r[i], fuso, false)).trim(); };
    return {
      fonte: fonte.nome, fonteId: fonte.id, linha: n, campo: linhas[n], protocolo: v('protocolo'), pedido: v('pedido'),
      parceiro: v('parceiro'), prime: normalizarTexto_(v('prime')) === 'sim', status: v('status'), classificacao: v('classificacao')
    };
  });
  return { itens: itens, faltando: faltando };
}

/* ---------- Aba Recebimento ---------- */

function obterAbaRecebimento_(ss, soLer) {
  let aba = ss.getSheetByName(RECEBIMENTO.ABA);
  if (aba && !soLer) garantirColunasRecebimento_(aba);
  if (aba || soLer) return aba;
  aba = ss.insertSheet(RECEBIMENTO.ABA);
  aba.getRange(1, 1, 1, RECEBIMENTO.COLUNAS.length).setValues([RECEBIMENTO.COLUNAS]).setFontWeight('bold');
  aba.setFrozenRows(1);
  // códigos e protocolos como texto (todos os dígitos, sem notação científica); cada bipagem também formata as suas linhas
  if (aba.getMaxRows() > 1) aba.getRange(2, 2, aba.getMaxRows() - 1, 8).setNumberFormat('@');
  return aba;
}

// Aba de antes de dez/2026 (11 colunas): acrescenta os títulos novos no fim (quem chama tem a trava curta do documento)
function garantirColunasRecebimento_(aba) {
  const n = RECEBIMENTO.COLUNAS.length;
  if (aba.getMaxColumns() < n) aba.insertColumnsAfter(aba.getMaxColumns(), n - aba.getMaxColumns());
  const atual = aba.getRange(1, 1, 1, n).getValues()[0];
  const faltam = [];
  for (let k = 0; k < n; k++) if (String(atual[k] == null ? '' : atual[k]).trim() === '') faltam.push(k);
  if (!faltam.length) return;
  faltam.forEach(function (k) { aba.getRange(1, k + 1).setValue(RECEBIMENTO.COLUNAS[k]).setFontWeight('bold'); });
}

// Acrescenta as linhas no fim da aba (quem chama tem a trava curta do documento)
function anexarRecebimento_(abaR, linhas) {
  if (!linhas.length) return;
  const n = abaR.getLastRow() + 1;
  const ultima = n + linhas.length - 1;
  if (ultima > abaR.getMaxRows()) abaR.insertRowsAfter(abaR.getMaxRows(), Math.max(500, ultima - abaR.getMaxRows()));
  abaR.getRange(n, 2, linhas.length, 8).setNumberFormat('@'); // texto antes de gravar: códigos com todos os dígitos
  abaR.getRange(n, 12, linhas.length, 2).setNumberFormat('@'); // Base, Classificação
  abaR.getRange(n, 1, linhas.length, 1).setNumberFormat('dd/MM/yyyy HH:mm:ss');
  abaR.getRange(n, 1, linhas.length, RECEBIMENTO.COLUNAS.length).setValues(linhas);
}

// Texto vindo do navegador: até 500 caracteres; "=" no início não vira fórmula
function textoSeguroRecebimento_(v) {
  const t = String(v == null ? '' : v).trim().slice(0, 500);
  return /^[=+@]/.test(t) ? "'" + t : t;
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
  // aba antiga pode ter menos colunas (só leitura: não cria); as que faltam ficam vazias em registroRecebimentoParaTela_
  const largura = Math.min(RECEBIMENTO.COLUNAS.length, abaR.getMaxColumns());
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
  // lotes gravados pelo navegador podem chegar fora de ordem por segundos: ordena pela hora
  return out.sort(function (a, b) { return (msRecebimento_(b[0]) || 0) - (msRecebimento_(a[0]) || 0); });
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
    parceiro: txt(l[6]), prime: normalizarTexto_(l[7]) === 'sim', status: txt(l[8]), observacao: txt(l[9]), por: txt(l[10]),
    base: txt(l[11]), classificacao: txt(l[12])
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
    // encontrados por Classificação (Base_Correios; dez/2026), ex.: { "Assistência": 3, "MAGALU": 10 }
    porClassificacao: contarClassificacoesRecebimento_(encontrados),
    // quem bipou (e-mail) fica só na aba; o arquivo leva o que foi recebido
    bipagens: regs.map(function (r) {
      return { dataHora: r.dataHora, codigo: r.codigo, encontrado: r.encontrado ? 'Sim' : 'Não', campo: r.campo, protocolo: r.protocolo,
        pedido: r.pedido, parceiro: r.parceiro, prime: r.prime ? 'Sim' : 'Não', status: r.status, observacao: r.observacao,
        base: r.base, classificacao: r.classificacao };
    })
  };
  const p = dia.texto.split('/');
  const nome = RECEBIMENTO.PREFIXO_JSON + p[2] + '-' + p[1] + '-' + p[0];
  gravarArquivoJson_(RECEBIMENTO.PASTA_JSON, nome, JSON.stringify(json));
  return { msg: nome + ' gravado no Drive: ' + regs.length + ' bipagem(ns) de ' + dia.texto + ' (' + encontrados.length +
    ' encontrada(s), ' + (regs.length - encontrados.length) + ' não encontrada(s)).', nome: nome, json: json };
}

function contarClassificacoesRecebimento_(regs) {
  const n = {};
  regs.forEach(function (r) {
    String(r.classificacao || '').split(', ').filter(String).forEach(function (c) { n[c] = (n[c] || 0) + 1; });
  });
  return n;
}

/* ---------- Recebidos saem do tracking (dez/2026) ---------- */

/**
 * Códigos já recebidos (bipados e encontrados na aba Recebimento, qualquer dia), normalizados como na conferência:
 * { CODIGO: true }. Inclui a Nº Autorização da Base_Correios dos objetos recebidos (Nº do Objeto bipado), para a
 * linha da Base_Dados com essa Autorização Postagem também sair do tracking. Só leitura (sem trava).
 * Devolve { codigos, bipagens } ou null se a aba Recebimento não existir.
 */
function codigosRecebidos_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const abaR = obterAbaRecebimento_(ss, true);
  if (!abaR || abaR.getLastRow() < 2) return null;
  const linhas = abaR.getRange(2, 2, abaR.getLastRow() - 1, 2).getValues(); // Código bipado, Encontrado
  const codigos = {};
  let bipagens = 0;
  linhas.forEach(function (l) {
    if (normalizarTexto_(l[1]) !== 'sim') return;
    const cod = normalizarCodigoRecebimento_(l[0]);
    if (!cod) return;
    if (!codigos[cod]) bipagens++;
    codigos[cod] = true;
  });
  if (!bipagens) return { codigos: codigos, bipagens: 0 };
  // objetos da Base_Correios recebidos → a autorização deles
  RECEBIMENTO.FONTES.forEach(function (f) {
    if (!f.autorizacao) return;
    try {
      const aba = abaFonteRecebimento_(ss, f);
      const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
      const total = aba ? aba.getLastRow() - cab : 0;
      if (total <= 0) return;
      const cabecalho = aba.getRange(cab, 1, 1, aba.getLastColumn()).getValues()[0].map(normalizarTexto_);
      const iAut = cabecalho.indexOf(normalizarTexto_(f.autorizacao));
      if (iAut < 0) return;
      const autorizacoes = aba.getRange(cab + 1, iAut + 1, total, 1).getValues();
      f.busca.forEach(function (nome) {
        const i = cabecalho.indexOf(normalizarTexto_(nome));
        if (i < 0) return;
        aba.getRange(cab + 1, i + 1, total, 1).getValues().forEach(function (r, k) {
          if (!codigosDaCelulaRecebimento_(r[0]).some(function (c) { return codigos[c]; })) return;
          codigosDaCelulaRecebimento_(autorizacoes[k][0]).forEach(function (a) { codigos[a] = true; });
        });
      });
    } catch (e) {
      console.warn('Recebidos: ' + f.nome + ' não lida (' + mensagemErro_(e) + ').');
    }
  });
  return { codigos: codigos, bipagens: bipagens };
}

// A linha da base (Autorização Postagem, Código convertido) tem algum código recebido?
function linhaRecebida_(recebidos, codigo, convertido) {
  if (!recebidos) return false;
  const ok = function (v) { return codigosDaCelulaRecebimento_(v).some(function (c) { return recebidos[c]; }); };
  return ok(codigo) || ok(convertido);
}

// Para o tracking e a contagem de pendentes: nunca derruba quem chama (sem a aba ou com erro = nada recebido)
function codigosRecebidosSeguro_() {
  try {
    const r = codigosRecebidos_();
    return r && r.bipagens ? r.codigos : null;
  } catch (e) {
    console.warn('Recebidos não lidos (o tracking segue sem pular): ' + mensagemErro_(e));
    return null;
  }
}
