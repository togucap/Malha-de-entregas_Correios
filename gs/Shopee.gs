/**
 * Regras da vista "Shopee" do painel (quadro kanban). Os dados vêm do Painel_JSON (gs/PainelDados) e a tela
 * aplica estas regras no navegador (js/DadosPainel, telaShopee); elas vão dentro do JSON em `config`.
 *   - "Pendente de atendimento": aba Retorno_Extensão_Shopee com origem e situacao de REGRA_PENDENTE_SHOPEE.
 *     Pré-filtro: statusSolicitacao em REGRA_PENDENTE_SHOPEE.finalizadosAtendimento (atendimento já encerrado na
 *     Shopee) fica escondido; o switch "Finalizados atendimento" da coluna mostra só esses.
 *   - Aba base com Parceiro_Nome = PARCEIRO_SHOPEE, pelo Status tracking (STATUS_FINAIS, a mesma regra da
 *     atualização de status) e pela Entrada_Lista:
 *       "Em transporte" = status não finalizador;
 *       "Entregue"      = entregue de fato (statusEntregue_, gs/Status) e Entrada_Lista diferente de "Sim"
 *                         (ainda não entrou no estoque);
 *       "Finalizados"   = entregue com Entrada_Lista "Sim", demais finalizadores (prazo/etiqueta expirada, cancelada,
 *                         desistência: encerrado sem entrega; dez/2026) ou finalizado manualmente (no quadro só os de
 *                         até 25 dias; o total dos mais antigos vem em totais).
 * O cartão pendente mostra o tracking da linha da base com Pedido_Parceiro = Pedido_Shopee ou, sem ela, Pedido = Pedido.
 * Comparações de texto sem acento/maiúsculas. Mudou uma regra aqui: regerar o JSON (menu "Regerar dados do painel").
 */

const KANBAN_SHOPEE = [
  { id: 'pendente', titulo: 'Pendente de atendimento', definida: true },
  { id: 'transporte', titulo: 'Em transporte', definida: true },
  { id: 'entregue', titulo: 'Entregue', definida: true },
  { id: 'finalizados', titulo: 'Finalizados', definida: true }
];

const REGRA_PENDENTE_SHOPEE = {
  origem: 'shopee-retornos',
  situacao: 'Não encontrado',
  // statusSolicitacao que encerra o atendimento: fora da coluna Pendente (vistos pelo switch "Finalizados atendimento")
  finalizadosAtendimento: ['Solicitação cancelada pelo comprador', 'Reembolso pago']
};
const PARCEIRO_SHOPEE = 'SHOPEE';
