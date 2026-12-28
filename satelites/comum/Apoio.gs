/**
 * Funções de apoio do satélite (cópias das da central; o Relatorios.gs, copiado sem mudança de gs/Relatorios.gs,
 * usa normalizarTexto_).
 */

// Igual a gs/Planilha.gs: sem acento, sem maiúsculas, º/°/˚ = "o", espaços repetidos = um
function normalizarTexto_(v) {
  return String(v == null ? '' : v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\u00BA\u00B0\u02DA]/g, 'o')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

function mensagemErro_(e) {
  return String(e && e.message ? e.message : e);
}
