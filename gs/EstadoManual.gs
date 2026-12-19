/**
 * Ações das pessoas no painel, guardadas fora da Base_Dados (a importação e os cruzamentos regravam a base;
 * a ação fica pelo Protocolo, nunca pela posição da linha):
 *
 *   Estado_Manual (aba oculta)  uma linha por protocolo com situação manual vigente: Protocolo, Situação, Por, Em.
 *   Eventos (aba oculta)        histórico de toda ação (só acrescenta): Quando, Protocolo, Pedido, Ação, Por, Origem.
 *
 * Ação atual: "Finalizado manualmente" (forçar finalizado / desfazer), pela janela do cartão na vista Shopee.
 * Efeitos do protocolo finalizado manualmente:
 *   - sai do tracking (atualizar_ pula; também no "Reprocessar todas");
 *   - conta como finalizado nas telas (Shopee: coluna Finalizados; Acompanhamento - OUT: visão "Finalizado"),
 *     com a marca "Finalizado manualmente"; o corte de 25 dias do painel conta da data da ação.
 * Trava: só a curta do registro (comTravaRegistro_), então funciona com a atualização de status rodando;
 * o tracking lê o Estado_Manual no início de cada execução (forçado no meio vale da execução seguinte).
 * Dez/2026: dentro da trava só se grava (e se relê a aba pequena da própria ação); a conferência do protocolo na
 * base (protocolosParaAcao_, com a lista no cache) e do pedido na aba de retorno é feita antes, fora da trava.
 * Quem fez: e-mail da conta Google de quem usa o painel (Session.getActiveUser). Ele só vem quando o painel
 * roda com a conta de quem acessa (menu Correios › Abrir painel, ou App da Web implantado como "Usuário que
 * acessa o app da Web"); senão fica "(não identificado)".
 * A mudança chega aos outros painéis pelo Registro_Alteracoes (conjunto "manual"), em até 30 s.
 *
 * Atendimento Shopee (dez/2026): o "tick" do cartão "Pendente de atendimento" finaliza o atendimento do pedido,
 * com comentário opcional, pelo Pedido_Shopee:
 *   Atendimento_Shopee (aba oculta)  uma linha por pedido finalizado: Pedido_Shopee, Situação, Comentário, Por, Em.
 * O cartão vai para a coluna Finalizados (visto pelo switch "Finalizados do Pendente"); desfazer apaga a linha e o
 * cartão volta para o Pendente. Chega aos outros painéis pelo Registro_Alteracoes (conjunto "atendimento").
 *
 * Atendimento Amazon (dez/2026): o mesmo, pelo Pedido_Amazon da aba Retorno_Extensão_Amazon, na aba oculta
 * Atendimento_Amazon (conjunto "atendimentoAmazon"); painelAtendimentoAmazon. Mercado Livre (dez/2026): Pedido_Meli,
 * aba oculta Atendimento_Meli (conjunto "atendimentoMeli"); painelAtendimentoMeli. Os três usam atendimentoMarketplace_.
 *
 * Conferido (dez/2026): marca dos cartões da coluna "Em transporte" dos kanbans (Shopee, Amazon e os próximos),
 * pelo Protocolo, com a data em que foi conferido:
 *   Conferidos (aba oculta)  uma linha por protocolo: Protocolo, Situação ("Conferido"), Por, Em.
 * Marcar de novo atualiza a data; "remover" apaga a linha. Sem efeito no tracking nem no Payload_Tracking.
 * Chega aos outros painéis pelo Registro_Alteracoes (conjunto "conferido").
 */

const ESTADO_MANUAL = {
  ABA_ESTADO: 'Estado_Manual',
  CABECALHO_ESTADO: ['Protocolo', 'Situação', 'Por', 'Em'],
  ABA_EVENTOS: 'Eventos',
  CABECALHO_EVENTOS: ['Quando', 'Protocolo', 'Pedido', 'Ação', 'Por', 'Origem', 'Comentário'],
  FINALIZADO: 'Finalizado manualmente',
  SEM_USUARIO: '(não identificado)',
  ACOES: { finalizar: 'Forçar finalizado', desfazer: 'Desfazer finalização' }
};

