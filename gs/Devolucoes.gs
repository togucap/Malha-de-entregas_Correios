/**
 * Regras da vista "Devoluções" do painel (caixa IN; quadro kanban, dez/2026): protocolos da Base_Dados SEM
 * Parceiro_Nome (os do IN), com os dados do Painel_JSON_IN (gs/PainelIn). A tela aplica estas regras no navegador
 * (js/DadosPainelIn, telaDevolucoes); elas vão no JSON do IN em config.devolucoes.
 *
 * Colunas (definidas pelo usuário em dez/2026), pelo Status tracking (sem acento/maiúsculas, trecho em qualquer parte):
 *   1. "Problema operacional": status com um dos trechos de STATUS_PROBLEMA_DEVOLUCOES (conferido antes dos demais:
 *      "Não entregue" e "Etiqueta cancelada pelo sistema de captação" são problema, não entrega nem encerramento);
 *   2. "Entregue": entregue de fato (statusEntregue_, gs/Status) SEM "Sim" na Entrada_Lista e, com
 *      ASSISTENCIA_FINALIZA_DEVOLUCOES, SEM Assistencia_Tecnica preenchida. O Painel_JSON_IN mantém
 *      esses entregues mesmo com mais de 25 dias (situacaoNoPainel_, gs/PainelDados; limite opcional em
 *      PAINEL_IN.DIAS_ENTREGUE_SEM_LISTA);
 *   3. "Em transporte": o resto que ainda está em andamento (status não finalizador: vazio, "Erro…", "Postado",
 *      "Objeto em transferência", "Criado na transportadora"…);
 *   4. "Finalizados": entregue de fato COM "Sim" na Entrada_Lista (entrou na Lista MSPC) ou COM Assistencia_Tecnica
 *      preenchida (foi para a assistência; dez/2026, ASSISTENCIA_FINALIZA_DEVOLUCOES) ou finalizado manualmente
 *      ("Forçar finalizado", qualquer status). Como nos Finalizados da Shopee/Amazon, saem do quadro aos 25 dias (só no
 *      total "+ N com mais de 25 dias") e o tracking não os consulta mais (entregue é status final; finalizado
 *      manualmente é pulado pelo Estado_Manual).
 * Ficam fora do quadro: encerrados sem entrega (finalizadores que não são entrega — prazo/etiqueta expirada, cancelado,
 * desistência, entregue ao remetente — e os trechos de ENCERRADOS_DEVOLUCOES, ex.: "Devolvido", que o tracking não trata
 * como final).
 * Mudou uma regra aqui: regerar os dados do IN (menu Correios › "Regerar dados do painel IN").
 */

const KANBAN_DEVOLUCOES = [
  { id: 'transporte', titulo: 'Em transporte' },
  { id: 'problema', titulo: 'Problema operacional' },
  { id: 'entregue', titulo: 'Entregue' },
  { id: 'finalizados', titulo: 'Finalizados' }
];

// Trechos do Status tracking que vão para "Problema operacional" (vale o trecho em qualquer parte do texto)
const STATUS_PROBLEMA_DEVOLUCOES = [
  'Objeto roubado dos Correios',
  'Etiqueta cancelada pelo sistema de captação',
  'Não entregue',
  'Falta com busca e reconferencia',
  'Problema operacional',
  'Objeto encontra-se aguardando prazo para refugo',
  'Solicitação de suspensão de entrega ao destinatário',
  'Objeto com postagem estornada',
  'Objeto em correção de rota',
  'Embalagem em analise',
  'Objeto não localizado no fluxo postal'
];

// Entregue com Assistencia_Tecnica preenchida vai para Finalizados (dez/2026, pedido do usuário); false = só a Lista MSPC
const ASSISTENCIA_FINALIZA_DEVOLUCOES = true;

// Encerrados sem entrega que não estão em STATUS_FINAIS (o tracking continua consultando): fora do quadro
const ENCERRADOS_DEVOLUCOES = ['Devolvido'];
