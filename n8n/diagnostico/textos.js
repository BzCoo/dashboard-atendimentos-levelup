// Nó "Textos por regras" do fluxo "DASH ATENDIMENTOS - Diagnóstico comercial".
// Monta todos os textos do relatório a partir dos números (sempre funciona, mesmo sem IA)
// e prepara o pedido para a IA reescrever com mais contexto, mantendo o mesmo formato.
const pedido = $('Validar pedido').first().json;
const d = $json.dados;
const cliente = pedido.cliente || 'Cliente';
const fmt = (n) => Number(n || 0).toLocaleString('pt-BR');
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const tempo = (s) => {
  if (s == null) return '–';
  s = Number(s);
  if (s < 90) return Math.max(1, Math.round(s / 60)) + ' min';
  if (s < 3600) return Math.round(s / 60) + ' min';
  return (s / 3600).toFixed(1).replace('.', ',') + ' h';
};
// Nome curto do consultor: tira palavras que aparecem em todas as subcontas (ex.: o nome da loja)
const nomes = (d.consultores || []).map((c) => c.consultor);
const palavras = nomes.map((n) => String(n).split(/\s+/));
const comuns = palavras.length > 1 ? palavras[0].filter((w) => palavras.every((p) => p.includes(w))) : [];
const curto = (n) => {
  const s = String(n).split(/\s+/).filter((w) => !comuns.includes(w)).join(' ').replace(/\bJR\b\.?/i, 'Junior');
  return s.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase()) || n;
};
const cons = (d.consultores || []).map((c) => ({ ...c, nome: curto(c.consultor) }));
const leads = Number(d.leads) || 0;
const fora = Number(d.leads_fora) || 0;
const pFora = pct(fora, leads);
const foraH = cons.map((c) => c.med_fora_s).filter((x) => x != null).map(Number);
const faixa = foraH.length ? `${Math.floor(Math.min(...foraH) / 3600)}-${Math.ceil(Math.max(...foraH) / 3600)}h` : tempo(d.med_fora_s);
const expMin = cons.map((c) => c.med_exp_s).filter((x) => x != null).map(Number);
const faixaExp = (() => { if (!expMin.length) return 'sem dados suficientes'; const a = Math.min(...expMin), b = Math.max(...expMin); if (b < 3600) { const x = Math.max(1, Math.round(a / 60)), y = Math.max(1, Math.round(b / 60)); return x === y ? `em ${x} minutos` : `entre ${x} e ${y} minutos`; } return `entre ${tempo(a)} e ${tempo(b)}`; })();
const crm = d.crm || { etapas: [] };
const etapas = crm.etapas || [];
const primeira = etapas.slice().sort((a, b) => b.n - a.n)[0] || { nome: 'Atendimento', n: 0, parados_pct: null };
const agend = etapas.find((e) => /AGEND/i.test(e.nome));
const visita = etapas.find((e) => /VISIT/i.test(e.nome));
const vendas = Number(d.vendas) || 0;
const sinal = Number(d.sinal_compra) || 0;
const t = d.temas || {};
const conv = Number(t.conversas) || 0;
const tp = { financiamento: pct(t.financiamento, conv), preco: pct(t.preco, conv), troca: pct(t.troca, conv), visita: pct(t.visita, conv), avista: pct(t.avista, conv) };
const porDia = d.por_dia || [];
const dia = (i) => Number((porDia.find((x) => Number(x.d) === i) || {}).n || 0);
const domingo = dia(7);
const maiorLeads = cons.slice().sort((a, b) => b.leads - a.leads)[0];
const menorLeads = cons.slice().sort((a, b) => a.leads - b.leads)[0];
const melhor1a = cons.filter((c) => c.med_exp_s != null).sort((a, b) => a.med_exp_s - b.med_exp_s)[0];
const melhor5 = cons.filter((c) => c.pct_5min != null).sort((a, b) => b.pct_5min - a.pct_5min)[0];
const maisProsp = cons.slice().sort((a, b) => b.prospeccao - a.prospeccao)[0];
const maisSemResp = cons.slice().sort((a, b) => b.sem_resposta - a.sem_resposta)[0];
const posBase = Math.max(Number(crm.pos_venda) || 0, Number(d.pos_venda) || 0);
const encBase = Math.max(Number(crm.encerradas) || 0, Number(d.encerradas) || 0);
const mesLeads = Math.round((leads / (Number(d.dias) || 30)) * 30);