// MARKETPLACE escolhe a aba de retorno (retornoDoAtendimento_); constantes de outros arquivos só dentro de funções
const ATENDIMENTO_SHOPEE = {
  MARKETPLACE: 'shopee',
  NOME: 'Shopee',
  ABA: 'Atendimento_Shopee',
  CABECALHO: ['Pedido_Shopee', 'Situação', 'Comentário', 'Por', 'Em'],
  CHAVE: 'Pedido_Shopee',                  // coluna da aba de retorno
  CONJUNTO: 'atendimento',                 // Registro_Alteracoes
  FINALIZADO: 'Atendimento finalizado',
  MAX_COMENTARIO: 500,
  ACOES: { finalizar: 'Finalizar atendimento (Shopee)', desfazer: 'Desfazer finalização do atendimento (Shopee)' },
  ACAO_MASSA: 'Finalizar atendimento (Shopee, em massa)'
};

const ATENDIMENTO_AMAZON = {
  MARKETPLACE: 'amazon',
  NOME: 'Amazon',
  ABA: 'Atendimento_Amazon',
  CABECALHO: ['Pedido_Amazon', 'Situação', 'Comentário', 'Por', 'Em'],
  CHAVE: 'Pedido_Amazon',
  CONJUNTO: 'atendimentoAmazon',
  FINALIZADO: 'Atendimento finalizado',
  MAX_COMENTARIO: 500,
  ACOES: { finalizar: 'Finalizar atendimento (Amazon)', desfazer: 'Desfazer finalização do atendimento (Amazon)' },
  ACAO_MASSA: 'Finalizar atendimento (Amazon, em massa)'
};

// Mercado Livre (dez/2026, vista MELI): o mesmo tick, pelo Pedido_Meli da aba Retorno_Extensão_Meli
const ATENDIMENTO_MELI = {
  MARKETPLACE: 'meli',
  NOME: 'Mercado Livre',
  ABA: 'Atendimento_Meli',
  CABECALHO: ['Pedido_Meli', 'Situação', 'Comentário', 'Por', 'Em'],
  CHAVE: 'Pedido_Meli',
  CONJUNTO: 'atendimentoMeli',
  FINALIZADO: 'Atendimento finalizado',
  MAX_COMENTARIO: 500,
  ACOES: { finalizar: 'Finalizar atendimento (Mercado Livre)', desfazer: 'Desfazer finalização do atendimento (Mercado Livre)' },
  ACAO_MASSA: 'Finalizar atendimento (Mercado Livre, em massa)'
};

function atendimentoDoMarketplace_(marketplace) {
  return marketplace === 'amazon' ? ATENDIMENTO_AMAZON : marketplace === 'meli' ? ATENDIMENTO_MELI : ATENDIMENTO_SHOPEE;
}

function retornoDoAtendimento_(cfg) {
  return cfg.MARKETPLACE === 'amazon' ? RETORNO_EXTENSAO_AMAZON : cfg.MARKETPLACE === 'meli' ? RETORNO_EXTENSAO_MELI : RETORNO_EXTENSAO;
}

/**
 * Chamada pelo painel (google.script.run): acao = 'finalizar' | 'desfazer'. Devolve JSON em texto
 * { ok, msg, manual: { situacao, por, em } | null } (manual = situação depois da ação).
 */
function painelAcaoManual(protocolo, acao) {
  const chave = String(protocolo == null ? '' : protocolo).trim().toUpperCase();
  if (!chave) throw new Error('Protocolo não informado.');
  if (!ESTADO_MANUAL.ACOES[acao]) throw new Error('Ação desconhecida: ' + acao);
  const usuario = usuarioAtual_();
  // fora da trava (dez/2026): o protocolo precisa estar na base para finalizar; desfazer vale mesmo se ele saiu
  const aba = obterAba_();
  const fuso = aba.getParent().getSpreadsheetTimeZone();
  const naBase = protocolosParaAcao_(fuso, acao === 'finalizar' ? [chave] : []);
  if (acao === 'finalizar' && !(chave in naBase)) throw new Error('Protocolo ' + chave + ' não encontrado na ' + aba.getName() + '.');
  const linha = { pedido: naBase[chave] || '' };

  // trava curta do registro (não a do script): funciona durante o tracking, os cruzamentos e a importação
  return comTravaRegistro_(15000, function () {
    const estado = lerEstadoManual_();
    const atual = estado.mapa[chave];
    const quando = Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm');

    if (acao === 'finalizar') {
      if (atual) return JSON.stringify({ ok: true, msg: 'Já estava finalizado manualmente (' + atual.por + ', ' + atual.em + ').', manual: publicoManual_(atual) });
      const abaEstado = estado.aba;
      const nova = abaEstado.getLastRow() + 1;
      garantirLinhasFolga_(abaEstado, nova);
      abaEstado.getRange(nova, 1, 1, 4).setValues([[chave, ESTADO_MANUAL.FINALIZADO, usuario, quando]]); // aba em texto puro
      const manual = { situacao: ESTADO_MANUAL.FINALIZADO, por: usuario, em: quando };
      registrarEvento_(chave, linha.pedido, ESTADO_MANUAL.ACOES.finalizar, usuario, 'painel');
      registrarAlteracoes_([['manual', 'gravar', chave, manual]], 'painel');
      return JSON.stringify({ ok: true, msg: 'Protocolo ' + chave + ' finalizado manualmente.', manual: manual });
    }

    if (!atual) return JSON.stringify({ ok: true, msg: 'O protocolo ' + chave + ' não estava finalizado manualmente.', manual: null });
    estado.aba.deleteRow(atual.linha);
    registrarEvento_(chave, linha.pedido, ESTADO_MANUAL.ACOES.desfazer, usuario, 'painel');
    registrarAlteracoes_([['manual', 'remover', chave, null]], 'painel');
    return JSON.stringify({ ok: true, msg: 'Finalização manual desfeita: o protocolo ' + chave + ' volta para o tracking.', manual: null });
  }, ESTADO_MANUAL.ACOES[acao]);
}

