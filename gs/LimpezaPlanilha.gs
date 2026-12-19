/**
 * Limpeza de colunas vazias (dez/2026): a planilha tem muitas abas e o Google Sheets aceita no máximo 10 milhões de
 * células (todas as abas, contando as linhas e colunas vazias). Exclui, em todas as abas, as colunas SEM NENHUMA
 * informação:
 *   - as colunas depois da última com conteúdo (ex.: as 26 colunas padrão de uma aba nova que usa só a coluna A);
 *   - colunas no meio sem título na linha 1 e sem nenhum valor nem fórmula nas demais linhas.
 * Coluna com título é mantida mesmo sem dados (as telas e os scripts acham as colunas pelo título). Colunas
 * congeladas não são excluídas e fica sempre pelo menos uma coluna não congelada por aba.
 * Primeiro confere todas as abas e só então exclui; abas de gráfico são ignoradas; erro numa aba não impede as demais.
 * Linhas vazias no fim das abas não são excluídas (só aparecem na mensagem).
 * Entradas: última etapa da cadeia (depois do Payload_Tracking), menu Correios › "Excluir colunas vazias de todas as
 * abas" e limparColunasVazias() no editor. Usa a trava do script (nada gravando por posição na base) e a do documento
 * (registro das ações do painel e bipagens do Recebimento).
 */

const LIMPEZA_PLANILHA = {
  LIMITE_CELULAS: 10000000, // limite do Google Sheets por planilha
  ESPERA_TRAVA_DOC_MS: 15000
};

function menuLimparColunasVazias() {
  const ss = SpreadsheetApp.getActive();
  ss.toast('Conferindo as abas e excluindo as colunas vazias...', 'Correios', 10);
  const r = limparColunasVazias_('menu');
  ss.toast(r.msg, r.ok ? 'Correios' : 'Correios – erro', 60);
}

// Para o editor
function limparColunasVazias() {
  return limparColunasVazias_('editor').msg;
}

/** Devolve { ok, msg }; msg = MSG_OCUPADO quando a trava do script está ocupada (a cadeia tenta de novo depois). */
function limparColunasVazias_(origem) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return { ok: false, msg: MSG_OCUPADO };
  try {
    const doc = LockService.getDocumentLock();
    if (!doc.tryLock(LIMPEZA_PLANILHA.ESPERA_TRAVA_DOC_MS)) {
      return { ok: false, msg: 'Limpeza de colunas não feita: outra alteração estava sendo salva na planilha; tente de novo.' };
    }
    // quem pedir a trava do registro enquanto isso vê "ocupada por Limpeza de colunas vazias" (gs/PainelDados)
    if (typeof marcarDonoTravaRegistro_ === 'function') marcarDonoTravaRegistro_('Limpeza de colunas vazias', Date.now());
    try {
      const msg = excluirColunasVazias_(obterAba_().getParent());
      console.log('Limpeza (' + origem + '): ' + msg);
      return { ok: msg.indexOf('Erro em') < 0, msg: msg };
    } finally {
      if (typeof limparDonoTravaRegistro_ === 'function') limparDonoTravaRegistro_();
      doc.releaseLock();
    }
  } catch (e) {
    return { ok: false, msg: 'Limpeza de colunas: ' + mensagemErro_(e) };
  } finally {
    lock.releaseLock();
  }
}

function vazioLimpeza_(v) {
  return v === '' || v == null || (typeof v === 'string' && v.trim() === '');
}

/**
 * Colunas (1-based, em ordem crescente) sem nenhuma informação na aba. Lê só o cabeçalho e, das colunas sem título
 * no meio, a coluna inteira (valores e, se vazia, fórmulas).
 */
function colunasVaziasDaAba_(aba) {
  const maxC = aba.getMaxColumns();
  const ultimaC = aba.getLastColumn();
  const ultimaL = aba.getLastRow();
  const congeladas = aba.getFrozenColumns();
  const excluir = [];
  if (ultimaC && ultimaL) {
    const titulo = aba.getRange(1, 1, 1, ultimaC);
    const cab = titulo.getValues()[0];
    const formulasCab = titulo.getFormulas()[0];
    for (let c = congeladas + 1; c <= ultimaC; c++) {
      if (!vazioLimpeza_(cab[c - 1]) || formulasCab[c - 1]) continue;
      if (ultimaL > 1) {
        const rng = aba.getRange(2, c, ultimaL - 1, 1);
        if (!rng.getValues().every(function (r) { return vazioLimpeza_(r[0]); })) continue;
        if (!rng.getFormulas().every(function (r) { return !r[0]; })) continue;
      }
      excluir.push(c);
    }
  }
  for (let c = Math.max(ultimaC, congeladas) + 1; c <= maxC; c++) excluir.push(c);
  // fica pelo menos uma coluna não congelada (o Sheets não deixa excluir todas)
  while (excluir.length && maxC - excluir.length < congeladas + 1) excluir.pop();
  return excluir;
}

// Exclui as colunas da lista (ordem crescente), em blocos contíguos, da direita para a esquerda
function excluirColunasDaAba_(aba, colunas) {
  let i = colunas.length - 1;
  while (i >= 0) {
    let j = i;
    while (j > 0 && colunas[j - 1] === colunas[j] - 1) j--;
    aba.deleteColumns(colunas[j], colunas[i] - colunas[j] + 1);
    i = j - 1;
  }
}

function excluirColunasVazias_(ss) {
  const grade = SpreadsheetApp.SheetType ? SpreadsheetApp.SheetType.GRID : null;
  const abas = ss.getSheets().filter(function (a) { return !grade || !a.getType || a.getType() === grade; });

  // 1) confere todas as abas
  const plano = [], erros = [];
  let antes = 0;
  abas.forEach(function (aba) {
    antes += aba.getMaxRows() * aba.getMaxColumns();
    try {
      const colunas = colunasVaziasDaAba_(aba);
      if (colunas.length) plano.push({ aba: aba, colunas: colunas });
    } catch (e) {
      erros.push(aba.getName() + ' (' + mensagemErro_(e) + ')');
    }
  });

  // 2) só então exclui
  const feitas = [];
  let total = 0;
  plano.forEach(function (p) {
    try {
      excluirColunasDaAba_(p.aba, p.colunas);
      feitas.push(p.aba.getName() + ': ' + p.colunas.length);
      total += p.colunas.length;
    } catch (e) {
      erros.push(p.aba.getName() + ' (' + mensagemErro_(e) + ')');
    }
  });

  let depois = 0, linhasFim = 0;
  abas.forEach(function (aba) {
    depois += aba.getMaxRows() * aba.getMaxColumns();
    linhasFim += Math.max(0, aba.getMaxRows() - Math.max(aba.getLastRow(), 1));
  });
  const fmt = function (n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); };
  const pct = Math.round(1000 * depois / LIMPEZA_PLANILHA.LIMITE_CELULAS) / 10;
  return (total
    ? total + ' coluna(s) vazia(s) excluída(s) em ' + feitas.length + ' aba(s) (' + feitas.join(', ') + ')'
    : 'Nenhuma coluna vazia nas ' + abas.length + ' aba(s)') +
    '. Células da planilha: ' + fmt(depois) + (depois !== antes ? ' (antes ' + fmt(antes) + ')' : '') +
    ', ' + String(pct).replace('.', ',') + '% do limite de 10 milhões.' +
    (linhasFim ? ' Linhas vazias no fim das abas (não excluídas): ' + fmt(linhasFim) + '.' : '') +
    (erros.length ? ' Erro em ' + erros.join('; ') + '.' : '');
}
