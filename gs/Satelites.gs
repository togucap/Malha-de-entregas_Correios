/**
 * Planilhas satélite (dez/2026, piloto do Anymarket; plano em CLAUDE.md, "Planilhas satélite").
 *
 * Um satélite é outro projeto do Apps Script (pasta satelites/ do repositório) que lê um relatório pesado do Drive
 * no seu tempo e grava um PACOTE pronto no Drive. A central usa o pacote no lugar do relatório quando ele está em dia
 * com o relatório; senão lê o relatório como sempre (nada fica pior do que antes).
 *
 * Contrato do pacote (formato 1): arquivo de texto (gzip -> base64), sobrescrito a cada geração, com
 *   { formato, satelite, versao, geradoEm, fonte: { id, nome, atualizado, tamanho }, colunas, linhasRelatorio, linhas }
 * linhas = as linhas distintas do relatório só nas colunas do pacote, na ordem do arquivo (linha repetida conta uma vez:
 * o "primeiro valor preenchido" dos cruzamentos dá o mesmo resultado). A descrição do arquivo, gravada DEPOIS do
 * conteúdo, repete { formato, versao, fonteId, fonteAtualizado, linhas, linhasRelatorio, geradoEm }: a central confere
 * a descrição sem baixar o pacote e, depois de baixar, confere se a versão de dentro é a mesma (diferente = gravação
 * em andamento: usa o relatório).
 *
 * Em dia = o pacote foi gerado do mesmo arquivo do relatório (mesmo ID) com a mesma data de atualização (ou mais nova).
 * Atrasado = o relatório mudou depois do pacote: a central lê o relatório (usarAtrasado: false, padrão do piloto).
 *
 * Quem usa: os cruzamentos com `satelite: '<id>'` (Cruzamentos.gs e CruzamentoShopee.gs), no começo de uma leitura
 * (rodada retomada no meio do CSV continua pelo CSV), a importação de protocolos (Importacao.gs, satelite: 'protocolos')
 * e a importação da Base_Correios (BaseCorreios.gs, satelite: 'correios'; fase 3).
 * Valores do pacote: texto, número, sim/não e data ({ "$d": ms } -> Date), como o relatório entregaria.
 */

const SATELITES = {
  anymarket: {
    nome: 'Satélite Anymarket',
    pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe', // a mesma pasta do Consolidado_Anymarket_OUT
    arquivo: 'Satelite_Anymarket',              // nome do pacote (sem extensão), gravado pelo satélite
    fonte: 'satelite',                         // 'satelite' = usa o pacote em dia; 'drive' = sempre o relatório (desliga o piloto)
    usarAtrasado: false                        // true = usa o pacote mesmo com o relatório mais novo (dados um pouco antigos)
  },
  protocolos: {
    nome: 'Satélite Protocolos',
    pasta: '1ToW75FtXeEYTDGD7261WAuze8Af-t3rB', // a mesma pasta do Consolidado_Protocolos
    arquivo: 'Satelite_Protocolos',
    fonte: 'satelite',
    usarAtrasado: false
  },
  // fase 3 (dez/2026): um projeto satélite ("Satélite Correios e assistência") grava os três pacotes abaixo
  correios: {
    nome: 'Satélite Correios (Consolidado_Correios)',
    pasta: '1bm1oo_pf5nuay-DWKm_ZWfyGF7ChnZI2', // a mesma pasta do Consolidado_Correios
    arquivo: 'Satelite_Correios',
    fonte: 'satelite',
    usarAtrasado: false
  },
  ordemServico: {
    nome: 'Satélite Ordem de serviço',
    pasta: '15e1QbjoUii-tvNa180pwRcAKJTyxQlkP', // a mesma pasta do Relatorio Ordem de Serviço - Consolidado
    arquivo: 'Satelite_OrdemServico',
    fonte: 'satelite',
    usarAtrasado: false
  },
  listaMspc: {
    nome: 'Satélite Lista MSPC',
    pasta: '12d0yusktFNnojVKtxlLHGXGUiE-7ivNc', // a mesma pasta da Lista MSPC
    arquivo: 'Satelite_ListaMSPC',
    fonte: 'satelite',
    usarAtrasado: false
  }
};