/**
 * Situação manual vigente: { aba, mapa: { PROTOCOLO: { situacao, por, em (texto), emMs, linha } } }.
 * Usado pelo tracking (pular), pelo Painel_JSON e pela ação do painel.
 */
function lerEstadoManual_() {
  const aba = obterAbaPainel_(ESTADO_MANUAL.ABA_ESTADO, ESTADO_MANUAL.CABECALHO_ESTADO);
  const mapa = {};
  const total = aba.getLastRow() - 1;
  if (total > 0) {
    const fuso = aba.getParent().getSpreadsheetTimeZone();
    aba.getRange(2, 1, total, 4).getValues().forEach(function (r, i) {
      const chave = String(r[0] == null ? '' : r[0]).trim().toUpperCase();
      if (!chave) return;
      const em = Object.prototype.toString.call(r[3]) === '[object Date]' ? r[3] : dataDoPainel_(r[3]);
      mapa[chave] = {
        situacao: String(r[1] || ESTADO_MANUAL.FINALIZADO), por: String(r[2] || ESTADO_MANUAL.SEM_USUARIO),
        em: em ? Utilities.formatDate(em, fuso, 'dd/MM/yyyy HH:mm') : String(r[3] || ''), emMs: em ? em.getTime() : 0, linha: i + 2
      };
    });
  }
  return { aba: aba, mapa: mapa };
}

// Protocolos finalizados manualmente (para o tracking pular): { PROTOCOLO: true }
function protocolosFinalizadosManualmente_() {
  const mapa = lerEstadoManual_().mapa;
  const fora = {};
  Object.keys(mapa).forEach(function (k) { fora[k] = true; });
  return fora;
}

function publicoManual_(m) {
  return m ? { situacao: m.situacao, por: m.por, em: m.em } : null;
}

function registrarEvento_(protocolo, pedido, acao, usuario, origem, comentario) {
  registrarEventos_([[protocolo, pedido, acao, usuario, origem, comentario]]);
}

// Várias linhas de uma vez: [[protocolo, pedido, ação, usuário, origem, comentário], …]
function registrarEventos_(eventos) {
  if (!eventos.length) return;
  const cab = ESTADO_MANUAL.CABECALHO_EVENTOS;
  const aba = obterAbaPainel_(ESTADO_MANUAL.ABA_EVENTOS, cab);
  const titulo = aba.getRange(1, cab.length); // aba criada antes da coluna Comentário: completa o cabeçalho
  if (!titulo.getValue()) titulo.setValue(cab[cab.length - 1]).setFontWeight('bold');
  const inicio = aba.getLastRow() + 1;
  garantirLinhasFolga_(aba, inicio + eventos.length - 1);
  const quando = Utilities.formatDate(new Date(), aba.getParent().getSpreadsheetTimeZone(), 'dd/MM/yyyy HH:mm:ss');
  aba.getRange(inicio, 1, eventos.length, cab.length).setValues(eventos.map(function (e) {
    return [quando, e[0] || '', e[1] || '', e[2], e[3], e[4] || '', e[5] || ''];
  }));
}

