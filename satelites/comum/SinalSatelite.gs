/**
 * Sinais do satélite (dez/2026, pedido do usuário). O MESMO arquivo em todo satélite (como Satelite e Apoio).
 *
 *   HUB --POST { acao: 'iniciarAtualizacao', idPlanilha, callbackUrl }--> doPost deste satélite (App da Web)
 *   -> responde na hora "Recebido com sucesso. Iniciando rotinas..." e agenda sinalSatelite (~1 s; o Google pode atrasar)
 *   -> sinalSatelite roda o motor (trabalhar_ do Satelite.gs): relatório mudou = lê e grava o pacote (com as
 *      continuações de sempre); não mudou = já está em dia
 *   -> no fim de qualquer execução do motor (concluirSinalSatelite_, chamado pelo trabalhar_), com todos os pacotes do
 *      satélite em dia com o relatório atual: avisa o HUB (POST { acao: 'finalizado', idPlanilha, sucesso, mensagem }
 *      no callbackUrl) e a central (POST { acao: 'sateliteAtualizado', satelite, segredo, ok, msg, pacotes } na
 *      SINAL_CENTRAL_URL). A central inicia a cadeia quando todos os satélites avisarem (gs/Sinais).
 * Sem pacote em dia depois de LIMITE_MIN (ex.: relatório não encontrado): avisa os dois com erro (a central não conta).
 * Aviso que não chegou (central fora, HTTP 403…): nova tentativa em cada execução do motor (acionador de 10 min), até
 * MAX_TENTATIVAS.
 *
 * Propriedades do script do satélite (Configurações do projeto > Propriedades do script; nunca no repositório):
 *   SINAL_CENTRAL_URL = URL /exec do App da Web da central (o mesmo link do painel);
 *   SINAL_SEGREDO     = o mesmo texto do SINAL_SEGREDO da central;
 *   SINAL_HUB_URL     = (opcional, recomendado) URL de retorno do HUB: sinal com outro callbackUrl é recusado.
 * Os avisos só vão para endereços https://script.google.com/…/exec (o token de quem executa vai no cabeçalho).
 * Implantar: Implantar > Nova implantação > App da Web, Executar como "Eu", acesso "Qualquer pessoa na organização";
 * a URL /exec vai na coluna C da aba Estrutura do HUB. Mudou este arquivo: Gerenciar implantações > Editar > Nova versão.
 */

const SINAL_SAT = {
  PROP_PEDIDO: 'SAT_SINAL',          // { em, idPlanilha, callbackUrl }: sinal do HUB esperando os pacotes
  PROP_AVISOS: 'SAT_SINAL_AVISOS',   // avisos ainda não entregues { desde, tentativas, hub, central }
  PROP_ULTIMO: 'SAT_SINAL_ULTIMO',   // { em, msg }: diagnóstico (situacaoSinal)
  PROP_CENTRAL: 'SINAL_CENTRAL_URL',
  PROP_SEGREDO: 'SINAL_SEGREDO',
  PROP_HUB: 'SINAL_HUB_URL',
  FUNCAO: 'sinalSatelite',
  LIMITE_MIN: 180,
  MAX_TENTATIVAS: 30,
  MAX_CORPO: 20000
};

/* ---------- Recepção do sinal do HUB (App da Web) ---------- */

function doPost(e) {
  let r;
  try {
    r = receberSinalHub_(e);
  } catch (err) {
    r = { status: 'Erro na recepção: ' + mensagemErro_(err) };
  }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

function receberSinalHub_(e) {
  const corpo = e && e.postData ? String(e.postData.contents || '') : '';
  if (!corpo || corpo.length > SINAL_SAT.MAX_CORPO) return { status: 'Pedido vazio ou grande demais.' };
  let d;
  try { d = JSON.parse(corpo); } catch (err) { return { status: 'JSON inválido.' }; }
  if (!d || d.acao !== 'iniciarAtualizacao') return { status: 'Ação não reconhecida' };

  const props = PropertiesService.getScriptProperties();
  const hub = String(props.getProperty(SINAL_SAT.PROP_HUB) || '').trim();
  const cb = String(d.callbackUrl || '').trim();
  if (cb && !urlSinalValida_(cb)) return { status: 'Recusado: callbackUrl fora de https://script.google.com/…/exec.' };
  if (hub && cb && cb !== hub) return { status: 'Recusado: callbackUrl diferente da SINAL_HUB_URL deste satélite.' };

  props.setProperty(SINAL_SAT.PROP_PEDIDO, JSON.stringify({ em: Date.now(), idPlanilha: String(d.idPlanilha || '').slice(0, 200), callbackUrl: cb || hub }));
  apagarGatilhosSinal_();
  ScriptApp.newTrigger(SINAL_SAT.FUNCAO).timeBased().after(1000).create();
  return { status: 'Recebido com sucesso. Iniciando rotinas...' };
}

// Gatilho de uso único criado pelo doPost
function sinalSatelite() {
  apagarGatilhosSinal_();
  trabalhar_(false); // o motor chama concluirSinalSatelite_ no fim (com a trava); ocupada = a execução em andamento faz
}

function apagarGatilhosSinal_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === SINAL_SAT.FUNCAO) ScriptApp.deleteTrigger(t);
  });
}

