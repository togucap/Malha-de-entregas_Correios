/**
 * Consulta Jadlog via Intelipost, pelo Web App proxy corporativo.
 * - URL do proxy na Propriedade do script INTELIPOST_PROXY_URL (endereço interno, fora do repositório).
 * - Autenticação: token OAuth de quem executa (ScriptApp.getOAuthToken); o proxy só aceita
 *   contas com acesso ao Web App no domínio corporativo.
 * - Código consultado: "Protocolo" da linha + "RE" (ex.: 4293792261107 -> 4293792261107RE),
 *   só para linhas cuja "Autorização Postagem" é Jadlog (14 dígitos).
 * - Requisição: POST { pedidos: [...] }; resposta: { sucesso, total, dados, erro }
 *   (interpretação em IntelipostParser.gs).
 */

const PROP_INTELIPOST_URL = 'INTELIPOST_PROXY_URL';
const HOST_INTELIPOST = 'https://script.google.com/';

function intelipostConfigurado_() {
  return !!String(PropertiesService.getScriptProperties().getProperty(PROP_INTELIPOST_URL) || '').trim();
}

function urlIntelipost_() {
  const url = String(PropertiesService.getScriptProperties().getProperty(PROP_INTELIPOST_URL) || '').trim();
  if (!url) throw new Error('Cadastre nas Propriedades do script: ' + PROP_INTELIPOST_URL + ' (URL do Web App proxy da Intelipost).');
  if (url.indexOf(HOST_INTELIPOST) !== 0) throw new Error(PROP_INTELIPOST_URL + ' deve começar com ' + HOST_INTELIPOST);
  return url;
}

// "4293792261107" -> "4293792261107RE" (não duplica o sufixo)
function codigoIntelipost_(protocolo) {
  const p = normalizarCodigo_(protocolo);
  if (!p) return '';
  return /RE$/.test(p) ? p : p + 'RE';
}

/**
 * Tela de teste: req = { codigos: texto com códigos separados por vírgula, espaço ou linha }.
 * Devolve a resposta crua { etapa, url, status, body }.
 */
function consultarIntelipost(req) {
  const codigos = String(req && req.codigos || '').split(/[\s,;]+/).map(codigoIntelipost_).filter(Boolean);
  if (!codigos.length) return { etapa: 'Validação', url: '', status: 0, body: 'Informe ao menos um protocolo.' };

  const requisicao = requisicaoIntelipost_(codigos);
  aguardarCotaIntelipost_(codigos.length);
  const resp = UrlFetchApp.fetch(requisicao.url, requisicao);
  return { etapa: 'Intelipost (' + codigos.join(', ') + ')', url: requisicao.url, status: resp.getResponseCode(), body: resp.getContentText() };
}

// Todos os códigos do lote numa única chamada ao proxy (com novas tentativas para 429/5xx)
function consultarIntelipostLote_(codigos) {
  const req = requisicaoIntelipost_(codigos);
  const resp = buscarIntelipost_([req])[0];
  return { etapa: 'Intelipost', url: req.url, status: resp.getResponseCode(), body: resp.getContentText() };
}

// buscarTodos_ respeitando o limite de pedidos por minuto da Intelipost (inclusive nas novas tentativas)
function buscarIntelipost_(reqs) {
  return buscarTodos_(reqs, function (grupo) {
    aguardarCotaIntelipost_(grupo.reduce(function (s, r) { return s + pedidosDaRequisicao_(r); }, 0));
  });
}

function pedidosDaRequisicao_(req) {
  try { return Math.max(1, (JSON.parse(req.payload).pedidos || []).length); } catch (e) { return 1; }
}

