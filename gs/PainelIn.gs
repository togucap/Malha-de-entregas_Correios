/**
 * Dados da tela "Acompanhamento - IN" (dez/2026): linhas da aba base SEM Parceiro_Nome (62 mil em dez/2026),
 * separadas dos dados do OUT (gs/PainelDados) para o painel do OUT continuar leve:
 * - aba oculta **Painel_JSON_IN** (mesmo formato do Painel_JSON: A1 = meta, A2… = JSON gzip/base64 em pedaços);
 * - aba oculta **Registro_Alteracoes_IN** (conjunto "base", chave Protocolo), com nº próprio;
 * - o navegador (js/DadosPainelIn) só pede estes dados quando a tela IN é aberta, e confere a cada 30 s só com ela aberta.
 * Enquanto ninguém abrir a tela (sem PAINEL_IN_VERSAO), nada é registrado nem regerado (painelInAtivo_).
 * Quem grava: lotes do tracking do IN (registrarLinhasBaseSeguro_ com segmento 'in'), edição manual na base
 * (onEdit, gs/PainelDados), fim de cada execução do tracking do IN (regerarPainelNoTracking_, se couber no tempo),
 * importação/cruzamentos (regerarPainelInSeguro_ junto com o OUT), acionador manterPainelIn (a cada 30 min) e o menu
 * Correios › "Regerar dados do painel IN".
 * Mesmas regras do OUT: finalizados (statusFinalizado_) com Data Ocorrencia de mais de 25 dias ficam só no total
 * (por transporte) e na busca "Buscar nos finalizados antigos" (painelBuscarAntigosIn) — exceto os entregues sem "Sim"
 * na Entrada_Lista (coluna "Entregue" da vista Devoluções, dez/2026: ficam até entrar na Lista MSPC).
 * A vista Devoluções (gs/Devolucoes, js/TelaDevolucoes) usa estes mesmos dados (config.devolucoes, conferido).
 */

const PAINEL_IN = {
  ABA_JSON: 'Painel_JSON_IN',
  ABA_REGISTRO: 'Registro_Alteracoes_IN',
  CABECALHO_REGISTRO: ['nº', 'quando', 'conjunto', 'ação', 'chave', 'dados', 'origem'],
  VERSAO_PROP: 'PAINEL_IN_VERSAO',
  INCLUIDO_PROP: 'PAINEL_IN_ULTIMO_NUM',
  SEQ_PROP: 'PAINEL_IN_REG_SEQ',
  PENDENTE_PROP: 'PAINEL_IN_PENDENTE',
  DURACAO_PROP: 'PAINEL_IN_DURACAO_MS',
  CACHE: 'PAINEL_IN_',
  MANUTENCAO: 'manterPainelIn',
  MANUTENCAO_MIN: 30,
  PEDACO: 45000,
  FORMATO: 1,
  // = CODIGO_DADOS de js/DadosPainelIn (subir os dois quando o conteúdo do JSON mudar); 2 = vista Devoluções, 3 = coluna Finalizados da Devoluções,
  // 4 = entregue com assistência técnica em Finalizados (config.devolucoes.finalizaAssistencia), 5 = nome da assistência
  // (coluna Assistencia_Tecnica_Nome, só para a Devoluções)
  // (config.devolucoes, seção conferido, entregues sem Lista MSPC mantidos)
  CODIGO: 5,
  // Vista Devoluções: entregue sem "Sim" na Entrada_Lista fica no JSON até entrar na Lista MSPC. 0 = sem limite;
  // N = só os entregues com Data Ocorrencia dos últimos N dias (usar se o JSON do IN ficar grande demais)
  DIAS_ENTREGUE_SEM_LISTA: 0
};

// A tela IN já foi aberta alguma vez (há dados gerados)? Sem isso, o tracking e as edições não mantêm o IN.
function painelInAtivo_() {
  try { return !!PropertiesService.getScriptProperties().getProperty(PAINEL_IN.VERSAO_PROP); } catch (e) { return false; }
}

/* ---------- Chamadas da tela (google.script.run) ---------- */

