/**
 * Regras da vista "MELI" (Mercado Livre) do painel (quadro kanban, dez/2026): cópia estrutural da vista Amazon
 * (gs/Amazon), adaptada às informações do JSON da extensão de devoluções do Mercado Livre. Os dados vêm do Painel_JSON
 * (seção retornoMeli = aba Retorno_Extensão_Meli) e a tela aplica estas regras no navegador (js/DadosPainel, telaMeli);
 * elas vão no JSON em config.meli.
 *
 * Regras (as da Amazon com as colunas do Mercado Livre, pedido do usuário em dez/2026):
 *   - "Pendente de atendimento": linhas da Retorno_Extensão_Meli cujos campos de REGRA_PENDENTE_MELI.campos batem
 *     (noPayloadTracking = "Não encontrado": o pedido não está no Payload_Tracking). Equivalências com a Amazon:
 *     Pedido_Meli = Pedido_Amazon, linkMeli = linkAmazon, statusDevolucao igual; o "Pedido" (KaBuM!) vem pronto no
 *     arquivo (pedidoKabum), sem cruzamento com o Anymarket. Valor de REGRA_PENDENTE_MELI.campoAtendimento (andamento)
 *     em finalizadosAtendimento fica escondido da coluna (switch "Finalizados atendimento").
 *   - Aba base com Parceiro_Nome = PARCEIRO_MELI (MERCADO_LIVRE): "Em transporte" (status não finalizador),
 *     "Entregue" e "Finalizados" com a regra de ENTREGUE_FINALIZA_MELI (igual à Amazon: entregue só vai para
 *     Finalizados com Assistência técnica; o resto fica em Entregue até alguém finalizar ou até o corte de 25 dias).
 * Cartão do Mercado Livre: statusDevolucao, vencimento (diasParaVencer), quem responde, motivo, andamento/lista e o
 * alerta da extensão; a janela mostra também produto, reclamação, chegou no CD, código de postagem e o rastreio da extensão.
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
  // vistos pelo switch "Finalizados atendimento"). Valores a confirmar com o operacional (o exemplo tinha "Pendente").
  campoAtendimento: 'andamento',
  finalizadosAtendimento: ['Concluído', 'Finalizado']
};

const PARCEIRO_MELI = 'MERCADO_LIVRE'; // Parceiro_Nome da base (Anymarket); "Mercado Livre" também casa

// O que leva um cartão entregue direto para Finalizados (ver ENTREGUE_FINALIZA_AMAZON): 'assistencia' (como a Amazon)
// ou 'lista' (como a Shopee: "Sim" na Entrada_Lista). Vai em config.meli.finalizaEntregue.
const ENTREGUE_FINALIZA_MELI = 'assistencia';