/* ---------- Finalização em massa (vista Shopee) ---------- */

const FINALIZACAO_MASSA = { MAX: 1000, ACAO_BASE: 'Forçar finalizado (em massa)' };

/**
 * Chamada pelo painel com JSON { marketplace ('shopee' | 'amazon' | 'meli'), pedidosRetorno (ou pedidosShopee): [...], protocolos: [...], comentario }:
 *   pedidosRetorno = cartões do "Pendente de atendimento" (atendimento finalizado, aba Atendimento_Shopee/_Amazon/_Meli);
 *   protocolos    = cartões de "Em transporte" (finalizado manualmente, aba Estado_Manual; sai do tracking).
 * Uma trava, leituras e gravações em bloco. Devolve JSON { ok, msg, atendimento: {PEDIDO: reg}, manual: {PROT: reg},
 * jaEstavam, naoEncontrados }. Comentário opcional vai para a aba Eventos (e para o atendimento do Pendente).
 */
function painelFinalizarEmMassa(entrada) {
  const dados = typeof entrada === 'string' ? JSON.parse(entrada) : (entrada || {});
  const unicos = function (lista) {
    const vistos = {};
    return (lista || []).map(function (v) { return String(v == null ? '' : v).trim().toUpperCase(); })
      .filter(function (v) { if (!v || vistos[v]) return false; vistos[v] = true; return true; });
  };
  const atend = atendimentoDoMarketplace_(dados.marketplace);
  const pedidos = unicos(dados.pedidosRetorno || dados.pedidosShopee);
  const protocolos = unicos(dados.protocolos);
  if (!pedidos.length && !protocolos.length) throw new Error('Nenhum pedido para finalizar.');
  if (pedidos.length + protocolos.length > FINALIZACAO_MASSA.MAX) throw new Error('Máximo de ' + FINALIZACAO_MASSA.MAX + ' itens por vez.');
  const comentario = String(dados.comentario == null ? '' : dados.comentario).replace(/\s+/g, ' ').trim().slice(0, atend.MAX_COMENTARIO);
  const usuario = usuarioAtual_();
  // leituras grandes fora da trava (dez/2026): aba de retorno do marketplace e protocolos da base
  const fuso = obterAba_().getParent().getSpreadsheetTimeZone();
  const naRetorno = pedidos.length ? pedidosDaRetornoExtensao_(atend) : {};
  const naBase = protocolos.length ? protocolosParaAcao_(fuso, protocolos) : {};

  return comTravaRegistro_(30000, function () {
    const quando = Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm');
    const alteracoes = [], eventos = [], resultado = { atendimento: {}, manual: {}, jaEstavam: [], naoEncontrados: [] };

    // Pendente de atendimento: pedido precisa estar na aba de retorno do marketplace
    if (pedidos.length) {
      const est = lerAtendimentoMarketplace_(atend);
      const linhas = [];
      pedidos.forEach(function (k) {
        if (est.mapa[k]) { resultado.jaEstavam.push(k); return; }
        if (!naRetorno[k]) { resultado.naoEncontrados.push(k); return; }
        const reg = { situacao: atend.FINALIZADO, comentario: comentario, por: usuario, em: quando };
        linhas.push([k, reg.situacao, comentario, usuario, quando]);
        eventos.push(['', k, atend.ACAO_MASSA, usuario, 'painel', comentario]);
        alteracoes.push([atend.CONJUNTO, 'gravar', k, reg]);
        resultado.atendimento[k] = reg;
      });
      if (linhas.length) {
        const ini = est.aba.getLastRow() + 1;
        garantirLinhasFolga_(est.aba, ini + linhas.length - 1);
        est.aba.getRange(ini, 1, linhas.length, 5).setValues(linhas);
      }
    }

    // Em transporte: protocolo precisa estar na base
    if (protocolos.length) {
      const est = lerEstadoManual_();
      const linhas = [];
      protocolos.forEach(function (k) {
        if (est.mapa[k]) { resultado.jaEstavam.push(k); return; }
        if (!(k in naBase)) { resultado.naoEncontrados.push(k); return; }
        const reg = { situacao: ESTADO_MANUAL.FINALIZADO, por: usuario, em: quando };
        linhas.push([k, reg.situacao, usuario, quando]);
        eventos.push([k, naBase[k], FINALIZACAO_MASSA.ACAO_BASE, usuario, 'painel', comentario]);
        alteracoes.push(['manual', 'gravar', k, reg]);
        resultado.manual[k] = reg;
      });
      if (linhas.length) {
        const ini = est.aba.getLastRow() + 1;
        garantirLinhasFolga_(est.aba, ini + linhas.length - 1);
        est.aba.getRange(ini, 1, linhas.length, 4).setValues(linhas);
      }
    }

    registrarEventos_(eventos);
    if (alteracoes.length) registrarAlteracoes_(alteracoes, 'painel');
    const nPend = Object.keys(resultado.atendimento).length, nProt = Object.keys(resultado.manual).length;
    resultado.ok = true;
    resultado.msg = 'Finalização em massa: ' + nPend + ' pedido(s) do Pendente de atendimento e ' + nProt + ' protocolo(s) de Em transporte finalizados.' +
      (resultado.jaEstavam.length ? ' ' + resultado.jaEstavam.length + ' já estavam finalizados.' : '') +
      (resultado.naoEncontrados.length ? ' ' + resultado.naoEncontrados.length + ' não encontrados na planilha.' : '');
    return JSON.stringify(resultado);
  }, 'Finalizar em massa');
}

