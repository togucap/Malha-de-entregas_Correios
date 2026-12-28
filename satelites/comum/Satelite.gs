/**
 * Motor das planilhas satélite (dez/2026; plano em CLAUDE.md, "Planilhas satélite"). O MESMO arquivo em todo satélite.
 *
 * Cada satélite é um projeto do Apps Script SEPARADO da central (script.google.com > Novo projeto) com quatro arquivos:
 *   Satelite (este, satelites/comum/Satelite.gs), Apoio (satelites/comum/Apoio.gs), Relatorios (cópia sem mudança de
 *   gs/Relatorios.gs) e ConfigSatelite (o do satélite: satelites/anymarket/ConfigSatelite.gs, satelites/protocolos/…).
 * Depois de copiar, executar uma vez instalarSatelite() (autoriza e cria o acionador de 10 min).
 *
 * O que faz: lê o relatório de origem (SATELITE.origem; .csv em partes, .xlsx convertido como na central) só nas colunas
 * de SATELITE.colunas e grava o pacote (SATELITE.destino) com as linhas na ordem do arquivo (distintas, com
 * SATELITE.distintas): texto gzip -> base64 de
 *   { formato, satelite, versao, geradoEm, fonte: { id, nome, atualizado, tamanho }, colunas, ausentes, linhasRelatorio, linhas }
 * e, DEPOIS do conteúdo, a descrição { formato, versao, fonteId, fonteAtualizado, linhas, linhasRelatorio, geradoEm }.
 * Valores: texto, número e sim/não como vêm do relatório; data como { "$d": milissegundos } (a central volta a data).
 * `ausentes` = colunas opcionais ({ nome, opcional: true }) que o relatório não tem (vão vazias).
 * A central (gs/Satelites) usa o pacote quando ele foi gerado do relatório atual; senão lê o relatório como antes.
 *
 * Quando roda: acionador a cada 10 min (executarSatelite). Se o relatório não mudou desde o último pacote, só confere
 * (uma busca no Drive) e sai. Mudou: lê até ~4,5 min por execução; o que leu vai para um arquivo de "parte" na pasta de
 * trabalho e a leitura continua na próxima execução (continuarSatelite em ~1 min, ou o próprio acionador de 10 min se o
 * Google atrasar). No fim junta as partes, grava o pacote e manda as partes para a lixeira. Relatório trocado no meio
 * da leitura: recomeça. Um .xlsx não tem partes: é lido inteiro numa execução (como na central).
 */

// Padrões; o ConfigSatelite de cada satélite define SATELITE (id, nome, origem, colunas, destino e o que mudar daqui)
const SAT_PADRAO = {
  distintas: true,                 // linhas repetidas (todas as colunas iguais) entram uma vez
  pastaPartes: '',                 // vazio = cria "<destino.arquivo>_partes" no Meu Drive de quem executa
  TEMPO_LEITURA_MS: 4.5 * 60 * 1000, // leitura do CSV por execução (o Apps Script encerra aos 6 min)
  JUNTAR_ATE_MS: 2.5 * 60 * 1000,    // a junção das partes só começa na mesma execução se a leitura acabou antes disto
  INTERVALO_MIN: 10,               // acionador recorrente
  ESPERA_CONTINUACAO_MS: 60 * 1000,
  MAX_SEM_AVANCO: 5                // execuções seguidas sem gravar parte: desiste e recomeça do zero na próxima
};

// Configuração do satélite (SATELITE do ConfigSatelite sobre os padrões); lida só dentro das funções
function cfgSat_() {
  if (typeof SATELITE === 'undefined') throw new Error('Falta o arquivo ConfigSatelite (com SATELITE) neste projeto.');
  return Object.assign({}, SAT_PADRAO, SATELITE);
}

function nomeColunaSat_(c) { return typeof c === 'string' ? c : c.nome; }