const textos = {
  capa: {
    titulo: 'Diagnóstico Comercial',
    subtitulo: `Atendimento digital, velocidade de resposta e eficiência do funil de vendas. Leitura dos últimos ${d.dias} dias e plano de ação para os próximos 90.`,
  },
  s1: {
    titulo: pFora >= 35 ? 'A demanda existe. O gargalo está no intervalo entre o lead e a loja.' : 'A demanda existe. O próximo passo é levar mais clientes até a loja.',
    lead: `A ${cliente} gera volume consistente de interessados. ${pFora >= 35 ? 'A perda acontece fora do expediente, na falta de agendamento e na ausência de registro das vendas no CRM.' : 'A perda acontece na falta de agendamento e na ausência de registro das vendas no CRM.'}`,
    kpis: [
      { v: fmt(leads), l: `leads novos em ${d.dias} dias, iniciados pelo cliente no WhatsApp` },
      { v: pFora + '%', l: `chegam fora do horário comercial${domingo ? ', inclusive aos domingos' : ''}` },
      { v: faixa, l: 'de espera típica pela primeira resposta nesses casos' },
      { v: fmt(vendas), l: `vendas marcadas como concluídas no CRM no período${cons.length > 1 ? `, somando as ${cons.length} ${d.agrupado_por === 'conta' ? 'contas' : 'pessoas'}` : ''}` },
    ],
    achados: [
      { t: 'Dentro do expediente, a equipe responde bem.', d: `A primeira resposta típica fica ${faixaExp}, ${Math.max(...expMin) <= 900 ? 'patamar competitivo para o varejo automotivo' : 'acima do ideal de 5 minutos para o varejo automotivo'}.` },
      { t: 'Fora do expediente, metade da demanda esfria.'.replace('metade', pFora >= 45 ? 'metade' : `${pFora}%`), d: `São cerca de ${fmt(Math.round((fora / (Number(d.dias) || 30)) * 30))} leads por mês que esperam até a manhã seguinte. Nesse intervalo, o cliente tende a seguir a conversa com outras lojas.` },
      { t: 'O funil não leva o cliente até a loja.', d: `Cerca de ${fmt(primeira.n)} oportunidades estão em "${primeira.nome}"${primeira.parados_pct != null ? `, ${primeira.parados_pct}% delas sem avanço há mais de 14 dias` : ''}${agend ? `, e apenas ${fmt(agend.n)} em "${agend.nome}"` : ''}.` },
      { t: 'Sem registro de venda, não há como medir o retorno.', d: 'Sem a marcação de venda, a loja não consegue saber quais campanhas, canais e consultores geram faturamento.' },
    ],
    decisoes: [
      { d: '**Atendimento inicial automatizado 24 horas**, que qualifica o interesse e agenda a visita', e: 'Primeira resposta em segundos, inclusive à noite e no fim de semana' },
      { d: '**Agendamento como etapa obrigatória**, com confirmação e lembretes automáticos', e: 'Mais visitas e medição do comparecimento' },
      { d: '**Registro obrigatório de venda no CRM**, com origem do lead', e: 'Retorno por campanha e por consultor visível mês a mês' },
    ],
  },
  s2: {
    titulo: pFora >= 35 ? 'O cliente decide à noite e no fim de semana.' : 'O cliente procura a loja ao longo de todo o dia.',
    lead: `Distribuição dos ${fmt(leads)} leads novos pela hora e pelo dia da primeira mensagem. O pico de interesse coincide com o expediente, mas ${pFora >= 45 ? 'metade' : pFora + '%'} do volume fica fora dele.`,
    nota_dias: domingo > Math.min(dia(1), dia(5)) ? `Domingo (${domingo}) supera ${dia(1) < domingo ? `segunda (${dia(1)})` : ''}${dia(1) < domingo && dia(5) < domingo ? ' e ' : ''}${dia(5) < domingo ? `sexta (${dia(5)})` : ''}.` : '',
    leitura: '**Leitura.** O consultor não está sendo lento. Ninguém está disponível nesse horário. O problema é de processo e se resolve com um primeiro atendimento automatizado que qualifica o cliente (modelo de interesse, troca, forma de pagamento) e deixa a visita pré-agendada para o consultor confirmar pela manhã.',
  },
  s3: {
    titulo: 'Resposta rápida no expediente, lacuna fora dele.',
    lead: 'Tempo típico (mediana) até a primeira resposta a um lead novo. A mediana representa a experiência da maioria dos clientes. A média aparece na tabela como referência.',
    destaques: [
      melhor1a && `**${melhor1a.nome}** tem o melhor tempo de primeira resposta da equipe.`,
      melhor5 && maisProsp && (melhor5.nome === maisProsp.nome
        ? `**${melhor5.nome}** lidera em agilidade ao longo da conversa e é o mais ativo em prospecção: iniciou ${fmt(maisProsp.prospeccao)} conversas no período.`
        : `**${melhor5.nome}** lidera em agilidade ao longo da conversa (${melhor5.pct_5min}% das respostas em até 5 min).`),
    ].filter(Boolean),
    atencao: [
      maiorLeads && menorLeads && maiorLeads.nome !== menorLeads.nome && maiorLeads.leads >= 1.8 * menorLeads.leads
        ? `**${maiorLeads.nome}** recebe ${pct(maiorLeads.leads, leads)}% dos leads novos, ${(maiorLeads.leads / Math.max(1, menorLeads.leads)).toFixed(1).replace('.', ',')}x o volume de ${menorLeads.nome}${maisSemResp && maisSemResp.nome === maiorLeads.nome ? ', e concentra a maior parte dos leads sem resposta' : ''}. A distribuição de leads precisa ser rebalanceada.`
        : maisSemResp && maisSemResp.sem_resposta > 0 ? `**${maisSemResp.nome}** concentra ${fmt(maisSemResp.sem_resposta)} leads sem resposta no período.` : null,
      sinal ? `Há **${fmt(sinal)} conversas** com sinal de compra (financiamento, troca, visita) aguardando retorno. A lista nominal acompanha este relatório.` : null,
    ].filter(Boolean),
  },
  s4: {
    titulo: tp.financiamento >= 25 ? `${tp.financiamento >= 30 && tp.financiamento < 37 ? 'Um terço' : tp.financiamento + '%'} das conversas passa${tp.financiamento >= 30 && tp.financiamento < 37 ? '' : 'm'} por crédito.` : 'O que o cliente pergunta antes de comprar.',
    lead: `Percentual das conversas em que o cliente menciona cada tema. ${tp.financiamento >= tp.preco ? 'Financiamento é o tema mais citado' : 'Preço é o tema mais citado'} e a troca aparece em ${tp.troca >= 18 && tp.troca <= 22 ? 'uma a cada cinco conversas' : tp.troca + '% das conversas'}, mas o CRM não registra entrada, ficha ou carro na troca.`,
    bullets: [
      `**${fmt(primeira.n)}** oportunidades em "${primeira.nome}"${primeira.parados_pct != null ? `, ${primeira.parados_pct}% paradas há mais de 14 dias` : ''}. A etapa virou depósito e deixou de indicar prioridade.`,
      agend ? `**${fmt(agend.n)}** em "${agend.nome}". Os calendários de visita estão em grande parte desativados, e o comparecimento não é medido.` : `Não há etapa de agendamento no funil${visita ? `; ${fmt(visita.n)} oportunidades estão em "${visita.nome}"` : ''}. O comparecimento não é medido.`,
      `**${fmt(vendas)}** vendas marcadas como concluídas no período. As vendas acontecem, mas não são registradas.`,
      `**${pct(d.sem_origem, d.novas_oportunidades)}%** das oportunidades novas não têm origem identificada, o que distorce a leitura de mídia.`,
    ],
    ativos: [
      posBase && { base: 'Clientes que já compraram (pós-venda)', n: fmt(posBase), uso: 'Avaliações no Google, indicação premiada e revisão programada' },
      encBase && { base: 'Negociações encerradas sem venda ("Parou de responder", "Stand By", "Comprou em outra loja", "Ficha recusada")', n: encBase >= 200 ? '~' + fmt(Math.round(encBase / 50) * 50) : fmt(encBase), uso: 'Reativação com estoque novo e alternativa de crédito' },
    ].filter(Boolean),
  },
  s5: {
    titulo: 'Nove iniciativas, priorizadas por impacto e esforço.',
    lead: 'Todas usam a estrutura atual de CRM e WhatsApp da loja, sem troca de sistema nem novo investimento em mídia.',
    iniciativas: [
      { t: 'Atendimento inicial 24 horas', d: 'no WhatsApp: qualifica modelo, troca e pagamento e pré-agenda a visita', impacto: 'ALTO', esforco: 'MÉDIO' },
      { t: `Retorno imediato das ${fmt(sinal)} conversas`, d: 'com sinal de compra em aberto', impacto: 'ALTO', esforco: 'BAIXO' },
      { t: 'Agenda da loja', d: 'com confirmação e lembretes 24 h e 2 h antes, com endereço e rota', impacto: 'ALTO', esforco: 'MÉDIO' },
      { t: 'Registro de venda obrigatório', d: ', com valor e origem', impacto: 'ALTO', esforco: 'BAIXO' },
      { t: 'Rebalanceamento da distribuição de leads', d: 'entre consultores, com alerta de lead sem resposta', impacto: 'MÉDIO', esforco: 'BAIXO' },
      { t: 'Campos de crédito e troca', d: 'no CRM: entrada, ficha, banco, veículo na troca', impacto: 'MÉDIO', esforco: 'BAIXO' },
      { t: 'Campanha de reativação', d: 'da base de negociações encerradas', impacto: 'MÉDIO', esforco: 'BAIXO' },
      { t: 'Programa de pós-venda', d: ': avaliação no Google, indicação e revisão', impacto: 'MÉDIO', esforco: 'BAIXO' },
      { t: 'Governança do CRM', d: ': limpeza de etapas, padronização de origem e desativação de estruturas antigas', impacto: 'SUPORTE', esforco: 'BAIXO' },
    ],
    fases: [
      { periodo: 'Dias 1 a 30', titulo: 'Estancar a perda', itens: [`Retorno das ${fmt(sinal)} conversas`, 'Atendimento 24 horas no ar', 'Registro de venda e origem', 'Ajuste da distribuição de leads'] },
      { periodo: 'Dias 31 a 60', titulo: 'Levar à loja', itens: ['Agenda e lembretes de visita', 'Campos de crédito e troca', 'Reativação da base'] },
      { periodo: 'Dias 61 a 90', titulo: 'Medir e escalar', itens: ['Pós-venda e avaliações', 'Painel mensal: lead, visita, venda e retorno por canal', 'Revisão de metas por consultor'] },
    ],
    indicadores: `**Indicadores de acompanhamento.** Primeira resposta abaixo de 5 minutos em qualquer horário; taxa de agendamento sobre leads novos; comparecimento às visitas; conversão de visita em venda; custo por venda por canal. Referência de escala: com cerca de ${fmt(Math.round(mesLeads / 10) * 10)} leads novos por mês, cada ponto percentual de conversão representa aproximadamente ${fmt(Math.max(1, Math.round(mesLeads / 100)))} veículo${Math.round(mesLeads / 100) > 1 ? 's' : ''} a mais por mês.`,
  },
  s7: (() => {
    const r = d.retomadas || {};
    return {
      titulo: r.visitas_ia ? 'Conversas que iam esfriar viraram visita.' : r.avancos_ia || r.avancaram ? 'Conversas que iam esfriar avançaram no funil.' : 'Conversas paradas voltaram a andar.',
      lead: 'Além do atendimento do dia a dia, as conversas foram acompanhadas de perto: clientes que tinham parado de responder foram procurados de novo, e cada visita combinada no WhatsApp foi registrada no CRM para o consultor dar sequência.',
      leitura: `**Leitura.** São negócios que normalmente se perdem sem ninguém perceber: o cliente some por alguns dias, a conversa fica no fim da lista e a visita combinada não chega ao CRM. ${r.responderam ? `Só no período, ${fmt(r.responderam)} clientes voltaram a conversar` : 'No período, conversas paradas voltaram a andar'}${r.avancos_ia > r.visitas_ia ? ` e ${fmt(r.avancos_ia)} avanços no funil foram registrados a partir da conversa` : r.visitas_ia ? ` e ${fmt(r.visitas_ia)} visitas foram registradas a partir da conversa` : ''}. Manter esse acompanhamento ativo é o que transforma volume de leads em visitas na loja.`,
    };
  })(),
  s6: {
    limitacoes: [
      'Retornos feitos por ligação telefônica ou presencialmente não aparecem nos tempos de resposta.',
      'Os números de funil refletem o registro no CRM e não necessariamente as vendas efetivas da loja, o que reforça a recomendação de registro obrigatório.',
    ],
  },
};