/** Igual a painelDadosSincronizar, para os dados do IN. Primeiro acesso: gera o JSON na hora. */
function painelInSincronizar(versaoCliente, ultimoNumCliente) {
  return comNovaTentativa_(function () {
    const props = PropertiesService.getScriptProperties();
    let versao = props.getProperty(PAINEL_IN.VERSAO_PROP);
    if (!versao) {
      regerarPainelInComTrava_('primeiro acesso', 60000);
      versao = props.getProperty(PAINEL_IN.VERSAO_PROP);
      if (!versao) throw new Error('Os dados do IN ainda estão sendo preparados. Tente de novo em instantes.');
    }
    const seq = Number(props.getProperty(PAINEL_IN.SEQ_PROP) || 0);
    if (String(versaoCliente || '') !== versao) {
      const snap = lerJsonPainel_(versao, PAINEL_IN);
      return JSON.stringify({
        tipo: 'completo', versao: snap.meta.versao, ultimoNum: seq, meta: snap.meta, dados: snap.dados,
        alteracoes: lerAlteracoesRapido_(snap.meta.ultimoNum, seq, PAINEL_IN)
      });
    }
    if (Number(ultimoNumCliente || 0) < seq) {
      return JSON.stringify({ tipo: 'alteracoes', versao: versao, ultimoNum: seq, alteracoes: lerAlteracoesRapido_(Number(ultimoNumCliente || 0), seq, PAINEL_IN) });
    }
    return JSON.stringify({ tipo: 'nada', versao: versao, ultimoNum: seq });
  });
}

/** Dados do IN gerados por uma versão anterior (código menor): o navegador pede uma vez por abertura para regerar. */
function painelInAtualizarFormato() {
  try {
    const aba = obterAbaPainel_(PAINEL_IN.ABA_JSON, null);
    let meta = {};
    try { meta = JSON.parse(String(aba.getRange(1, 1).getValue() || '{}')); } catch (e) { meta = {}; }
    if (Number(meta.codigo || 0) >= PAINEL_IN.CODIGO) {
      return JSON.stringify({ ok: true, regerado: false, msg: 'Os dados do IN já são da versão atual (gerados em ' + meta.geradoEm + ').' });
    }
    return JSON.stringify({ ok: true, regerado: true, msg: regerarPainelInComTrava_('dados de versão antiga (painel)', 60000) });
  } catch (e) {
    return JSON.stringify({ ok: false, regerado: false, msg: mensagemErro_(e) });
  }
}

// Navegador sem DecompressionStream: o JSON já descomprimido
function painelInTexto() {
  return comNovaTentativa_(function () {
    const versao = PropertiesService.getScriptProperties().getProperty(PAINEL_IN.VERSAO_PROP);
    if (!versao) throw new Error('Os dados do IN ainda não foram gerados.');
    const snap = lerJsonPainel_(versao, PAINEL_IN);
    return Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(snap.dados), 'application/x-gzip')).getDataAsString('UTF-8');
  });
}

// Busca nos finalizados do IN que ficaram fora do JSON pelo corte de 25 dias (mesmo formato de painelBuscarAntigos)
function painelBuscarAntigosIn(termo) {
  return buscarAntigosPainel_(termo, 'in');
}

/* ---------- Menu e acionador ---------- */

function menuRegerarPainelIn() {
  const ss = SpreadsheetApp.getActive();
  ss.toast('Regerando os dados do painel IN...', 'Correios', 10);
  try {
    ss.toast(regerarPainelInComTrava_('menu', 30000), 'Correios', 20);
  } catch (e) {
    ss.toast(mensagemErro_(e), 'Correios – erro', 30);
  }
}

// Acionador a cada 30 min (criado na primeira regeneração do IN): regera só se houver o que incluir
function manterPainelIn() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty(PAINEL_IN.VERSAO_PROP)) return;
  const seq = Number(props.getProperty(PAINEL_IN.SEQ_PROP) || 0);
  const incluido = Number(props.getProperty(PAINEL_IN.INCLUIDO_PROP) || 0);
  if (seq <= incluido && !props.getProperty(PAINEL_IN.PENDENTE_PROP)) return;
  try {
    console.log(regerarPainelInComTrava_('manutenção', 1000));
  } catch (e) {
    console.warn('Manutenção dos dados do painel IN: ' + mensagemErro_(e)); // ocupado: fica para a próxima
  }
}