/* ---------- Fim: avisa o HUB e a central ---------- */

// Chamado no fim de cada execução do motor (trabalhar_, com a trava do satélite)
function concluirSinalSatelite_() {
  const props = PropertiesService.getScriptProperties();
  const pedido = lerJson_(SINAL_SAT.PROP_PEDIDO);
  if (pedido) {
    const cfg = cfgSat_();
    const pend = [], feitos = [];
    if (props.getProperty(SAT_PROP.FORCAR)) pend.push('geração forçada em andamento');
    pacotesSat_().forEach(function (p) {
      if (props.getProperty(propSat_(p, SAT_PROP.ESTADO))) { pend.push(p.nome + ': leitura em andamento'); return; }
      const ultimo = lerJson_(propSat_(p, SAT_PROP.ULTIMO));
      let arq;
      try { arq = acharArquivoRelatorio_(p.origem.pasta, p.origem.arquivo); } catch (e) { pend.push(p.nome + ': ' + mensagemErro_(e)); return; }
      if (!ultimo || ultimo.fonteId !== arq.getId() || Number(ultimo.fonteAtualizado) < arq.getLastUpdated().getTime()) {
        pend.push(p.nome + ': pacote ainda não gerado do relatório atual');
        return;
      }
      feitos.push({ id: p.id || cfg.id, versao: String(ultimo.versao), linhas: Number(ultimo.linhas) || 0 });
    });
    const venceu = Date.now() - Number(pedido.em) > SINAL_SAT.LIMITE_MIN * 60000;
    if (pend.length && !venceu) {
      console.log('Sinal do HUB esperando: ' + pend.join('; ') + '.');
    } else {
      const ok = !pend.length;
      const msg = ok
        ? 'Pacote(s) em dia: ' + feitos.map(function (f) { return f.id + ' (' + f.linhas + ' linha(s))'; }).join(', ') + '.'
        : 'Sem pacote em dia ' + SINAL_SAT.LIMITE_MIN + ' min depois do sinal: ' + pend.join('; ') + '.';
      props.setProperty(SINAL_SAT.PROP_AVISOS, JSON.stringify({
        desde: Date.now(), tentativas: 0,
        hub: pedido.callbackUrl ? { url: pedido.callbackUrl, corpo: { acao: 'finalizado', idPlanilha: pedido.idPlanilha, sucesso: ok, mensagem: msg } } : null,
        central: { corpo: { acao: 'sateliteAtualizado', satelite: cfg.id, ok: ok, msg: msg, pacotes: feitos } }
      }));
      props.deleteProperty(SINAL_SAT.PROP_PEDIDO);
      console.log(cfg.nome + ': ' + msg);
    }
  }
  entregarAvisosSinal_();
}

// Entrega os avisos pendentes (o que chegou sai da lista; o resto tenta de novo na próxima execução do motor)
function entregarAvisosSinal_() {
  const props = PropertiesService.getScriptProperties();
  const a = lerJson_(SINAL_SAT.PROP_AVISOS);
  if (!a) return;
  const token = ScriptApp.getOAuthToken();
  const notas = [];
  if (a.hub) {
    const r = postSinal_(a.hub.url, a.hub.corpo, token);
    notas.push('HUB: ' + r.msg);
    if (r.ok || r.definitivo) a.hub = null;
  }
  if (a.central) {
    const url = String(props.getProperty(SINAL_SAT.PROP_CENTRAL) || '').trim();
    const segredo = props.getProperty(SINAL_SAT.PROP_SEGREDO);
    if (!url || !segredo) {
      notas.push('central: não avisada (falta SINAL_CENTRAL_URL ou SINAL_SEGREDO nas Propriedades do script)');
      a.central = null;
    } else {
      const r = postSinal_(url, Object.assign({}, a.central.corpo, { segredo: segredo }), token, true);
      notas.push('central: ' + r.msg);
      if (r.ok || r.definitivo) a.central = null;
    }
  }
  a.tentativas = Number(a.tentativas || 0) + 1;
  const fim = !a.hub && !a.central;
  if (fim || a.tentativas >= SINAL_SAT.MAX_TENTATIVAS) props.deleteProperty(SINAL_SAT.PROP_AVISOS);
  else props.setProperty(SINAL_SAT.PROP_AVISOS, JSON.stringify(a));
  const msg = notas.join(' | ') + (fim ? '' : a.tentativas >= SINAL_SAT.MAX_TENTATIVAS ? ' (desistiu depois de ' + a.tentativas + ' tentativas)' : ' (nova tentativa na próxima execução)');
  try { props.setProperty(SINAL_SAT.PROP_ULTIMO, JSON.stringify({ em: Date.now(), msg: msg.slice(0, 2000) })); } catch (e) { /* só diagnóstico */ }
  console.log('Avisos do sinal: ' + msg);
}

