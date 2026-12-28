/**
 * Satélite Correios e assistência (fase 3, dez/2026): um projeto do Apps Script com três pacotes.
 *   - Consolidado_Correios (.xlsx)                 -> "Satelite_Correios"     (importação da Base_Correios)
 *   - Relatorio Ordem de Serviço - Consolidado     -> "Satelite_OrdemServico" (cruzamentos "Correios × OS" e "Ordem de serviço")
 *   - Lista MSPC                                   -> "Satelite_ListaMSPC"    (cruzamento "Lista MSPC")
 * Projeto com: Satelite + Apoio (satelites/comum), Relatorios (cópia de gs/Relatorios.gs) e este arquivo.
 * Precisa do serviço avançado Drive API (v3) ativado (Serviços > + > Drive API), como a central, para converter .xlsx.
 * Cada pacote é gravado na pasta do próprio relatório (a conta que executa precisa poder gravar nelas).
 * As colunas são as que a central lê de cada relatório (gs/BaseCorreios e gs/Cruzamentos); se mudarem lá, mudar aqui
 * também (a central recusa o pacote sem uma coluna pedida e lê o relatório).
 * O pacote da Base_Correios leva o Remetente (a central classifica e grava o Remetente na aba, como faz com o .xlsx);
 * Destinatário, Situação e as demais colunas do relatório não entram.
 */
const SATELITE = {
  id: 'correiosAssistencia',
  nome: 'Satélite Correios e assistência',
  pacotes: [
    {
      id: 'correios',
      nome: 'Satélite Correios (Consolidado_Correios)',
      origem: { pasta: '1bm1oo_pf5nuay-DWKm_ZWfyGF7ChnZI2', arquivo: 'Consolidado_Correios', aba: '' },
      colunas: ['Nº Autorização', 'Nº do Objeto', 'Controle do Cliente', 'Data da Postagem', 'Remetente'],
      destino: { pasta: '1bm1oo_pf5nuay-DWKm_ZWfyGF7ChnZI2', arquivo: 'Satelite_Correios' },
      distintas: false // todas as linhas: a mensagem da importação conta as autorizações repetidas
    },
    {
      id: 'ordemServico',
      nome: 'Satélite Ordem de serviço',
      origem: { pasta: '15e1QbjoUii-tvNa180pwRcAKJTyxQlkP', arquivo: 'Relatorio Ordem de Serviço - Consolidado', aba: '' },
      colunas: ['Nº Ordem de Serviço', 'Nome do produto', 'Número do Pedido', 'Código do Rastreio da Postagem', 'Nome da Assistência Técnica'],
      destino: { pasta: '15e1QbjoUii-tvNa180pwRcAKJTyxQlkP', arquivo: 'Satelite_OrdemServico' },
      distintas: true // os cruzamentos usam o primeiro valor preenchido: linha repetida não muda o resultado
    },
    {
      id: 'listaMspc',
      nome: 'Satélite Lista MSPC',
      origem: { pasta: '12d0yusktFNnojVKtxlLHGXGUiE-7ivNc', arquivo: 'Lista MSPC', aba: '' },
      colunas: ['Num do pedido'],
      destino: { pasta: '12d0yusktFNnojVKtxlLHGXGUiE-7ivNc', arquivo: 'Satelite_ListaMSPC' },
      distintas: true // só a presença do pedido importa
    }
  ]
};
