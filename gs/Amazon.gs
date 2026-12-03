/**
 * Regras da vista "Amazon" do painel (quadro kanban, dez/2026): cópia estrutural da vista Shopee (gs/Shopee).
 * Os dados vêm do Painel_JSON (seção retornoAmazon = aba Retorno_Extensão_Amazon) e a tela aplica estas regras
 * no navegador (js/DadosPainel, telaAmazon); elas vão no JSON em config.amazon.
 *
 * Regras (definidas pelo operacional em dez/2026, as mesmas da Shopee com as colunas da Amazon):
 *   - "Pendente de atendimento": linhas da Retorno_Extensão_Amazon cujos campos de REGRA_PENDENTE_AMAZON.campos
 *     batem (noPayloadTracking = "Não encontrado": o pedido não está no Payload_Tracking). Equivalências com a
 *     Shopee: noPayloadTracking = situacao, linkAmazon = link, statusDevolucao = statusSolicitacao; a Amazon não
 *     tem prazo, origem, contestacao, DataProtocoloAbertura nem statusTracking. statusDevolucao em
 *     finalizadosAtendimento ("Concluído") fica escondido da coluna (switch "Finalizados atendimento").
 *   - Aba base com Parceiro_Nome = PARCEIRO_AMAZON, como na Shopee: "Em transporte" (status não finalizador),
 *     "Entregue" (entregue de fato e Entrada_Lista diferente de "Sim"), "Finalizados" (entregue com Entrada_Lista "Sim",
 *     demais finalizadores — expirado, cancelado, desistência — ou finalizado manualmente; dez/2026).
 * observacaoStatus (dez/2026) aparece no cartão e na janela (Pendente e "Em transporte").
 * Finalizados da Amazon com mais de 25 dias saem do quadro mesmo sem "Sim" na Entrada_Lista (decisão dez/2026:
 * AMAZON fora de PARCEIROS_SEM_CORTE, gs/PainelDados).
 * O cartão pendente mostra o Pedido (coluna da aba, do cruzamento manual com o Anymarket) e o tracking da linha da
 * base com Pedido_Parceiro = Pedido_Amazon ou, sem ela, Pedido = Pedido.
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
  finalizadosAtendimento: ['Concluído']
};

const PARCEIRO_AMAZON = 'AMAZON';
