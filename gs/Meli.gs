/**
 * Regras da vista "MELI" (Mercado Livre) do painel (quadro kanban, dez/2026): cópia estrutural da vista Amazon
 * (gs/Amazon), adaptada às informações do JSON da extensão de devoluções do Mercado Livre. Os dados vêm do Painel_JSON
 * (seção retornoMeli = aba Retorno_Extensão_Meli) e a tela aplica estas regras no navegador (js/DadosPainel, telaMeli);
 * elas vão no JSON em config.meli.
 *
 * Regras (as da Amazon com as colunas do Mercado Livre, pedido do usuário em dez/2026):
 *   - "Pendente de atendimento": linhas da Retorno_Extensão_Meli cujos campos de REGRA_PENDENTE_MELI.campos batem
 *     (noPayloadTracking = "Não encontrado": o pedido não está no Payload_Tracking). Equivalências com a Amazon:
 *     Pedido_Meli = Pedido_Amazon, linkMeli = linkAmazon, statusDevolucao igual. O "Pedido" (KaBuM!) da aba vem do
 *     cruzamento manual com o Anymarket (menu "Cruzar Retorno_Extensão_Meli com Anymarket (Pedido)"); sem ele, o da
 *     linha da base com Pedido_Parceiro = Pedido_Meli. Valor de
 *     REGRA_PENDENTE_MELI.campoAtendimento em finalizadosAtendimento fica escondido da coluna (switch "Finalizados
 *     atendimento"; lista vazia = nada escondido).
 *   - Aba base com Parceiro_Nome = PARCEIRO_MELI (MERCADO_LIVRE): "Em transporte" (status não finalizador),
 *     "Entregue" e "Finalizados" com a regra de ENTREGUE_FINALIZA_MELI (igual à Amazon: entregue só vai para
 *     Finalizados com Assistência técnica; o resto fica em Entregue até alguém finalizar ou até o corte de 25 dias).
 * Cartão do Mercado Livre (dez/2026, só as colunas que o operacional usa): statusDevolucao, diasParaVencer (com o prazo),
 * lista; filtros Lista e Dias p/ vencer.
 * Comparações de texto sem acento/maiúsculas. Mudou uma regra aqui: regerar o JSON (menu "Regerar dados do painel").
 */

const KANBAN_MELI = [
  { id: 'pendente', titulo: 'Pendente de atendimento', definida: true },
  { id: 'transporte', titulo: 'Em transporte', definida: true },
  { id: 'entregue', titulo: 'Entregue', definida: true },
  { id: 'finalizados', titulo: 'Finalizados', definida: true }
];

const REGRA_PENDENTE_MELI = {
  // coluna da Retorno_Extensão_Meli → valor exigido (todas precisam bater)
  campos: { noPayloadTracking: 'Não encontrado' },
  // coluna que diz se o atendimento já acabou no Mercado Livre e os valores que encerram (fora da coluna Pendente,
  // vistos pelo switch "Finalizados atendimento"). A coluna andamento saiu da aba (dez/2026): por enquanto nenhum valor
  // encerra (lista vazia); para usar, pôr aqui os textos exatos do statusDevolucao que encerram o atendimento.
  campoAtendimento: 'statusDevolucao',
  finalizadosAtendimento: []
};

const PARCEIRO_MELI = 'MERCADO_LIVRE'; // Parceiro_Nome da base (Anymarket); "Mercado Livre" também casa

// O que leva um cartão entregue direto para Finalizados (ver ENTREGUE_FINALIZA_AMAZON): 'assistencia' (como a Amazon)
// ou 'lista' (como a Shopee: "Sim" na Entrada_Lista). Vai em config.meli.finalizaEntregue.
const ENTREGUE_FINALIZA_MELI = 'assistencia';