const SAT_FORMATO = 1;
const SAT_PROP = { ESTADO: 'SAT_ESTADO', ULTIMO: 'SAT_ULTIMO', PASTA: 'SAT_PASTA_PARTES', MSG: 'SAT_ULTIMA_MSG' };
const SAT_FUNCAO = { RECORRENTE: 'executarSatelite', CONTINUAR: 'continuarSatelite' };

/* ---------- Entradas ---------- */

// Executar uma vez depois de copiar os arquivos: cria o acionador de 10 min (e apaga os antigos deste projeto)
function instalarSatelite() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    const f = t.getHandlerFunction();
    if (f === SAT_FUNCAO.RECORRENTE || f === SAT_FUNCAO.CONTINUAR) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger(SAT_FUNCAO.RECORRENTE).timeBased().everyMinutes(cfgSat_().INTERVALO_MIN).create();
  console.log(cfgSat_().nome + ': acionador de ' + cfgSat_().INTERVALO_MIN + ' min criado. Primeira geração agora.');
  trabalhar_(true);
}

// Acionador recorrente
function executarSatelite() { trabalhar_(false); }

// Continuação de uso único (~1 min depois de uma leitura parcial)
function continuarSatelite() {
  removerContinuacao_();
  trabalhar_(false);
}

// Editor: gera o pacote de novo mesmo com o relatório igual
function gerarPacoteAgora() { trabalhar_(true); }

// Editor: situação atual no registro de execuções
function situacaoSatelite() {
  const props = PropertiesService.getScriptProperties();
  const msg = [
    'Última mensagem: ' + (props.getProperty(SAT_PROP.MSG) || '(nenhuma)'),
    'Leitura em andamento: ' + (props.getProperty(SAT_PROP.ESTADO) ? 'sim' : 'não'),
    'Último pacote: ' + (props.getProperty(SAT_PROP.ULTIMO) || '(nenhum)')
  ].join('\n');
  console.log(msg);
  return msg;
}

// Editor: cancela a leitura em andamento (partes para a lixeira); o próximo acionador recomeça se o relatório mudou
function cancelarLeituraSatelite() {
  const props = PropertiesService.getScriptProperties();
  const estado = lerJson_(SAT_PROP.ESTADO);
  if (estado) apagarPartes_(estado.partes);
  props.deleteProperty(SAT_PROP.ESTADO);
  removerContinuacao_();
  registrar_('parado', 'Leitura cancelada no editor.');
}

/* ---------- Trabalho ---------- */

function trabalhar_(forcar) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) { console.log('Outra execução do satélite em andamento.'); return; }
  try {
    return trabalharComTrava_(forcar);
  } catch (e) {
    registrar_('erro', 'Erro: ' + mensagemErro_(e) + ' (o próximo acionador tenta de novo).');
    throw e;
  } finally {
    lock.releaseLock();
  }
}

