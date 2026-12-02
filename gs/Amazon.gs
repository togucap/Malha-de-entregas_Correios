/**
 * Regras da vista "Amazon" do painel (quadro kanban, dez/2026): cópia estrutural da vista Shopee (gs/Shopee).
 * Os dados vêm do Painel_JSON (seção retornoAmazon = aba Retorno_Extensão_Amazon) e a tela aplica estas regras
 * no navegador (js/DadosPainel, telaAmazon); elas vão no JSON em config.amazon.
 *
 * REGRAS PROVISÓRIAS (as definitivas serão passadas pelo operacional):
 *   - "Pendente de atendimento": linhas da Retorno_Extensão_Amazon cujos campos de REGRA_PENDENTE_AMAZON.campos
 *     batem (hoje: noPayloadTracking = "Não encontrado", isto é, o pedido não está no Payload_Tracking).
 *     statusDevolucao em finalizadosAtendimento fica escondido (switch "Finalizados atendimento"); lista vazia por ora.
 *   - Aba base com Parceiro_Nome = PARCEIRO_AMAZON, como na Shopee: "Em transporte" (status não finalizador),
 *     "Entregue" (finalizador e Entrada_Lista diferente de "Sim"), "Finalizados" (finalizador e Entrada_Lista "Sim",
 *     ou finalizado manualmente).
 * O cartão pendente mostra o tracking da linha da base com Pedido_Parceiro = Pedido_Amazon.
 * Comparações de texto sem acento/maiúsculas. Mudou uma regra aqui: regerar o JSON (menu "Regerar dados do painel").
 */

const KANBAN_AMAZON = [
  { id: 'pendente', titulo: 'Pendente de atendimento', definida: true },
  { id: 'transporte', titulo: 'Em transporte', definida: true },
  { id: 'entregue', titulo: 'Entregue', definida: true },
  { id: 'finalizados', titulo: 'Finalizados', definida: true }
];

const REGRA_PENDENTE_AMAZON = {
  // coluna da Retorno_Extensão_Amazon → valor exigido (todas precisam bater)
  campos: { noPayloadTracking: 'Não encontrado' },
  // statusDevolucao que encerra o atendimento: fora da coluna Pendente (vistos pelo switch "Finalizados atendimento")
  finalizadosAtendimento: []
};

const PARCEIRO_AMAZON = 'AMAZON';