const SATELITE_FORMATO = 1;
const SATELITE_PROP_USO = 'SATELITE_USO_'; // + id: último uso pela central { em, ok, msg } (diagnóstico)

// Pacote já baixado nesta execução (id|versao -> pacote): os cruzamentos do Pedido e o da base leem o mesmo
const SATELITE_MEMO_ = {};

/**
 * O pacote pode ser usado agora? Só a descrição do arquivo, sem baixar o pacote (fase 4: também a luz do painel e a
 * etapa do Pedido na cadeia). Devolve { ok (em dia, ou atrasado com usarAtrasado), motivo, silencioso, desligado,
 * semPacote, atrasado, cfg, arq, desc, emDia, rel, relAtualizado }. Lança só em erro do Drive (ex.: sem acesso).
 */
function descricaoPacoteSatelite_(id, c) {
  const cfg = SATELITES[id];
  if (!cfg) return { ok: false, motivo: 'satélite "' + id + '" não configurado (gs/Satelites)' };
  if (cfg.fonte !== 'satelite') return { ok: false, silencioso: true, desligado: true, cfg: cfg, motivo: cfg.nome + ' desligado (fonte: drive)' };
  const fuso = Session.getScriptTimeZone();
  const quando = function (ms) { return ms ? Utilities.formatDate(new Date(Number(ms)), fuso, 'dd/MM HH:mm') : '?'; };
  const rel = acharArquivoRelatorio_(c.pasta, c.arquivo);
  const relId = rel.getId();
  const relAtualizado = rel.getLastUpdated().getTime();
  const r = { ok: false, cfg: cfg, rel: rel, relAtualizado: relAtualizado };
  const arq = acharArquivoSatelite_(cfg);
  if (!arq) return Object.assign(r, { semPacote: true, motivo: 'pacote "' + cfg.arquivo + '" ainda não gerado pelo ' + cfg.nome });
  r.arq = arq;
  let desc = null;
  try { desc = JSON.parse(arq.getDescription() || 'null'); } catch (e) { desc = null; }
  if (!desc || !desc.versao) return Object.assign(r, { motivo: 'pacote sem descrição (gravação em andamento ou satélite antigo)' });
  r.desc = desc;
  if (desc.formato !== SATELITE_FORMATO) return Object.assign(r, { motivo: 'pacote no formato ' + desc.formato + ' (a central lê o ' + SATELITE_FORMATO + ')' });
  r.emDia = desc.fonteId === relId && Number(desc.fonteAtualizado) >= relAtualizado;
  if (!r.emDia && !cfg.usarAtrasado) {
    return Object.assign(r, { atrasado: true, motivo: 'pacote atrasado (relatório atualizado em ' + quando(relAtualizado) + ', pacote do relatório de ' +
      quando(desc.fonteAtualizado) + (desc.fonteId === relId ? '' : ', outro arquivo') + ')' });
  }
  r.ok = true;
  return r;
}

/**
 * Pacote do satélite para o cruzamento c, com as colunas pedidas (nomes do relatório, na ordem).
 * Devolve { ok: true, nome, linhasRelatorio, nota, percorrer(aoLer) } ou { ok: false, motivo, silencioso }.
 * Nunca lança: qualquer falha vira { ok: false } e a central lê o relatório.
 */