function trabalharComTrava_(forcar) {
  const inicio = Date.now();
  const cfg = cfgSat_();
  const props = PropertiesService.getScriptProperties();
  const o = cfg.origem;
  const arq = acharArquivoRelatorio_(o.pasta, o.arquivo);
  const atual = { id: arq.getId(), nome: arq.getName(), atualizado: arq.getLastUpdated().getTime(), tamanho: arq.getSize() };

  let estado = lerJson_(SAT_PROP.ESTADO);
  if (estado && (estado.fonte.id !== atual.id || estado.fonte.atualizado !== atual.atualizado)) {
    apagarPartes_(estado.partes);
    estado = null;
    console.log('O relatório mudou durante a leitura: recomeça do início.');
  }
  if (!estado) {
    const ultimo = lerJson_(SAT_PROP.ULTIMO);
    if (!forcar && ultimo && ultimo.fonteId === atual.id && ultimo.fonteAtualizado === atual.atualizado) {
      console.log('Pacote em dia com ' + atual.nome + ' (' + quando_(atual.atualizado) + '): nada a fazer.');
      return;
    }
    estado = { fonte: atual, inicio: inicio, partes: [], retomada: null, linhasRelatorio: 0, lido: false, execucoes: 0, semAvanco: 0 };
  }
  estado.execucoes++;
  estado.semAvanco++;
  if (estado.semAvanco > cfg.MAX_SEM_AVANCO) {
    apagarPartes_(estado.partes);
    props.deleteProperty(SAT_PROP.ESTADO);
    registrar_('erro', cfg.MAX_SEM_AVANCO + ' execuções seguidas sem avanço (encerradas pelo Apps Script?): leitura descartada; recomeça no próximo acionador.');
    return;
  }
  props.setProperty(SAT_PROP.ESTADO, JSON.stringify(estado)); // execução encerrada à força conta como sem avanço

  let linhasAgora = [];
  if (!estado.lido) {
    const vistos = Object.create(null);
    const distintas = cfg.distintas;
    const rel = percorrerRelatorio_(o.pasta, o.arquivo, o.aba, cfg.colunas, function (v) {
      const l = v.map(valorPacote_);
      if (l.every(function (x) { return x === ''; })) return;
      if (distintas) {
        const k = JSON.stringify(l);
        if (vistos[k]) return;
        vistos[k] = 1;
      }
      linhasAgora.push(l);
    }, inicio + cfg.TEMPO_LEITURA_MS, estado.retomada);
    estado.linhasRelatorio = rel.linhas;
    if (!rel.retomada) estado.ausentes = rel.ausentes || [];
    estado.retomada = rel.retomada;
    estado.lido = !rel.retomada;
    const sobra = estado.lido && Date.now() - inicio < cfg.JUNTAR_ATE_MS;
    if (!sobra && linhasAgora.length) { // guarda a parte; a junção fica para a próxima execução
      estado.partes.push(gravarParte_(estado, linhasAgora));
      linhasAgora = [];
    }
    estado.semAvanco = 0;
    if (!sobra) {
      props.setProperty(SAT_PROP.ESTADO, JSON.stringify(estado));
      agendarContinuacao_();
      const pct = rel.retomada ? Math.floor(100 * rel.retomada.posicao / rel.retomada.tamanho) + '% lido' : 'leitura concluída';
      registrar_('andamento', atual.nome + ': ' + pct + ' (' + estado.linhasRelatorio + ' linhas, ' + estado.partes.length + ' parte(s)); continua em ~1 min.');
      return;
    }
  }

  // junção: partes (na ordem) + o que foi lido nesta execução, sem repetir linhas
  const vistos = Object.create(null);
  const linhas = [];
  const juntar = function (lista) {
    lista.forEach(function (l) {
      if (cfg.distintas) {
        const k = JSON.stringify(l);
        if (vistos[k]) return;
        vistos[k] = 1;
      }
      linhas.push(l);
    });
  };
  estado.partes.forEach(function (id) { juntar(lerParte_(id)); });
  juntar(linhasAgora);

  const versao = String(Date.now());
  const pacote = {
    formato: SAT_FORMATO, satelite: cfg.id, versao: versao, geradoEm: Number(versao),
    fonte: estado.fonte, colunas: cfg.colunas.map(nomeColunaSat_), ausentes: estado.ausentes || [], linhasRelatorio: estado.linhasRelatorio, linhas: linhas
  };
  const texto = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(pacote), 'application/json')).getBytes());
  const arquivo = gravarPacote_(texto);
  const desc = { formato: SAT_FORMATO, versao: versao, fonteId: estado.fonte.id, fonteAtualizado: estado.fonte.atualizado,
    linhas: linhas.length, linhasRelatorio: estado.linhasRelatorio, geradoEm: Number(versao) };
  arquivo.setDescription(JSON.stringify(desc)); // por último: a central só confia no pacote com a descrição da mesma versão

  props.setProperty(SAT_PROP.ULTIMO, JSON.stringify(desc));
  props.deleteProperty(SAT_PROP.ESTADO);
  removerContinuacao_();
  apagarPartes_(estado.partes);
  registrar_('ok', 'Pacote gravado: ' + linhas.length + ' linha(s) distinta(s) de ' + estado.linhasRelatorio + ' do ' + estado.fonte.nome +
    ' (' + quando_(estado.fonte.atualizado) + '), ' + Math.round(texto.length / 1024) + ' KB, em ' + estado.execucoes + ' execução(ões).');
}