const resumo = {
  cliente, periodo: `${pedido.inicio} a ${pedido.fim}`, dias: d.dias, horario_comercial: pedido.horario,
  leads_novos: leads, fora_do_horario: fora, leads_domingo: domingo, por_dia_semana_seg_a_dom: porDia.map((x) => x.n),
  mediana_primeira_resposta_no_expediente: tempo(d.med_exp_s), mediana_primeira_resposta_fora: tempo(d.med_fora_s), leads_sem_resposta: d.sem_resposta,
  consultores: cons.map((c) => ({ nome: c.nome, leads: c.leads, primeira_resposta_expediente: tempo(c.med_exp_s), primeira_resposta_24h: tempo(c.med_24h_s), espera_fora: tempo(c.med_fora_s), respostas_ate_5min_pct: c.pct_5min, tempo_medio: tempo(c.media_s), sem_resposta: c.sem_resposta, prospeccao: c.prospeccao, conversas_com_sinal_aguardando: c.sinal })),
  temas_pct: tp, conversas_com_sinal_de_compra_aguardando: sinal,
  funil_aberto: etapas, vendas_registradas: vendas, oportunidades_novas: d.novas_oportunidades, sem_origem: d.sem_origem,
  pos_venda: posBase, encerradas_sem_venda: encBase,
  conversas_retomadas: d.retomadas ? { clientes_parados_7d_recontatados: d.retomadas.parados_contatados, voltaram_a_conversar: d.retomadas.responderam, avancaram_de_etapa: d.retomadas.avancaram, visitas_registradas_a_partir_da_conversa: d.retomadas.visitas_ia, avancos_no_funil_registrados_a_partir_da_conversa: d.retomadas.avancos_ia, leads_organizados_na_fila: d.retomadas.organizados } : null,
};