// { PEDIDO: true } da aba de retorno do marketplace (padrão: Retorno_Extensão da Shopee)
function pedidosDaRetornoExtensao_(atendimento) {
  const cfg = atendimento || ATENDIMENTO_SHOPEE;
  const mapa = {};
  const aba = obterAbaRetornoExtensao_(true, retornoDoAtendimento_(cfg));
  if (!aba) return mapa;
  const col = indiceColuna_(aba, cfg.CHAVE);
  const total = aba.getLastRow() - 1;
  if (!col || total <= 0) return mapa;
  aba.getRange(2, col, total, 1).getDisplayValues().forEach(function (r) {
    const k = String(r[0]).trim().toUpperCase();
    if (k) mapa[k] = true;
  });
  return mapa;
}

// { PROTOCOLO: pedido } da aba base (lê a coluna Protocolo inteira: nunca dentro da trava do registro)
function protocolosDaBase_(fuso) {
  const mapa = {};
  const aba = obterAba_();
  const colProt = indiceColuna_(aba, CONFIG.PLANILHA.COL_PROTOCOLO);
  if (!colProt) throw new Error('Coluna "' + CONFIG.PLANILHA.COL_PROTOCOLO + '" não encontrada na ' + aba.getName() + '.');
  const colPed = indiceColuna_(aba, 'Pedido');
  const total = aba.getLastRow() - 1;
  if (total <= 0) return mapa;
  const prot = aba.getRange(2, colProt, total, 1).getValues();
  const ped = colPed ? aba.getRange(2, colPed, total, 1).getValues() : null;
  prot.forEach(function (r, i) {
    const k = chavePainel_(r[0], fuso);
    if (k && !(k in mapa)) mapa[k] = ped ? valorParaTela_(ped[i][0], fuso, false) : '';
  });
  return mapa;
}

/*
 * Protocolos da base para as ações do painel (dez/2026): a lista { PROTOCOLO: pedido } fica no CacheService
 * (gzip/base64 em pedaços), para cada ação não ler a coluna Protocolo inteira da Base_Dados (~71 mil linhas).
 * Protocolo pedido que não está na lista → relê a coluna (fora da trava) e guarda de novo, a menos que a lista
 * tenha menos de RELER_MS (aí ele não está mesmo). Protocolo que saiu da base pode continuar na lista até 6 h:
 * a ação grava a marca dele, que não tem efeito (nenhuma linha usa). A importação de protocolos apaga a lista.
 */
const PROTOCOLOS_CACHE = { CHAVE: 'PROTOCOLOS_BASE', TTL_S: 6 * 60 * 60, PEDACO: 90000, RELER_MS: 2 * 60 * 1000 };

// exigidos: protocolos que a ação precisa conferir ([] = qualquer lista serve)
function protocolosParaAcao_(fuso, exigidos) {
  const guardada = lerProtocolosCache_();
  if (guardada && ((exigidos || []).every(function (k) { return k in guardada.mapa; }) || Date.now() - guardada.em < PROTOCOLOS_CACHE.RELER_MS)) {
    return guardada.mapa;
  }
  const mapa = protocolosDaBase_(fuso);
  guardarProtocolosCache_(mapa);
  return mapa;
}

