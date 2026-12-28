/**
 * Satélite Anymarket (piloto, dez/2026): Consolidado_Anymarket_OUT (.csv) -> pacote "Satelite_Anymarket".
 * Projeto do Apps Script com: Satelite + Apoio (satelites/comum), Relatorios (cópia de gs/Relatorios.gs) e este arquivo.
 * Usado na central pelo cruzamento "parceiros" e pelos cruzamentos do Pedido (gs/Satelites, SATELITES.anymarket).
 * Nenhum dado de cliente: só número do pedido, nome do parceiro e pedido do parceiro.
 */
const SATELITE = {
  id: 'anymarket',
  nome: 'Satélite Anymarket',
  origem: { pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe', arquivo: 'Consolidado_Anymarket_OUT', aba: '' },
  colunas: ['pedido_codigo', 'Parceiro', 'parceiro_pedido'], // as usadas pelos cruzamentos da central
  destino: { pasta: '1Zk2F78ImtNqEDF_pULHe-74qwxaMH2xe', arquivo: 'Satelite_Anymarket' },
  distintas: true // o CSV repete o pedido por item; os cruzamentos usam o primeiro valor preenchido
};