const sistema = `Você é analista sênior de inteligência comercial da Level Up Marketing, especialista em varejo automotivo (lojas de carros e motos) que atendem pelo WhatsApp com CRM.
Você recebe os números reais de uma loja e um RASCUNHO dos textos de um relatório de diagnóstico comercial para a diretoria.
Reescreva os textos para que fiquem específicos para esta loja, objetivos e no tom de consultoria executiva (frases curtas, sem jargão, sem exageros, sem emojis, sem travessão).
Regras:
- Use SOMENTE os números fornecidos. Nunca invente dados. Pode arredondar ("cerca de").
- Devolva EXATAMENTE o mesmo JSON do rascunho: mesmas chaves, mesmos tipos, mesma quantidade de itens em cada lista (kpis 4, achados 4, decisoes 3, iniciativas 9, fases 3).
- Mantenha os valores de "v" dos kpis e de "n" dos ativos.
- "impacto" só pode ser ALTO, MÉDIO ou SUPORTE; "esforco" só pode ser BAIXO, MÉDIO ou ALTO.
- Use **negrito** só onde o rascunho usa, para destacar nomes e números.
- Se um achado do rascunho não se sustenta pelos números, troque por outro que se sustente.
- A seção s7 mostra conversas retomadas e visitas registradas. Escreva como trabalho de acompanhamento da loja. Nunca cite automação, robô, IA, disparo, campanha automática, sistema, ferramenta ou Level Up nessa seção.
Responda só com o JSON.`;
const usuario = JSON.stringify({ numeros: resumo, rascunho: textos });
return [{ json: { dados: d, textos, ia_body: { model: 'gpt-4.1', temperature: 0.4, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: sistema }, { role: 'user', content: usuario }] } } }];