function lerProtocolosCache_() {
  try {
    const cache = CacheService.getScriptCache();
    const meta = JSON.parse(cache.get(PROTOCOLOS_CACHE.CHAVE) || 'null');
    if (!meta || !meta.pedacos) return null;
    const chaves = [];
    for (let i = 0; i < meta.pedacos; i++) chaves.push(PROTOCOLOS_CACHE.CHAVE + '_' + meta.em + '_' + i);
    const partes = cache.getAll(chaves);
    if (!chaves.every(function (k) { return partes[k] != null; })) return null;
    const texto = Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(chaves.map(function (k) { return partes[k]; }).join('')), 'application/x-gzip')).getDataAsString();
    const mapa = {};
    texto.split('\n').forEach(function (l) {
      if (!l) return;
      const t = l.indexOf('\t');
      if (t > 0) mapa[l.slice(0, t)] = l.slice(t + 1);
    });
    return { em: Number(meta.em), mapa: mapa };
  } catch (e) {
    console.warn('Lista de protocolos do cache ilegível: ' + mensagemErro_(e));
    return null;
  }
}

function guardarProtocolosCache_(mapa) {
  try {
    const limpo = function (v) { return String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' '); };
    const texto = Object.keys(mapa).map(function (k) { return limpo(k) + '\t' + limpo(mapa[k]); }).join('\n');
    const b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(texto, 'text/plain')).getBytes());
    const em = Date.now();
    const valores = {};
    let n = 0;
    for (let i = 0; i < b64.length; i += PROTOCOLOS_CACHE.PEDACO) valores[PROTOCOLOS_CACHE.CHAVE + '_' + em + '_' + (n++)] = b64.slice(i, i + PROTOCOLOS_CACHE.PEDACO);
    const cache = CacheService.getScriptCache();
    cache.putAll(valores, PROTOCOLOS_CACHE.TTL_S);
    cache.put(PROTOCOLOS_CACHE.CHAVE, JSON.stringify({ em: em, pedacos: n }), PROTOCOLOS_CACHE.TTL_S); // por último
  } catch (e) {
    console.warn('Lista de protocolos não guardada no cache: ' + mensagemErro_(e));
  }
}

// a base mudou de protocolos (importação): a próxima ação relê a coluna
function esquecerProtocolosCache_() {
  try { CacheService.getScriptCache().remove(PROTOCOLOS_CACHE.CHAVE); } catch (e) { /* expira em 6 h */ }
}

/* ---------- Atendimento Shopee / Amazon (tick do cartão "Pendente de atendimento") ---------- */

/**
 * Chamada pelo painel: acao = 'finalizar' | 'desfazer'; comentario opcional (só ao finalizar; até 500 caracteres).
 * Devolve JSON em texto { ok, msg, atendimento: { situacao, comentario, por, em } | null }.
 */
function painelAtendimentoShopee(pedidoShopee, acao, comentario) {
  return atendimentoMarketplace_(ATENDIMENTO_SHOPEE, pedidoShopee, acao, comentario);
}

function painelAtendimentoAmazon(pedidoAmazon, acao, comentario) {
  return atendimentoMarketplace_(ATENDIMENTO_AMAZON, pedidoAmazon, acao, comentario);
}

function painelAtendimentoMeli(pedidoMeli, acao, comentario) {
  return atendimentoMarketplace_(ATENDIMENTO_MELI, pedidoMeli, acao, comentario);
}

