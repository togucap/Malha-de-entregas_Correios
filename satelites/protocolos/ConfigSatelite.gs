/**
 * Satélite Protocolos (fase 2, dez/2026): Consolidado_Protocolos (.xlsx) -> pacote "Satelite_Protocolos".
 * Projeto do Apps Script com: Satelite + Apoio (satelites/comum), Relatorios (cópia de gs/Relatorios.gs) e este arquivo.
 * Precisa do serviço avançado Drive API (v3) ativado (Serviços > + > Drive API), como a central, para converter o .xlsx.
 * Usado na central pela importação de protocolos (gs/Importacao, IMPORTACAO_PROTOCOLOS.satelite; gs/Satelites,
 * SATELITES.protocolos). As colunas são as que a importação lê (as 8 da base + valor, produtos e etiqueta); se mudarem
 * na central, mudar aqui também (a central recusa o pacote sem uma coluna pedida e lê o relatório).
 */
const SATELITE = {
  id: 'protocolos',
  nome: 'Satélite Protocolos',
  origem: { pasta: '1ToW75FtXeEYTDGD7261WAuze8Af-t3rB', arquivo: 'Consolidado_Protocolos', aba: '' },
  colunas: ['Protocolo', 'Pedido', 'Cliente Prime', 'Dt. autorização', 'Dt. postagem', 'Autorização Postagem',
    'Tipo da Solicitação', 'Tipo abertura',
    { nome: 'Valor Venda', opcional: true }, { nome: 'Qtd Produtos', opcional: true },
    { nome: 'Código do Produto', opcional: true }, { nome: 'Descrição do Produto', opcional: true },
    { nome: 'Etiqueta', opcional: true }],
  destino: { pasta: '1ToW75FtXeEYTDGD7261WAuze8Af-t3rB', arquivo: 'Satelite_Protocolos' },
  distintas: false // todas as linhas, como a importação lê (contagens de repetidos e sem autorização iguais)
};