// Só https://script.google.com/…/exec (Apps Script): o token de quem executa nunca vai para outro endereço
function urlSinalValida_(url) {
  return /^https:\/\/script\.google\.com\/[A-Za-z0-9_\-./]+\/exec(\?[^\s#]*)?$/.test(String(url || ''));
}

// { ok, definitivo (não adianta repetir), msg }
// central = true: só vale a resposta JSON da central ("Recebido…"/"Recusado…"); outra página (implantação antiga
// sem o doPost, tela de login, erro do Apps Script) não conta como entregue e vai de novo na próxima execução.
function postSinal_(url, corpo, token, central) {
  if (!urlSinalValida_(url)) return { ok: false, definitivo: true, msg: 'endereço recusado (só https://script.google.com/…/exec)' };
  let resp;
  try {
    resp = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(corpo),
      headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true, followRedirects: true
    });
  } catch (e) {
    return { ok: false, msg: 'falha de comunicação (' + mensagemErro_(e) + ')' };
  }
  const status = resp.getResponseCode();
  const texto = String(resp.getContentText() || '');
  if (status !== 200) return { ok: false, msg: 'HTTP ' + status + (status === 401 || status === 403 ? ' (sem acesso ao App da Web: confira "Quem pode acessar" na implantação)' : '') };
  let j = null;
  try { j = JSON.parse(texto); } catch (e) { j = null; }
  const st = j && j.status ? String(j.status) : '';
  if (!st && central) return { ok: false, msg: 'a URL respondeu, mas não é a central com o Sinais (' + textoPaginaSinal_(texto) + '). Confira a SINAL_CENTRAL_URL e se a central foi reimplantada com "Nova versão" depois de acrescentar o script Sinais' };
  if (!st) return { ok: true, msg: 'entregue (HTTP 200)' };
  if (/^Recusado/.test(st)) return { ok: false, definitivo: true, msg: st.slice(0, 300) };
  // HUB responde ao "finalizado" com "Confirmação…" (dez/2026, ajuste do usuário); a central, com "Recebido…"
  const aceito = central ? /^Recebido/.test(st) : /^(Recebido|Confirmação)/.test(st);
  return { ok: aceito, definitivo: !aceito, msg: st.slice(0, 300) };
}

// Trecho legível da página recebida (sem HTML), para o diagnóstico
function textoPaginaSinal_(texto) {
  const t = String(texto || '');
  const titulo = (t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const corpo = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const r = (titulo.trim() && corpo.indexOf(titulo.trim()) !== 0 ? titulo.trim() + ': ' : '') + corpo;
  return r ? 'página: "' + r.slice(0, 160) + (r.length > 160 ? '…' : '') + '"' : 'resposta vazia';
}

/* ---------- Editor ---------- */

// Situação dos sinais no registro de execuções
function situacaoSinal() {
  const props = PropertiesService.getScriptProperties();
  const pedido = lerJson_(SINAL_SAT.PROP_PEDIDO);
  const avisos = lerJson_(SINAL_SAT.PROP_AVISOS);
  const ultimo = lerJson_(SINAL_SAT.PROP_ULTIMO);
  const msg = [
    'Sinal do HUB esperando os pacotes: ' + (pedido ? 'sim, desde ' + quando_(pedido.em) : 'não') + '.',
    'Avisos não entregues: ' + (avisos ? (avisos.hub ? 'HUB ' : '') + (avisos.central ? 'central ' : '') + '(' + avisos.tentativas + ' tentativa(s))' : 'nenhum') + '.',
    'Último envio: ' + (ultimo ? quando_(ultimo.em) + ' — ' + ultimo.msg : '(nenhum)') + '.',
    'SINAL_CENTRAL_URL: ' + (props.getProperty(SINAL_SAT.PROP_CENTRAL) ? 'configurada' : 'FALTA') +
      '; SINAL_SEGREDO: ' + (props.getProperty(SINAL_SAT.PROP_SEGREDO) ? 'configurado' : 'FALTA') +
      '; SINAL_HUB_URL: ' + (props.getProperty(SINAL_SAT.PROP_HUB) ? 'configurada' : '(não usada: aceita qualquer callback do script.google.com)') + '.'
  ].join('\n');
  console.log(msg);
  return msg;
}

// Teste sem o HUB: faz de conta que chegou um sinal (sem callback) e roda o motor agora; a central é avisada
function simularSinalHub() {
  PropertiesService.getScriptProperties().setProperty(SINAL_SAT.PROP_PEDIDO, JSON.stringify({ em: Date.now(), idPlanilha: 'teste', callbackUrl: '' }));
  trabalhar_(false);
  return situacaoSinal();
}