function atendimentoMarketplace_(cfg, pedido, acao, comentario) {
  const chave = String(pedido == null ? '' : pedido).trim().toUpperCase();
  if (!chave) throw new Error('Pedido ' + cfg.NOME + ' não informado.');
  if (!cfg.ACOES[acao]) throw new Error('Ação desconhecida: ' + acao);
  const texto = String(comentario == null ? '' : comentario).replace(/\s+/g, ' ').trim().slice(0, cfg.MAX_COMENTARIO);
  const usuario = usuarioAtual_();
  // fora da trava (dez/2026): o pedido precisa estar na aba de retorno do marketplace para finalizar
  if (acao === 'finalizar' && !pedidosDaRetornoExtensao_(cfg)[chave]) throw new Error('Pedido ' + chave + ' não encontrado na aba ' + retornoDoAtendimento_(cfg).aba + '.');

  // trava curta do registro (não a do script): funciona com o tracking ou a importação rodando
  return comTravaRegistro_(15000, function () {
    const estado = lerAtendimentoMarketplace_(cfg);
    const atual = estado.mapa[chave];
    const fuso = estado.aba.getParent().getSpreadsheetTimeZone();

    if (acao === 'finalizar') {
      if (atual) return JSON.stringify({ ok: true, msg: 'O atendimento já estava finalizado (' + atual.por + ', ' + atual.em + ').', atendimento: publicoAtendimento_(atual) });
      const quando = Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm');
      const nova = estado.aba.getLastRow() + 1;
      garantirLinhasFolga_(estado.aba, nova);
      estado.aba.getRange(nova, 1, 1, 5).setValues([[chave, cfg.FINALIZADO, texto, usuario, quando]]); // aba em texto puro
      const registro = { situacao: cfg.FINALIZADO, comentario: texto, por: usuario, em: quando };
      registrarEvento_('', chave, cfg.ACOES.finalizar, usuario, 'painel', texto);
      registrarAlteracoes_([[cfg.CONJUNTO, 'gravar', chave, registro]], 'painel');
      return JSON.stringify({ ok: true, msg: 'Atendimento do pedido ' + chave + ' finalizado.', atendimento: registro });
    }

    if (!atual) return JSON.stringify({ ok: true, msg: 'O atendimento do pedido ' + chave + ' não estava finalizado.', atendimento: null });
    estado.aba.deleteRow(atual.linha);
    registrarEvento_('', chave, cfg.ACOES.desfazer, usuario, 'painel', atual.comentario);
    registrarAlteracoes_([[cfg.CONJUNTO, 'remover', chave, null]], 'painel');
    return JSON.stringify({ ok: true, msg: 'Finalização desfeita: o pedido ' + chave + ' volta para Pendente de atendimento.', atendimento: null });
  }, cfg.ACOES[acao]);
}

// { aba, mapa: { PEDIDO_SHOPEE: { situacao, comentario, por, em, linha } } }
function lerAtendimentoShopee_() {
  return lerAtendimentoMarketplace_(ATENDIMENTO_SHOPEE);
}

// { aba, mapa: { PEDIDO: { situacao, comentario, por, em, linha } } } da aba Atendimento_Shopee / Atendimento_Amazon
function lerAtendimentoMarketplace_(cfg) {
  const aba = obterAbaPainel_(cfg.ABA, cfg.CABECALHO);
  const mapa = {};
  const total = aba.getLastRow() - 1;
  if (total > 0) {
    const fuso = aba.getParent().getSpreadsheetTimeZone();
    aba.getRange(2, 1, total, 5).getValues().forEach(function (r, i) {
      const chave = String(r[0] == null ? '' : r[0]).trim().toUpperCase();
      if (!chave) return;
      const em = Object.prototype.toString.call(r[4]) === '[object Date]' ? Utilities.formatDate(r[4], fuso, 'dd/MM/yyyy HH:mm') : String(r[4] || '');
      mapa[chave] = { situacao: String(r[1] || cfg.FINALIZADO), comentario: String(r[2] || ''), por: String(r[3] || ESTADO_MANUAL.SEM_USUARIO), em: em, linha: i + 2 };
    });
  }
  return { aba: aba, mapa: mapa };
}

function publicoAtendimento_(a) {
  return a ? { situacao: a.situacao, comentario: a.comentario, por: a.por, em: a.em } : null;
}

/* ---------- Conferido (coluna "Em transporte" dos kanbans) ---------- */

const CONFERIDO = {
  ABA: 'Conferidos',
  CABECALHO: ['Protocolo', 'Situação', 'Por', 'Em'],
  SITUACAO: 'Conferido',
  CONJUNTO: 'conferido',  // Registro_Alteracoes
  MAX: 1000,
  ACOES: { conferir: 'Marcar como conferido', remover: 'Remover conferido' }
};

/**
 * Chamada pelo painel com JSON { protocolos: [...], acao: 'conferir' | 'remover' } (seleção da coluna "Em transporte").
 * Conferir grava (ou atualiza para agora) a data; remover apaga. Trava curta do registro; a aba é regravada em bloco.
 * Devolve JSON { ok, msg, conferido: { PROTOCOLO: { situacao, por, em } }, removidos: [...], naoEncontrados: [...] }.
 */