/**
 * Limite de consultas à API da Intelipost (dez/2026, recomendação do time da IP: até 600/min; usamos
 * CONFIG.HTTP.INTELIPOST_POR_MINUTO = 300). Janela móvel de 60 s com os pedidos enviados, guardada no
 * CacheService do script (vale entre execuções: tracking OUT/IN, histórico, tela de teste). Se enviar `n`
 * pedidos agora passaria do limite, espera (Utilities.sleep) até os envios mais antigos saírem da janela.
 * Devolve quantos ms esperou (somados em esperaCotaIntelipost_.ms para a mensagem da execução).
 */
const JANELA_INTELIPOST_MS = 60000;
const CHAVE_JANELA_INTELIPOST = 'INTELIPOST_JANELA';
const esperaCotaIntelipost_ = { ms: 0, memoria: null }; // memoria: reserva se o CacheService falhar

function aguardarCotaIntelipost_(n) {
  const limite = Math.max(1, Number(CONFIG.HTTP.INTELIPOST_POR_MINUTO) || 300);
  n = Math.min(Math.max(1, n || 1), limite);
  let esperou = 0;
  for (;;) {
    const agora = Date.now();
    const janela = lerJanelaIntelipost_().filter(function (e) { return agora - e[0] < JANELA_INTELIPOST_MS; })
      .sort(function (a, b) { return a[0] - b[0]; });
    const usados = janela.reduce(function (s, e) { return s + e[1]; }, 0);
    if (usados + n <= limite) {
      janela.push([agora, n]);
      gravarJanelaIntelipost_(janela);
      esperaCotaIntelipost_.ms += esperou;
      return esperou;
    }
    // espera até sair da janela o suficiente para caber `n`
    let sobra = usados + n - limite, libera = agora;
    for (let k = 0; k < janela.length && sobra > 0; k++) {
      sobra -= janela[k][1];
      libera = janela[k][0] + JANELA_INTELIPOST_MS;
    }
    const espera = Math.max(100, libera - agora + 50);
    Utilities.sleep(espera);
    esperou += espera;
  }
}

function lerJanelaIntelipost_() {
  try {
    const v = CacheService.getScriptCache().get(CHAVE_JANELA_INTELIPOST);
    if (v) return JSON.parse(v);
    return esperaCotaIntelipost_.memoria || [];
  } catch (e) {
    return esperaCotaIntelipost_.memoria || [];
  }
}

function gravarJanelaIntelipost_(janela) {
  esperaCotaIntelipost_.memoria = janela;
  try { CacheService.getScriptCache().put(CHAVE_JANELA_INTELIPOST, JSON.stringify(janela), 120); } catch (e) { /* fica a memória */ }
}

function requisicaoIntelipost_(codigos) {
  return {
    url: urlIntelipost_(),
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ pedidos: codigos }),
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  };
}

// Tela de teste: protocolos (já com "RE") das primeiras `quantidade` linhas Jadlog da aba base
function amostraJadlog(quantidade) {
  const aba = obterAba_();
  const cab = CONFIG.PLANILHA.LINHA_CABECALHO;
  const colCodigo = indiceColuna_(aba, CONFIG.PLANILHA.COL_CODIGO);
  const colProtocolo = indiceColuna_(aba, CONFIG.PLANILHA.COL_PROTOCOLO);
  if (!colCodigo || !colProtocolo) {
    throw new Error('Colunas "' + CONFIG.PLANILHA.COL_CODIGO + '" e "' + CONFIG.PLANILHA.COL_PROTOCOLO + '" são necessárias na aba "' + aba.getName() + '".');
  }
  const total = aba.getLastRow() - cab;
  if (total <= 0) return [];

  const codigos = aba.getRange(cab + 1, colCodigo, total, 1).getValues();
  const protocolos = aba.getRange(cab + 1, colProtocolo, total, 1).getValues();
  const amostra = [];
  for (let i = 0; i < total && amostra.length < (quantidade || 3); i++) {
    if (classificarCodigo_(codigos[i][0]) !== TIPO_CODIGO.JADLOG) continue;
    const c = codigoIntelipost_(protocolos[i][0]);
    if (c && amostra.indexOf(c) < 0) amostra.push(c);
  }
  return amostra;
}