function regerarPainelInComTrava_(motivo, esperaMs) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(esperaMs)) throw new Error(MSG_OCUPADO);
  try {
    return regerarPainelIn_(motivo);
  } finally {
    lock.releaseLock();
  }
}

// Para quem já grava na base (importação, cruzamentos, tracking do IN): só se a tela IN estiver em uso; nunca interrompe
function regerarPainelInSeguro_(motivo) {
  if (!painelInAtivo_()) return null;
  try {
    const msg = regerarPainelIn_(motivo);
    console.log(msg);
    return msg;
  } catch (e) {
    console.warn('Painel_JSON_IN não regerado (' + motivo + '): ' + mensagemErro_(e));
    marcarPainelPendente_(PAINEL_IN);
    return null;
  }
}

// Base regravada por um processo longo (importação, relatórios): o IN fica para a manutenção, sem gastar o tempo de quem chamou
function marcarPainelInPendente_() {
  // índice do Recebimento (gs/Recebimento): protocolos/códigos/parceiros podem ter mudado
  if (typeof marcarIndiceRecebimentoPendente_ === 'function') marcarIndiceRecebimentoPendente_(true);
  if (painelInAtivo_()) marcarPainelPendente_(PAINEL_IN);
}

/* ---------- Regeneração ---------- */

/** Monta e grava o JSON da tela IN. Quem chama já tem a trava do script. Devolve o resumo. */
function regerarPainelIn_(motivo) {
  const inicio = Date.now();
  const props = PropertiesService.getScriptProperties();
  const seq = Number(props.getProperty(PAINEL_IN.SEQ_PROP) || 0);

  const dados = montarJsonPainelIn_();
  const texto = JSON.stringify(dados);
  const b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(texto, 'application/json')).getBytes());
  const pedacos = [];
  for (let i = 0; i < b64.length; i += PAINEL_IN.PEDACO) pedacos.push(b64.slice(i, i + PAINEL_IN.PEDACO));
  const meta = {
    versao: String(Date.now()), geradoEm: dados.geradoEm, ultimoNum: seq, pedacos: pedacos.length, tamanho: b64.length,
    bytesJson: texto.length, linhasBase: dados.base.linhas.length, entreguesSemLista: dados.totais.entreguesSemLista,
    codigo: PAINEL_IN.CODIGO, motivo: motivo || ''
  };

  // bloco novo por cima e só depois limpa o que sobrou (quem lê no meio vê o antigo ou o novo)
  const aba = obterAbaPainel_(PAINEL_IN.ABA_JSON, null);
  const bloco = [[JSON.stringify(meta)]].concat(pedacos.map(function (p) { return ['P' + p]; }));
  garantirLinhas_(aba, bloco.length);
  aba.getRange(1, 1, bloco.length, 1).setValues(bloco);
  if (aba.getLastRow() > bloco.length) aba.getRange(bloco.length + 1, 1, aba.getLastRow() - bloco.length, 1).clearContent();

  try {
    // cede a vez às ações do painel (dez/2026): ocupada → fica para a próxima regeneração
    comTravaRegistro_(TRAVA_REGISTRO.ESPERA_FUNDO_MS, function () { limparRegistroPainel_(seq, PAINEL_IN); }, 'Limpeza do registro do IN (regeneração do painel IN)');
  } catch (e) {
    console.warn('Registro_Alteracoes_IN não limpo (fica para a próxima regeneração): ' + mensagemErro_(e));
  }
  guardarJsonNoCache_(meta, pedacos, PAINEL_IN);
  props.setProperties({ [PAINEL_IN.VERSAO_PROP]: meta.versao, [PAINEL_IN.INCLUIDO_PROP]: String(seq), [PAINEL_IN.DURACAO_PROP]: String(Date.now() - inicio) });
  props.deleteProperty(PAINEL_IN.PENDENTE_PROP);
  try { garantirManutencaoPainel_(PAINEL_IN); } catch (e) { console.warn('Acionador manterPainelIn não criado: ' + mensagemErro_(e)); }

  return 'Painel_JSON_IN regerado (' + (motivo || '-') + '): ' + meta.linhasBase + ' linha(s) do IN (' +
    dados.totais.entreguesSemLista + ' entregue(s) sem Lista MSPC), ' +
    Math.round(b64.length / 1024) + ' KB em ' + pedacos.length + ' célula(s), ' +
    dados.totais.finalizadosFora + ' finalizado(s) antigo(s) só no total, em ' + ((Date.now() - inicio) / 1000).toFixed(1) + ' s.' +
    (dados.erroDevolucoes ? ' Vista Devoluções sem regras: ' + dados.erroDevolucoes : '');
}