function painelConferir(entrada) {
  const dados = typeof entrada === 'string' ? JSON.parse(entrada) : (entrada || {});
  const acao = dados.acao;
  if (!CONFERIDO.ACOES[acao]) throw new Error('Ação desconhecida: ' + acao);
  const vistos = {};
  const protocolos = (dados.protocolos || []).map(function (v) { return String(v == null ? '' : v).trim().toUpperCase(); })
    .filter(function (v) { if (!v || vistos[v]) return false; vistos[v] = true; return true; });
  if (!protocolos.length) throw new Error('Nenhum protocolo selecionado.');
  if (protocolos.length > CONFERIDO.MAX) throw new Error('Máximo de ' + CONFERIDO.MAX + ' protocolos por vez.');
  const usuario = usuarioAtual_();
  // fora da trava (dez/2026): protocolos da base (lista do cache); "remover" não precisa conferir
  const fuso = obterAba_().getParent().getSpreadsheetTimeZone();
  const naBase = protocolosParaAcao_(fuso, acao === 'conferir' ? protocolos : []);

  return comTravaRegistro_(30000, function () {
    const quando = Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm');
    const est = lerConferidos_();
    const alteracoes = [], eventos = [], resultado = { conferido: {}, removidos: [], naoEncontrados: [] };
    protocolos.forEach(function (k) {
      if (acao === 'conferir') {
        if (!(k in naBase)) { resultado.naoEncontrados.push(k); return; }
        const reg = { situacao: CONFERIDO.SITUACAO, por: usuario, em: quando };
        est.mapa[k] = reg;
        resultado.conferido[k] = reg;
        alteracoes.push([CONFERIDO.CONJUNTO, 'gravar', k, reg]);
      } else {
        if (!est.mapa[k]) return;
        delete est.mapa[k];
        resultado.removidos.push(k);
        alteracoes.push([CONFERIDO.CONJUNTO, 'remover', k, null]);
      }
      eventos.push([k, naBase[k] || '', CONFERIDO.ACOES[acao], usuario, 'painel', '']);
    });
    if (alteracoes.length) gravarConferidos_(est.aba, est.mapa);
    registrarEventos_(eventos);
    if (alteracoes.length) registrarAlteracoes_(alteracoes, 'painel');
    const n = acao === 'conferir' ? Object.keys(resultado.conferido).length : resultado.removidos.length;
    resultado.ok = true;
    resultado.msg = (acao === 'conferir'
      ? n + ' protocolo(s) marcado(s) como conferido(s) em ' + quando.slice(0, 10) + '.'
      : 'Conferido removido de ' + n + ' protocolo(s).') +
      (resultado.naoEncontrados.length ? ' ' + resultado.naoEncontrados.length + ' não encontrado(s) na planilha.' : '');
    return JSON.stringify(resultado);
  }, CONFERIDO.ACOES[acao]);
}

// { aba, mapa: { PROTOCOLO: { situacao, por, em (texto dd/MM/yyyy HH:mm) } } }
function lerConferidos_() {
  const aba = obterAbaPainel_(CONFERIDO.ABA, CONFERIDO.CABECALHO);
  const mapa = {};
  const total = aba.getLastRow() - 1;
  if (total > 0) {
    const fuso = aba.getParent().getSpreadsheetTimeZone();
    aba.getRange(2, 1, total, 4).getValues().forEach(function (r) {
      const chave = String(r[0] == null ? '' : r[0]).trim().toUpperCase();
      if (!chave) return;
      const em = Object.prototype.toString.call(r[3]) === '[object Date]' ? Utilities.formatDate(r[3], fuso, 'dd/MM/yyyy HH:mm') : String(r[3] || '');
      mapa[chave] = { situacao: String(r[1] || CONFERIDO.SITUACAO), por: String(r[2] || ESTADO_MANUAL.SEM_USUARIO), em: em };
    });
  }
  return { aba: aba, mapa: mapa };
}

// regrava a aba inteira (uma linha por protocolo) e limpa as linhas que sobraram
function gravarConferidos_(aba, mapa) {
  const linhas = Object.keys(mapa).map(function (k) { return [k, mapa[k].situacao, mapa[k].por, mapa[k].em]; });
  const antes = Math.max(aba.getLastRow() - 1, 0);
  if (linhas.length) {
    garantirLinhas_(aba, linhas.length + 1);
    aba.getRange(2, 1, linhas.length, 4).setValues(linhas); // aba em texto puro
  }
  if (antes > linhas.length) aba.getRange(linhas.length + 2, 1, antes - linhas.length, 4).clearContent();
}

function usuarioAtual_() {
  try {
    return Session.getActiveUser().getEmail() || ESTADO_MANUAL.SEM_USUARIO;
  } catch (e) {
    return ESTADO_MANUAL.SEM_USUARIO;
  }
}
