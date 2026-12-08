/**
 * Interpretação da resposta do proxy da Intelipost.
 *
 * Formato (resumido; os dados do cliente em `endereco`/`detalhes` não são lidos):
 *   { sucesso, total, erro?, dados: [{ pedido, ultimaOcorrencia, detalhes: { historico: [{
 *       shipment_order_volume_state,              // estado geral: NEW, IN_TRANSIT, DELIVERED...
 *       shipment_volume_micro_state: { default_name, description },  // "EM TRANSFERENCIA" + texto do evento
 *       event_date (ms), event_date_iso,
 *       location: { city, state_code } }] } }] }
 *
 * Devolve { erro: string | null, pedidos: { CODIGO: { ultimaOcorrencia, eventos, ultimo, cidade, previsao } } }
 * previsao = data prevista de entrega (Date) se o proxy enviar (ver CAMPOS_PREVISAO_INTELIPOST), senão null.
 * com os eventos do mais antigo para o mais recente; `cidade` é a do evento mais recente que tiver cidade.
 */
function interpretarIntelipost_(resp) {
  let j = null;
  try { j = JSON.parse(resp.body); } catch (e) { /* corpo não-JSON (ex.: página de login do Google) */ }

  if (resp.status !== 200) return { erro: 'HTTP ' + resp.status + (j && j.erro ? ': ' + j.erro : textoErroProxy_(resp.body)), pedidos: {} };
  if (!j) return { erro: 'resposta não é JSON (sem acesso ao proxy?)' + textoErroProxy_(resp.body), pedidos: {} };
  if (!j.sucesso) return { erro: String(j.erro || 'proxy respondeu sem sucesso'), pedidos: {} };

  const pedidos = {};
  (j.dados || []).forEach(function (d) {
    const historico = (d.detalhes && d.detalhes.historico) || [];
    const eventos = historico.map(function (h) {
      const micro = h.shipment_volume_micro_state || {};
      const local = h.location || {};
      const ms = Number(h.event_date || h.created);
      return {
        estado: h.shipment_order_volume_state || micro.shipment_volume_state || '',
        nome: micro.default_name || micro.name || h.shipment_order_volume_state_localized || '',
        // para o histórico (gs/Historico): texto do evento e estado geral traduzido
        descricao: micro.description || h.esprinter_message || '',
        estadoTraduzido: micro.shipment_volume_state_localized || h.shipment_order_volume_state_localized || '',
        data: isFinite(ms) && ms > 0 ? new Date(ms) : null,
        cidade: local.city || '',
        uf: local.state_code || '',
        // evento da transportadora repassado pela Intelipost (Correios: descrição + unidade; dez/2026)
        transportadora: mensagemTransportadora_(h.provider_message)
      };
    }).sort(function (a, b) { return (a.data ? a.data.getTime() : 0) - (b.data ? b.data.getTime() : 0); });

    eventos.forEach(function (e) { // sem cidade na localização: a da unidade da transportadora
      if (!e.cidade && e.transportadora && e.transportadora.cidade) { e.cidade = e.transportadora.cidade; e.uf = e.transportadora.uf; }
    });
    const comCidade = eventos.filter(function (e) { return e.cidade; });
    const daTransportadora = eventos.filter(function (e) { return e.transportadora && e.transportadora.cidade; });
    pedidos[normalizarCodigo_(d.pedido)] = {
      ultimaOcorrencia: d.ultimaOcorrencia || '',
      eventos: eventos,
      ultimo: eventos[eventos.length - 1] || null,
      // último evento dos Correios (com unidade) repassado pela Intelipost; null = ainda sem movimentação nos Correios
      ultimoTransportadora: daTransportadora[daTransportadora.length - 1] || null,
      cidade: comCidade.length ? comCidade[comCidade.length - 1].cidade.toUpperCase() : '',
      previsao: previsaoIntelipost_(d)
    };
  });
  return { erro: null, pedidos: pedidos };
}

// Trecho do texto de uma resposta de erro do proxy (página HTML do Google ou texto), para a mensagem: " (…)"
function textoErroProxy_(body) {
  const t = String(body == null ? '' : body)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return t ? ' (' + (t.length > 140 ? t.slice(0, 140) + '…' : t) + ')' : '';
}

/**
 * Previsão de entrega do pedido. O proxy atual NÃO envia esse dado (só histórico e dados do cliente);
 * se passar a enviar (ex.: o estimated_delivery_date do pedido na Intelipost), basta usar um destes nomes,
 * no pedido ou em `detalhes`. Aceita milissegundos, ISO (AAAA-MM-DD...) ou DD/MM/AAAA.
 */
const CAMPOS_PREVISAO_INTELIPOST = ['dataPrevista', 'previsaoEntrega', 'estimated_delivery_date', 'estimated_delivery_date_iso'];

function previsaoIntelipost_(d) {
  const fontes = [d, d.detalhes || {}];
  for (let f = 0; f < fontes.length; f++) {
    for (let k = 0; k < CAMPOS_PREVISAO_INTELIPOST.length; k++) {
      const v = fontes[f][CAMPOS_PREVISAO_INTELIPOST[k]];
      if (v === null || v === undefined || v === '') continue;
      if (typeof v === 'number' || /^\d{10,}$/.test(String(v))) return new Date(Number(v));
      const iso = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
      const br = String(v).match(/^(\d{2})\/(\d{2})\/(\d{4})/);
      if (br) return new Date(Number(br[3]), Number(br[2]) - 1, Number(br[1]));
    }
  }
  return null;
}

/**
 * provider_message dos Correios repassado pela Intelipost (dez/2026):
 *   "Objeto entregue ao destinatário\nUnidade de Distribuição\nLIMEIRA\n/\nSP"
 *   -> { descricao: "Objeto entregue ao destinatário", unidade: "Unidade de Distribuição", cidade: "LIMEIRA", uf: "SP" }
 * Só conta como evento da transportadora com a linha "/" entre cidade e UF (ex.: "Etiqueta emitida\nINTERFACE DO
 * SISTEMA\n\n\nBR" não conta). É a unidade dos Correios, não o endereço do cliente.
 */
function mensagemTransportadora_(msg) {
  const linhas = String(msg == null ? '' : msg).split(/\r?\n/).map(function (l) { return l.trim(); });
  const barra = linhas.indexOf('/');
  if (barra < 2 || !linhas[0] || !linhas[barra - 1]) return null;
  return {
    descricao: linhas[0],
    unidade: barra >= 3 ? linhas[barra - 2] : '',
    cidade: linhas[barra - 1].toUpperCase(),
    uf: (linhas[barra + 1] || '').toUpperCase()
  };
}

// Status dos Correios pela Intelipost: descrição do último evento dos Correios, resumida como a do Rastro
// ("Objeto entregue ao destinatário" -> "Entregue"); null se a Intelipost ainda não tem evento dos Correios
function statusCorreiosIntelipost_(pedido) {
  const e = pedido.ultimoTransportadora;
  return e ? resumirStatus_(e.transportadora.descricao) : null;
}

// Texto do "Status tracking": estado geral conhecido (ESTADOS_INTELIPOST) ou nome do último evento resumido
function statusIntelipost_(pedido) {
  const u = pedido.ultimo;
  if (ESTADOS_INTELIPOST[u.estado]) return ESTADOS_INTELIPOST[u.estado];
  return resumirStatus_(u.nome || pedido.ultimaOcorrencia);
}