function pacoteSatelite_(id, c, colunas) {
  const fuso = Session.getScriptTimeZone();
  const quando = function (ms) { return ms ? Utilities.formatDate(new Date(Number(ms)), fuso, 'dd/MM HH:mm') : '?'; };
  try {
    const d = descricaoPacoteSatelite_(id, c);
    if (!d.ok) return { ok: false, silencioso: !!d.silencioso, motivo: d.motivo };
    const cfg = d.cfg, arq = d.arq, desc = d.desc, emDia = d.emDia, relAtualizado = d.relAtualizado;
    const memo = id + '|' + desc.versao;
    let p = SATELITE_MEMO_[memo];
    if (!p) {
      const texto = arq.getBlob().getDataAsString();
      p = JSON.parse(Utilities.ungzip(Utilities.newBlob(Utilities.base64Decode(texto), 'application/x-gzip')).getDataAsString());
      if (!p || String(p.versao) !== String(desc.versao)) return { ok: false, motivo: 'pacote sendo gravado agora (versão do arquivo diferente da descrição)' };
      if (p.formato !== SATELITE_FORMATO || !Array.isArray(p.colunas) || !Array.isArray(p.linhas)) return { ok: false, motivo: 'pacote inválido' };
      SATELITE_MEMO_[memo] = p;
    }
    // coluna pedida: no pacote (posição) ou ausente do relatório (só as opcionais; vazia, como no relatório)
    const norm = p.colunas.map(normalizarTexto_);
    const ausentesRel = (p.ausentes || []).map(normalizarTexto_);
    const nomeCol = function (col) { return typeof col === 'string' ? col : col.nome; };
    const idx = colunas.map(function (col) { return norm.indexOf(normalizarTexto_(nomeCol(col))); });
    const ausentes = [];
    const faltam = [];
    colunas.forEach(function (col, k) {
      const nome = nomeCol(col);
      const fora = ausentesRel.indexOf(normalizarTexto_(nome)) >= 0;
      if (idx[k] >= 0 && !fora) return;
      if (fora && typeof col !== 'string' && col.opcional) { idx[k] = -1; ausentes.push(nome); return; }
      faltam.push(nome + (fora ? ' (não está no relatório)' : ''));
    });
    if (faltam.length) return { ok: false, motivo: 'pacote sem a(s) coluna(s) ' + faltam.join(', ') };

    return {
      ok: true,
      nome: (p.fonte && p.fonte.nome) || c.arquivo,
      linhasRelatorio: Number(p.linhasRelatorio) || p.linhas.length,
      ausentes: ausentes,
      nota: 'via ' + cfg.nome + ' (pacote de ' + quando(p.geradoEm) + ', ' + p.linhas.length + ' linha(s)' + (p.distintas === false ? '' : ' distinta(s)') +
        (emDia ? '' : '; ATRASADO: relatório atualizado em ' + quando(relAtualizado)) + ')',
      percorrer: function (aoLer) {
        for (let i = 0; i < p.linhas.length; i++) {
          const l = p.linhas[i];
          aoLer(idx.map(function (k) { return valorDoPacote_(k < 0 ? '' : l[k]); }));
        }
      }
    };
  } catch (e) {
    return { ok: false, motivo: mensagemErro_(e) };
  }
}

/**
 * Leitura de um cruzamento pelo satélite ou, sem pacote em dia, pelo relatório (Relatorios.gs).
 * Mesmo retorno de percorrerRelatorio_ + nota (texto para a mensagem do cruzamento).
 */
function percorrerComSatelite_(c, colunas, aoLer, prazo, retomada) {
  if (c.satelite && !retomada) {
    const p = pacoteSatelite_(c.satelite, c, colunas);
    anotarUsoSatelite_(c.satelite, p);
    if (p.ok) {
      p.percorrer(aoLer);
      return { nome: p.nome, linhas: p.linhasRelatorio, retomada: null, ausentes: p.ausentes, nota: p.nota };
    }
    return comNotaSatelite_(percorrerRelatorio_(c.pasta, c.arquivo, c.aba, colunas, aoLer, prazo, retomada),
      p.silencioso ? '' : 'lido do relatório: ' + p.motivo);
  }
  // CSV retomado: a nota da primeira parte segue na retomada até o fim da leitura
  return comNotaSatelite_(percorrerRelatorio_(c.pasta, c.arquivo, c.aba, colunas, aoLer, prazo, retomada),
    retomada && retomada.notaSatelite || '');
}

