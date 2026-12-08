/**
 * Configuração do projeto.
 *
 * As credenciais NÃO ficam no código: cadastre em
 * Configurações do projeto > Propriedades do script:
 *   CORREIOS_USER               usuário do Meu Correios / idCorreios
 *   CORREIOS_API_KEY            código de acesso à API (senha do componente)
 *   CORREIOS_CARTAO             número do cartão de postagem
 *   CORREIOS_COD_ADMINISTRATIVO código administrativo do contrato (8 dígitos) – Logística Reversa
 */

const CONFIG = {
  ENDPOINTS: {
    AUTH: 'https://api.correios.com.br/token/v1/autentica/cartaopostagem',
    RASTREIO: 'https://api.correios.com.br/srorastro/v1/objetos',
    PREPOSTAGEM: 'https://api.correios.com.br/prepostagem/v2/prepostagens',
    // Web Service SOAP de Logística Reversa (produção). Se não responder, teste:
    // https://cws.correios.com.br/logisticaReversaWS/logisticaReversaService/logisticaReversaWS
    REVERSA: 'https://apps.correios.com.br/logisticaReversaWS/logisticaReversaService/logisticaReversaWS'
  },
  PLANILHA: {
    ID: '',                 // vazio = planilha à qual o script está vinculado
    ABA: 'Base_Dados',      // aba consultada; vazio = primeira aba que tiver a coluna COL_CODIGO no cabeçalho
    LINHA_CABECALHO: 1,
    COL_CODIGO: 'Autorização Postagem',
    COL_PROTOCOLO: 'Protocolo',       // usado na consulta Jadlog/Intelipost (protocolo + "RE")
    COL_CONVERTIDO: 'Código convertido',
    COL_STATUS: 'Status tracking',
    COL_DATA: 'Data Ocorrencia',
    COL_CIDADE: 'cidade ultima interação',
    COL_PREVISAO: 'Data Prevista Entrega', // dtPrevista do Rastro (Jadlog: se o proxy da Intelipost enviar)
    // Só pedidos OUT (dez/2026, pedido do usuário): o tracking consulta só as linhas com Parceiro_Nome preenchido
    // (cruzamento Anymarket). false = base inteira. Sem a coluna na aba, consulta a base inteira e avisa.
    COL_PARCEIRO: 'Parceiro_Nome',
    // Fonte do tracking das linhas dos Correios (dez/2026, pedido do usuário): 'intelipost' = proxy da Intelipost com
    // Protocolo + "RE" (sem converter autorizações nem previsão de entrega); 'correios' = API dos Correios (Reversa +
    // Rastro). Vale para a cadeia, os acionadores, o painel e o menu "Atualizar status"; o submenu "Tracking por fonte"
    // escolhe na hora.
    FONTE_CORREIOS: 'intelipost',
    SOMENTE_PARCEIROS: true,
    LOTE: 10,                         // linhas por lote (gravadas juntas na planilha)
    TEMPO_MAXIMO_MS: 4.5 * 60 * 1000,   // não inicia lote que possa passar disso (limite do Apps Script: 6 min)
    LIMITE_EXECUCAO_MS: 5.5 * 60 * 1000, // depois dos lotes: só regera o Painel_JSON se couber antes disso
    ESPERA_CONTINUACAO_MS: 60 * 1000,   // intervalo até a continuação automática
    ESPERA_SEGURANCA_MS: 7 * 60 * 1000, // retomada se a execução for encerrada à força pelo Apps Script
    ESPERA_SOBRECARGA_MS: 5 * 60 * 1000, // pausa quando o Rastro recusa o lote inteiro (429/5xx); 1ª espera
    // dez/2026: recusa seguida (limite de requisições do contrato, HTTP 429) espera cada vez mais: 5, 15, 30, 60, 60… min.
    // Não conta para MAX_FALHAS; para depois de MAX_SOBRECARGAS execuções seguidas recusadas (~6 h) e avisa.
    ESPERAS_SOBRECARGA_MS: [5 * 60 * 1000, 15 * 60 * 1000, 30 * 60 * 1000, 60 * 60 * 1000],
    MAX_SOBRECARGAS: 8,
    MAX_FALHAS: 3                       // execuções automáticas seguidas sem gravar nenhum lote antes de desistir
  },
  HTTP: {
    SIMULTANEAS: 5,              // requisições em paralelo por vez (muitas juntas causam 504 no gateway)
    RETENTATIVAS: 2,             // novas tentativas para 429/502/503/504
    ESPERA_RETENTATIVA_MS: 2000, // espera antes da 1ª nova tentativa (2ª espera o dobro)
    ESPERA_MAXIMA_MS: 30000,     // teto da espera, mesmo que o Retry-After peça mais
    // Intelipost (dez/2026): o time da IP recomenda no máximo 600 consultas por minuto; usamos metade de margem.
    // Conta PEDIDOS (cada pedido enviado ao proxy = uma consulta à API da IP), em janela móvel de 60 s,
    // somando tracking OUT/IN, janela de histórico e tela de teste (janela guardada no CacheService).
    INTELIPOST_POR_MINUTO: 300
  }
};

const BASE_PERMITIDA = 'https://api.correios.com.br/';

const HOSTS_REVERSA = [
  'https://apps.correios.com.br/',
  'https://cws.correios.com.br/',
  'https://apphom.correios.com.br/'
];

const PROP_CREDENCIAIS = {
  USER: 'CORREIOS_USER',
  API_KEY: 'CORREIOS_API_KEY',
  CARTAO: 'CORREIOS_CARTAO',
  COD_ADMINISTRATIVO: 'CORREIOS_COD_ADMINISTRATIVO'
};

let credenciaisCache_ = null;

function credenciais_() {
  if (credenciaisCache_) return credenciaisCache_;
  const props = PropertiesService.getScriptProperties().getProperties();
  const faltando = [];
  const c = {};
  Object.keys(PROP_CREDENCIAIS).forEach(function (k) {
    c[k] = String(props[PROP_CREDENCIAIS[k]] || '').trim();
    if (!c[k]) faltando.push(PROP_CREDENCIAIS[k]);
  });
  if (faltando.length) {
    throw new Error('Cadastre nas Propriedades do script: ' + faltando.join(', '));
  }
  credenciaisCache_ = c;
  return c;
}

function basicAuth_() {
  const c = credenciais_();
  return 'Basic ' + Utilities.base64Encode(c.USER + ':' + c.API_KEY, Utilities.Charset.UTF_8);
}