/** O JSON da tela IN (lê a base uma vez). */
function montarJsonPainelIn_() {
  const aba = obterAba_();
  const fuso = aba.getParent().getSpreadsheetTimeZone();
  const ctx = contextoBasePainel_(aba, 'in');
  const sec = secaoBasePainel_(aba, ctx, fuso);
  // finalizados manualmente (feitos nos kanbans; raro no IN): só os protocolos que estão nesta tela
  const manual = {};
  Object.keys(ctx.manual).forEach(function (k) { if (sec.noPainel[k]) manual[k] = publicoManual_(ctx.manual[k]); });
  // conferido (coluna "Em transporte" da Devoluções; gs/EstadoManual): só dos protocolos que estão nesta tela
  const conferido = {};
  try {
    const mapa = lerConferidos_().mapa;
    Object.keys(mapa).forEach(function (k) {
      if (sec.noPainel[k]) conferido[k] = { situacao: mapa[k].situacao, por: mapa[k].por, em: mapa[k].em };
    });
  } catch (e) {
    console.warn('Painel_JSON_IN: conferidos não lidos: ' + mensagemErro_(e));
  }
  // regras da vista Devoluções (gs/Devolucoes); script ausente não derruba a tela Acompanhamento - IN
  let devolucoes = null, erroDevolucoes = '';
  if (typeof KANBAN_DEVOLUCOES === 'undefined') erroDevolucoes = 'script Devolucoes ausente no projeto';
  else devolucoes = { kanban: KANBAN_DEVOLUCOES, problema: STATUS_PROBLEMA_DEVOLUCOES, encerrados: ENCERRADOS_DEVOLUCOES,
    finalizaAssistencia: assistenciaFinalizaDevolucoes_() };
  return {
    formato: PAINEL_IN.FORMATO,
    codigo: PAINEL_IN.CODIGO,
    geradoEm: Utilities.formatDate(new Date(), fuso, 'dd/MM/yyyy HH:mm'),
    diasFinalizados: PAINEL_DADOS.DIAS_FINALIZADOS,
    config: {
      finais: STATUS_FINAIS,
      marcaExpirado: MARCA_RASTREIO_EXPIRADO,
      entrega: STATUS_ENTREGA,
      rotulos: ROTULOS_ACOMPANHAMENTO_OUT,
      devolucoes: devolucoes // vista Devoluções (gs/Devolucoes); null se o script faltar
    },
    erroDevolucoes: erroDevolucoes,
    base: { colunas: ctx.nomes, chave: 'Protocolo', linhas: sec.linhas },
    manual: manual,
    conferido: conferido,
    duplicidades: sec.duplicidades,
    totais: { finalizadosFora: sec.fora, finalizadosForaPorTransporte: sec.foraPorGrupo, entreguesSemLista: sec.entreguesSemLista,
      finalizadosForaDevolucoes: sec.finalizadosForaDevolucoes },
    faltando: { base: COLUNAS_ACOMPANHAMENTO_IN.filter(function (c, k) { return ctx.pos[k] < 0 && !ctx.calculada[k]; }) } // o nome da assistência sai da Assistencia_Tecnica
  };
}