function comNotaSatelite_(r, nota) {
  if (nota) {
    r.nota = nota;
    if (r.retomada) r.retomada.notaSatelite = nota;
  }
  return r;
}

function anotarUsoSatelite_(id, p) {
  try {
    PropertiesService.getScriptProperties().setProperty(SATELITE_PROP_USO + id,
      JSON.stringify({ em: Date.now(), ok: !!p.ok, msg: p.ok ? p.nota : p.motivo }));
  } catch (e) { /* só diagnóstico */ }
  try { CacheService.getScriptCache().remove(SATELITES_PAINEL.CACHE); } catch (e) { /* a luz relê em até 10 min */ }
}

// Valor do pacote -> valor como o relatório entregaria (data guardada como { $d: ms })
function valorDoPacote_(v) {
  if (v == null) return '';
  if (typeof v === 'object') return v.$d != null ? new Date(Number(v.$d)) : '';
  return v;
}

// Pacote do satélite na pasta (o atualizado mais recentemente, se houver mais de um com o nome)
function acharArquivoSatelite_(cfg) {
  const pasta = DriveApp.getFolderById(cfg.pasta);
  const it = pasta.searchFiles('title = "' + String(cfg.arquivo).replace(/(["\\])/g, '\\$1') + '" and trashed = false');
  let escolhido = null;
  while (it.hasNext()) {
    const f = it.next();
    if (!escolhido || f.getLastUpdated() > escolhido.getLastUpdated()) escolhido = f;
  }
  return escolhido;
}

/* ---------- Situação dos satélites (menu "Conferir satélites" e luz por satélite no painel, fase 4) ---------- */

const SATELITES_PAINEL = {
  CACHE: 'SATELITES_SITUACAO', // CacheService: a vista Cruzamentos relê a cada 10-60 s; o Drive só a cada CACHE_S
  CACHE_S: 600,
  ESPERA_MIN: 60               // relatório novo há menos que isso: "o satélite está lendo" (laranja); depois, violeta
};

// Processos da central que usam o satélite (cruzamentos, cruzamentos do Pedido, importações)
function usuariosSatelite_(id) {
  return CRUZAMENTOS.concat(typeof CRUZ_PEDIDO !== 'undefined'
    ? Object.keys(CRUZ_PEDIDO).map(function (k) { return CRUZ_PEDIDO[k].cruzamento; }) : [])
    .concat(typeof IMPORTACAO_PROTOCOLOS !== 'undefined' ? [Object.assign({ rotulo: 'Importação de protocolos' }, IMPORTACAO_PROTOCOLOS)] : [])
    .concat(typeof BASE_CORREIOS !== 'undefined' ? [Object.assign({ rotulo: 'Importação da Base_Correios' }, BASE_CORREIOS)] : [])
    .filter(function (c) { return c.satelite === id; });
}

/**
 * Situação de um satélite, só pela descrição do pacote (sem baixar): { id, nome, estado (luz: '' | ok | aguardando |
 * alerta | erro), titulo, pacote, relatorio, uso, usadoPor }. Nunca lança.
 */
function situacaoSatelite_(id) {
  const cfg = SATELITES[id];
  const fuso = Session.getScriptTimeZone();
  const quando = function (ms) { return ms ? Utilities.formatDate(new Date(Number(ms)), fuso, 'dd/MM/yyyy HH:mm') : '?'; };
  const usados = usuariosSatelite_(id);
  const s = { id: id, nome: cfg.nome, estado: '', titulo: '', pacote: '', relatorio: '', uso: '',
    usadoPor: usados.map(function (c) { return c.rotulo || c.id; }) };
  try {
    if (!usados.length) {
      s.titulo = 'Nenhum processo da central usa este satélite (scripts da central antigos?)';
    } else {
      const d = descricaoPacoteSatelite_(id, usados[0]);
      if (d.rel) s.relatorio = d.rel.getName() + ' atualizado em ' + quando(d.relAtualizado) + '.';
      if (d.desc) {
        s.pacote = 'Pacote de ' + quando(d.desc.geradoEm) + ', ' + d.desc.linhas + ' linha(s)' + (d.desc.distintas === false ? '' : ' distinta(s)') +
          ' de ' + d.desc.linhasRelatorio + '.';
      }
      if (d.desligado) { s.titulo = 'Desligado (fonte "' + cfg.fonte + '"): a central lê o relatório.'; }
      else if (d.semPacote) { s.estado = 'erro'; s.titulo = 'Pacote "' + cfg.arquivo + '" ainda não gerado: a central lê o relatório.'; }
      else if (!d.desc) { s.estado = 'alerta'; s.titulo = 'Pacote sem descrição (gravação em andamento?): a central lê o relatório.'; }
      else if (d.desc.formato !== SATELITE_FORMATO) { s.estado = 'erro'; s.titulo = 'Pacote no formato ' + d.desc.formato + ' (a central lê o ' + SATELITE_FORMATO + ').'; }
      else if (d.emDia) { s.estado = 'ok'; s.titulo = 'Em dia com o relatório.'; }
      else {
        const min = Math.max(0, Math.round((Date.now() - d.relAtualizado) / 60000));
        const usa = cfg.usarAtrasado ? 'a central usa o pacote atrasado' : 'até lá a central lê o relatório';
        if (min < SATELITES_PAINEL.ESPERA_MIN) { s.estado = 'aguardando'; s.titulo = 'Relatório novo há ' + min + ' min: o satélite está lendo (' + usa + ').'; }
        else { s.estado = 'alerta'; s.titulo = 'ATRASADO: relatório novo há ' + (min < 120 ? min + ' min' : Math.floor(min / 60) + ' h') + ' e o satélite ainda não gerou o pacote (' + usa + ').'; }
      }
    }
  } catch (e) {
    s.estado = 'erro';
    s.titulo = 'Erro ao conferir: ' + mensagemErro_(e);
  }
  try {
    const uso = JSON.parse(PropertiesService.getScriptProperties().getProperty(SATELITE_PROP_USO + id) || 'null');
    if (uso) s.uso = 'Último uso pela central em ' + quando(uso.em) + ': ' + (uso.ok ? 'usou o pacote' : 'leu o relatório (' + uso.msg + ')') + '.';
  } catch (e) { /* sem uso */ }
  return s;
}

// Todos os satélites para o painel (statusExecucoes), guardados no cache por CACHE_S; forcar = confere agora
function situacaoSatelites_(forcar) {
  const cache = CacheService.getScriptCache();
  if (!forcar) {
    try {
      const t = cache.get(SATELITES_PAINEL.CACHE);
      if (t) return JSON.parse(t);
    } catch (e) { /* confere de novo */ }
  }
  const agora = Date.now();
  const r = { em: agora, emTexto: Utilities.formatDate(new Date(agora), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm'),
    lista: Object.keys(SATELITES).map(situacaoSatelite_) };
  try { cache.put(SATELITES_PAINEL.CACHE, JSON.stringify(r), SATELITES_PAINEL.CACHE_S); } catch (e) { /* sem cache */ }
  return r;
}

// Botão "Conferir agora" do cartão Satélites (vista Cruzamentos)
function painelConferirSatelites() { return situacaoSatelites_(true); }

/**
 * Situação de cada satélite em texto (menu Correios › "Conferir satélites"): pacote em dia ou atrasado com o relatório
 * e o último uso pela central. Só leitura.
 */
function conferirSatelites() {
  const r = situacaoSatelites_(true);
  return r.lista.map(function (s) {
    return [s.nome + ':', s.titulo, s.pacote, s.relatorio, s.uso,
      'Usado por: ' + (s.usadoPor.join(', ') || 'nenhum cruzamento') + '.'].filter(Boolean).join(' ');
  }).concat(typeof resumoSinais_ === 'function' ? [resumoSinais_()] : []).join('\n');
}

function menuConferirSatelites() {
  const msg = conferirSatelites();
  console.log(msg);
  SpreadsheetApp.getActive().toast(msg, 'Correios – satélites', 30);
}