// Valor do relatório no pacote: texto, número e sim/não como vêm (CSV é só texto); data = { "$d": ms }
function valorPacote_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return isFinite(v) ? v : '';
  if (typeof v === 'boolean') return v;
  if (Object.prototype.toString.call(v) === '[object Date]') return isNaN(v.getTime()) ? '' : { $d: v.getTime() };
  return String(v);
}

/* ---------- Arquivos ---------- */

// Sobrescreve o pacote (mantém o ID); cria se não existir
function gravarPacote_(texto) {
  const d = cfgSat_().destino;
  const pasta = DriveApp.getFolderById(d.pasta);
  const it = pasta.searchFiles('title = "' + d.arquivo.replace(/(["\\])/g, '\\$1') + '" and trashed = false');
  let arquivo = null;
  while (it.hasNext()) {
    const f = it.next();
    if (!arquivo || f.getLastUpdated() > arquivo.getLastUpdated()) arquivo = f;
  }
  if (!arquivo) return pasta.createFile(Utilities.newBlob(texto, 'text/plain', d.arquivo));
  if (texto.length < 9 * 1024 * 1024) {
    arquivo.setContent(texto); // setContent aceita até 10 MB
  } else {
    if (typeof Drive === 'undefined') throw new Error('Pacote com mais de 9 MB: ative o serviço avançado "Drive API" (v3) neste projeto (Serviços > + > Drive API).');
    Drive.Files.update({}, arquivo.getId(), Utilities.newBlob(texto, 'text/plain', d.arquivo), { supportsAllDrives: true });
  }
  return arquivo;
}

function pastaPartes_() {
  if (cfgSat_().pastaPartes) return DriveApp.getFolderById(cfgSat_().pastaPartes);
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(SAT_PROP.PASTA);
  if (id) {
    try { const p = DriveApp.getFolderById(id); if (!p.isTrashed()) return p; } catch (e) { /* apagada: cria outra */ }
  }
  const nova = DriveApp.createFolder(cfgSat_().destino.arquivo + '_partes');
  props.setProperty(SAT_PROP.PASTA, nova.getId());
  return nova;
}

function gravarParte_(estado, linhas) {
  const texto = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(linhas), 'application/json')).getBytes());
  return pastaPartes_().createFile(Utilities.newBlob(texto, 'text/plain', 'parte_' + estado.inicio + '_' + estado.partes.length)).getId();
}

function lerParte_(id) {
  const texto = DriveApp.getFileById(id).getBlob().getDataAsString();
  return JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(texto), 'application/x-gzip')).getDataAsString());
}

function apagarPartes_(ids) {
  (ids || []).forEach(function (id) {
    try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { /* já apagada */ }
  });
}

/* ---------- Acionadores, estado e mensagens ---------- */

function agendarContinuacao_() {
  removerContinuacao_();
  ScriptApp.newTrigger(SAT_FUNCAO.CONTINUAR).timeBased().after(cfgSat_().ESPERA_CONTINUACAO_MS).create();
}

// Apaga os acionadores de continuação (o recorrente fica); uma continuação por vez basta
function removerContinuacao_() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === SAT_FUNCAO.CONTINUAR) ScriptApp.deleteTrigger(t);
  });
}

function lerJson_(prop) {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(prop) || 'null'); } catch (e) { return null; }
}

function registrar_(estado, msg) {
  const texto = quando_(Date.now()) + ' [' + estado + '] ' + msg;
  try { PropertiesService.getScriptProperties().setProperty(SAT_PROP.MSG, texto.slice(0, 8000)); } catch (e) { /* só diagnóstico */ }
  (estado === 'erro' ? console.warn : console.log)(cfgSat_().nome + ': ' + msg);
}

function quando_(ms) {
  return Utilities.formatDate(new Date(Number(ms)), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm');
}
