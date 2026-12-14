/* Central LevelUp › Comunicação › Relatórios PDF (Dev e Gestor): Diagnóstico Comercial por cliente.
   Quem calcula e escreve é o fluxo n8n "DASH ATENDIMENTOS - Diagnóstico comercial (Relatórios PDF)":
   números do banco, funil direto do CRM e textos pela IA (com textos padrão de reserva).
   Aqui a equipe gera, revisa e edita os textos, e baixa o PDF (impressão do navegador em A4). */
import { $, $$, el, clone, rpc, toast, sb, hoje, addDias, LOGO } from './core.js?v=202612141633';
import { N8N_DIAGNOSTICO } from './config.js?v=202612141633';

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const nf = (n) => Number(n || 0).toLocaleString('pt-BR');
const pct = (a, b) => (Number(b) ? Math.round((100 * Number(a)) / Number(b)) : 0);
const dataLonga = (s) => { const [y, m, d] = String(s).split('-').map(Number); return `${d} de ${MESES[m - 1]} de ${y}`; };
const dataCurta = (s) => String(s).split('-').reverse().join('/');
const tempo = (s) => {
  if (s == null) return '–';
  s = Number(s);
  if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min';
  return (s / 3600).toFixed(1).replace('.', ',') + ' h';
};
const hhmm = (h) => String(h || '').replace(/^0/, '').replace(':00', 'h').replace(/:(\d\d)$/, 'h$1');

// Nome curto do consultor (igual ao fluxo): tira as palavras que aparecem em todas as subcontas, como o nome da loja
const nomesCurtos = (cons) => {
  const pal = cons.map((c) => String(c.consultor).split(/\s+/));
  const comuns = pal.length > 1 ? pal[0].filter((w) => pal.every((p) => p.includes(w))) : [];
  return (n) => {
    const s = String(n).split(/\s+/).filter((w) => !comuns.includes(w)).join(' ').replace(/\bJR\b\.?/i, 'Junior');
    return s.toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase()) || n;
  };
};

/* ---------- Texto editável: **negrito** <-> <strong> ---------- */
const rico = (texto) => {
  const f = document.createDocumentFragment();
  String(texto || '').split(/(\*\*[^*]+\*\*)/g).forEach((p) => {
    if (/^\*\*[^*]+\*\*$/.test(p)) f.append(el('strong', { text: p.slice(2, -2) }));
    else if (p) f.append(p);
  });
  return f;
};
const paraTexto = (no) => {
  let s = '';
  no.childNodes.forEach((n) => {
    if (n.nodeType === 3) s += n.textContent;
    else if (/^(STRONG|B)$/.test(n.nodeName)) { const t = n.textContent; s += t.trim() ? `**${t}**` : t; }
    else if (n.nodeName === 'BR') s += ' ';
    else s += paraTexto(n);
  });
  return s.replace(/\*\*\*\*/g, '').replace(/\s+/g, ' ').trim();
};
const pegar = (obj, cam) => cam.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);
const definir = (obj, cam, v) => {
  const ks = cam.split('.'); let o = obj;
  ks.slice(0, -1).forEach((k) => { o = o[k]; });
  o[ks[ks.length - 1]] = v;
};

/* ---------- Gráficos simples (HTML e SVG, sem biblioteca) ---------- */
// Cores da LevelUp em versão sóbria para papel: grafite e o verde escuro da marca; o neon só em detalhes finos
// NAVY = série de base (cinza claro), GOLD = destaque (lima LevelUp suavizado)
const NAVY = '#cfd4d9', GOLD = '#8ccf3f', SLATE = '#8ccf3f';

const grafHoras = (porHora, horario) => {
  const W = 680, H = 190, base = 168, top = 22, bw = W / 24;
  const max = Math.max(1, ...porHora.map((x) => x.n));
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H + 18}`); svg.setAttribute('class', 'dg-svg'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Leads novos por hora do dia');
  const add = (tag, at, txt) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(at)) e.setAttribute(k, v); if (txt != null) e.textContent = txt; svg.append(e); return e; };
  const [h0, h1] = (horario?.semana || ['08:00', '18:00']).map((x) => Number(String(x).slice(0, 2)) + Number(String(x).slice(3, 5)) / 60);
  add('rect', { x: h0 * bw, y: 6, width: (h1 - h0) * bw, height: base - 6, fill: '#f6f7f8' });
  add('text', { x: ((h0 + h1) / 2) * bw, y: 16, 'text-anchor': 'middle', class: 'dg-svg-cap' }, 'horário comercial');
  porHora.forEach((x) => {
    const h = ((base - top) * x.n) / max;
    const dentro = x.n - (x.fora || 0) >= (x.fora || 0);
    add('rect', { x: x.h * bw + 4, y: base - h, width: bw - 8, height: Math.max(h, x.n ? 1.5 : 0), fill: dentro ? NAVY : GOLD });
    if (x.h % 2 === 0) add('text', { x: x.h * bw + bw / 2, y: base + 16, 'text-anchor': 'middle', class: 'dg-svg-ax' }, x.h + 'h');
  });
  add('line', { x1: 0, x2: W, y1: base, y2: base, stroke: '#c9ced8', 'stroke-width': 1 });
  return svg;
};

const barrasH = (itens, { cor = NAVY, rotulo = (x) => nf(x.v), larg = '9rem' } = {}) => {
  const max = Math.max(1, ...itens.map((x) => Number(x.v) || 0));
  return el('div', { class: 'dg-hbars', style: `--dg-lbl:${larg}` }, ...itens.map((x) => el('div', { class: 'dg-hbar' },
    el('span', { class: 'dg-hbar-l', text: x.l }),
    el('span', { class: 'dg-hbar-t' },
      el('i', { style: `width:${Math.max(0.6, (100 * (Number(x.v) || 0)) / max)}%;background:${x.cor || cor}` }),
      el('b', { text: rotulo(x) })))));
};

const colunasDuplas = (cons, curto) => {
  const max = Math.max(1, ...cons.flatMap((c) => [Number(c.med_exp_s) || 0, Number(c.med_24h_s) || 0]));
  const H = 130;
  return el('div', { class: 'dg-cols' }, ...cons.map((c) => el('div', { class: 'dg-col' },
    el('div', { class: 'dg-col-bars' },
      ...[[c.med_exp_s, NAVY], [c.med_24h_s, GOLD]].map(([v, cor]) => el('div', { class: 'dg-col-b' },
        el('b', { text: tempo(v) }),
        el('i', { style: `height:${Math.max(2, (H * (Number(v) || 0)) / max)}px;background:${cor}` })))),
    el('span', { class: 'dg-col-l', text: curto(c.consultor) }))));
};

const colunasTemas = (temas) => {
  const conv = Number(temas?.conversas) || 0;
  const itens = [['Financiamento', temas?.financiamento], ['Preço / desconto', temas?.preco], ['Troca', temas?.troca], ['Visita / endereço', temas?.visita], ['À vista', temas?.avista]]
    .map(([l, v]) => ({ l, p: pct(v, conv) }));
  const max = Math.max(1, ...itens.map((x) => x.p));
  return el('div', { class: 'dg-cols dg-temas' }, ...itens.map((x) => el('div', { class: 'dg-col' },
    el('div', { class: 'dg-col-bars' }, el('div', { class: 'dg-col-b' }, el('b', { text: x.p + '%' }), el('i', { style: `height:${Math.max(2, (100 * x.p) / max)}px;background:${GOLD}` }))),
    el('span', { class: 'dg-col-l', text: x.l }))));
};

const logo = (id, cls) => { const t = document.createElement('template'); t.innerHTML = LOGO(id + '-' + Math.random().toString(36).slice(2, 7), cls); return t.content.firstChild; };

// Textos padrão da seção "Oportunidades recuperadas" (para relatórios gerados antes dela existir).
// No PDF o trabalho aparece como acompanhamento da loja; a origem (automações) só aparece na tela da equipe.
const textosRetomadas = (ret) => ({
  titulo: ret.visitas_ia ? 'Conversas que iam esfriar viraram visita.' : ret.avancos_ia || ret.avancaram ? 'Conversas que iam esfriar avançaram no funil.' : 'Conversas paradas voltaram a andar.',
  lead: 'Além do atendimento do dia a dia, as conversas foram acompanhadas de perto: clientes que tinham parado de responder foram procurados de novo, e cada visita combinada no WhatsApp foi registrada no CRM para o consultor dar sequência.',
  leitura: `**Leitura.** São negócios que normalmente se perdem sem ninguém perceber: o cliente some por alguns dias, a conversa fica no fim da lista e a visita combinada não chega ao CRM. ${ret.responderam ? `Só no período, ${nf(ret.responderam)} clientes voltaram a conversar` : 'No período, conversas paradas voltaram a andar'}${ret.avancos_ia > ret.visitas_ia ? ` e ${nf(ret.avancos_ia)} avanços no funil foram registrados a partir da conversa` : ret.visitas_ia ? ` e ${nf(ret.visitas_ia)} visitas foram registradas a partir da conversa` : ''}. Manter esse acompanhamento ativo é o que transforma volume de leads em visitas na loja.`,
});

/* ---------- Montagem do relatório (7 páginas A4) ---------- */
const montar = (r, editando) => {
  const d = r.dados || {}, t = r.textos || {};
  const cons = d.consultores || [];
  const curto = nomesCurtos(cons);
  const cliente = r.cliente;
  // Texto editável ligado a um caminho dentro de "textos"
  const tx = (tag, cam, attrs = {}) => {
    const v = pegar(t, cam);
    const e = el(tag, { ...attrs, 'data-k': cam }, rico(v));
    if (editando) { e.contentEditable = 'true'; e.spellcheck = true; }
    return e;
  };
  let nLogo = 0;
  const cabeca = () => el('div', { class: 'dg-run' }, el('span', { text: `${cliente} · Diagnóstico comercial` }), el('span', { class: 'dg-run-marca' }, logo(`dg-lg-${++nLogo}`, 'dg-run-logo'), 'Level Up Marketing'));
  const rodape = (n) => el('div', { class: 'dg-foot' }, el('span', { text: `Confidencial. Preparado exclusivamente para a diretoria da ${cliente}.` }), el('span', { text: String(n) }));
  const pagina = (n, num, rotulo, ...kids) => el('section', { class: 'dg-pg', 'aria-label': `Página ${n}` }, cabeca(),
    el('div', { class: 'dg-body' }, el('p', { class: 'dg-kicker', text: `${String(num).padStart(2, '0')} · ${rotulo}` }), ...kids), rodape(n));
  const lista = (cam, cls = 'dg-ul') => el('ul', { class: cls }, ...(pegar(t, cam) || []).map((_, i) => tx('li', `${cam}.${i}`)));

  // 1. Capa
  const capa = el('section', { class: 'dg-pg dg-capa', 'aria-label': 'Capa' },
    el('div', { class: 'dg-capa-top' }, logo('dg-lg-capa', 'dg-capa-logo'), el('i'), el('p', { text: 'Level Up Marketing · Inteligência comercial' })),
    el('div', { class: 'dg-capa-mid' },
      el('h1', {}, tx('span', 'capa.titulo'), el('br'), el('span', { text: cliente })),
      tx('p', 'capa.subtitulo', { class: 'dg-capa-sub' })),
    el('div', { class: 'dg-capa-pe' },
      el('dl', {},
        el('div', {}, el('dt', { text: 'Período analisado:' }), el('dd', { text: `${r.inicio.slice(0, 4) === r.fim.slice(0, 4) ? dataLonga(r.inicio).replace(/ de \d{4}$/, '') : dataLonga(r.inicio)} a ${dataLonga(r.fim)}` })),
        el('div', {}, el('dt', { text: 'Escopo:' }), el('dd', { text: `${cons.length} ${d.agrupado_por === 'conta' ? (cons.length === 1 ? 'consultor' : 'consultores') : (cons.length === 1 ? 'pessoa' : 'pessoas')}, ${nf(d.leads)} leads novos, ${Number(d.mensagens) >= 1000 ? `mais de ${nf(Math.floor(Number(d.mensagens) / 1000))} mil` : nf(d.mensagens)} mensagens` })),
        el('div', {}, el('dt', { text: 'Data:' }), el('dd', { text: `${MESES[new Date(r.criado_em).getMonth()]} de ${new Date(r.criado_em).getFullYear()}` }))),
      el('span', { text: 'Confidencial' })));

  // 2. Sumário executivo
  const p2 = pagina(2, 1, 'Sumário executivo',
    tx('h2', 's1.titulo', { class: 'dg-h' }), tx('p', 's1.lead', { class: 'dg-lead' }),
    el('div', { class: 'dg-kpis' }, ...(t.s1?.kpis || []).map((k, i) => el('div', { class: 'dg-kpi' + (i === 0 ? ' prim' : '') },
      el('b', { text: k.v }), tx('span', `s1.kpis.${i}.l`)))),
    el('div', { class: 'dg-achados' }, ...(t.s1?.achados || []).map((a, i) => el('div', { class: 'dg-achado' },
      el('p', { class: 'dg-achado-t' }, `${i + 1}. `, tx('span', `s1.achados.${i}.t`)), tx('p', `s1.achados.${i}.d`)))),
    el('h3', { class: 'dg-h3', text: 'Decisões recomendadas para a diretoria' }),
    el('table', { class: 'dg-tab' }, el('thead', {}, el('tr', {}, el('th', { text: '#' }), el('th', { text: 'Decisão' }), el('th', { text: 'Efeito esperado' }))),
      el('tbody', {}, ...(t.s1?.decisoes || []).map((x, i) => el('tr', {}, el('td', { class: 'idx', text: String(i + 1) }), tx('td', `s1.decisoes.${i}.d`), tx('td', `s1.decisoes.${i}.e`))))));

  // 3. Quando o cliente procura a loja
  const h = r.horario || d.horario || {};
  const pd = d.por_dia || [];
  const p3 = pagina(3, 2, 'Quando o cliente procura a loja',
    tx('h2', 's2.titulo', { class: 'dg-h' }), tx('p', 's2.lead', { class: 'dg-lead' }),
    el('h3', { class: 'dg-h3', text: 'Leads novos por hora do dia' }),
    el('div', { class: 'dg-leg' }, el('span', {}, el('i', { style: `background:${NAVY}` }), 'Dentro do horário comercial'), el('span', {}, el('i', { style: `background:${GOLD}` }), 'Fora do horário comercial')),
    grafHoras(d.por_hora || [], h),
    el('div', { class: 'dg-2col' },
      el('div', {}, el('h3', { class: 'dg-h3', text: 'Leads novos por dia da semana' }),
        barrasH(DIAS.map((l, i) => ({ l, v: (pd.find((x) => Number(x.d) === i + 1) || {}).n || 0, cor: i >= 5 ? GOLD : NAVY })), { larg: '2.6rem' }),
        tx('p', 's2.nota_dias', { class: 'dg-nota' })),
      el('div', {}, el('h3', { class: 'dg-h3', text: 'Espera típica pela primeira resposta fora do horário' }),
        barrasH(cons.filter((c) => c.med_fora_s != null).map((c) => ({ l: curto(c.consultor), v: Number(c.med_fora_s) / 3600 })), { cor: GOLD, rotulo: (x) => x.v.toFixed(1).replace('.', ',') + ' h', larg: '6rem' }),
        el('p', { class: 'dg-nota', text: `Mediana por ${d.agrupado_por === 'conta' ? 'consultor' : 'pessoa'}, considerando apenas leads que chegaram fora do expediente.` }))),
    tx('div', 's2.leitura', { class: 'dg-box' }));

  // 4. Velocidade por consultor
  const p4 = pagina(4, 3, 'Velocidade de atendimento por consultor',
    tx('h2', 's3.titulo', { class: 'dg-h' }), tx('p', 's3.lead', { class: 'dg-lead' }),
    el('div', { class: 'dg-leg' }, el('span', {}, el('i', { style: `background:${NAVY}` }), 'Lead que chegou no horário comercial'), el('span', {}, el('i', { style: `background:${GOLD}` }), 'Todos os leads (24 horas)')),
    colunasDuplas(cons, curto),
    el('table', { class: 'dg-tab num' },
      el('thead', {}, el('tr', {}, ...['Consultor', 'Leads novos', '1ª resposta no expediente', 'Respostas em até 5 min', 'Tempo médio de resposta', 'Leads sem resposta'].map((x) => el('th', { text: x })))),
      el('tbody', {}, ...cons.map((c) => el('tr', {}, el('td', {}, el('b', { text: curto(c.consultor) })), el('td', { text: nf(c.leads) }), el('td', { text: tempo(c.med_exp_s) }),
        el('td', { text: c.pct_5min == null ? '–' : c.pct_5min + '%' }), el('td', { text: tempo(c.media_s) }), el('td', { text: nf(c.sem_resposta) }))))),
    el('p', { class: 'dg-nota', text: '"Respostas em até 5 min" e "tempo médio" consideram todas as mensagens do cliente ao longo da conversa, não apenas a primeira.' }),
    el('div', { class: 'dg-2col dg-boxes' },
      el('div', { class: 'dg-box' }, el('h3', { class: 'dg-h3', text: 'Destaques' }), lista('s3.destaques')),
      el('div', { class: 'dg-box' }, el('h3', { class: 'dg-h3', text: 'Pontos de atenção' }), lista('s3.atencao'))));

  // 5. O que o cliente pergunta e onde o funil trava
  const crm = d.crm || { etapas: [] };
  const funil = [...(crm.etapas || []).map((e) => ({ l: e.nome, v: e.n })), { l: `Venda registrada (${d.dias} dias)`, v: Number(d.vendas) || 0, cor: '#b5484c' }];
  const maior = Math.max(...funil.map((x) => x.v));
  funil.forEach((x) => { if (x.v === maior && !x.cor) x.cor = SLATE; });
  const p5 = pagina(5, 4, 'O que o cliente pergunta e onde o funil trava',
    tx('h2', 's4.titulo', { class: 'dg-h' }), tx('p', 's4.lead', { class: 'dg-lead' }),
    colunasTemas(d.temas),
    el('h3', { class: 'dg-h3', text: `Oportunidades em aberto por etapa (${cons.length} ${d.agrupado_por === 'conta' ? 'consultores' : 'pessoas'})` }),
    barrasH(funil, { larg: '11rem' }),
    lista('s4.bullets', 'dg-ul dg-ul2'),
    (t.s4?.ativos || []).length ? el('div', {}, el('h3', { class: 'dg-h3', text: 'Ativos subutilizados' }),
      el('table', { class: 'dg-tab' }, el('thead', {}, el('tr', {}, el('th', { text: 'Base' }), el('th', { class: 'n', text: 'Contatos' }), el('th', { text: 'Uso recomendado' }))),
        el('tbody', {}, ...t.s4.ativos.map((a, i) => el('tr', {}, tx('td', `s4.ativos.${i}.base`), el('td', { class: 'n', text: a.n }), tx('td', `s4.ativos.${i}.uso`)))))) : null);


  // Oportunidades recuperadas (só em relatórios que têm esses dados)
  const ret = d.retomadas;
  let pRet = null;
  if (ret && (ret.responderam || ret.avancos_ia || ret.organizados)) {
    if (!t.s7) t.s7 = textosRetomadas(ret, cliente);
    const curtoNome = (n) => {
      const ps = String(n || '').replace(/[^\p{L}\s'-]/gu, ' ').trim().split(/\s+/).filter(Boolean);
      if (!ps.length) return 'Cliente';
      const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      return ps.length > 1 ? `${cap(ps[0])} ${ps[ps.length - 1].charAt(0).toUpperCase()}.` : cap(ps[0]);
    };
    const dia = (x) => (x ? new Date(x).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) : '');
    const dias = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);
    const etapaBonita = (e) => String(e || '').charAt(0).toUpperCase() + String(e || '').slice(1).toLowerCase();
    const casos = [...(ret.casos || []).filter((c) => c.tipo === 'retomada' && c.etapa),
      ...(ret.casos || []).filter((c) => c.tipo === 'visita'),
      ...(ret.casos || []).filter((c) => c.tipo === 'retomada' && !c.etapa)].slice(0, 6);
    const passo = (quando, texto) => el('li', {}, el('b', { text: quando }), el('span', { text: texto }));
    const cartao = (c) => {
      const cons = curto(c.consultor || '');
      const passos = c.tipo === 'visita'
        ? [passo(dia(c.contato_em), 'Primeiro contato pelo WhatsApp'),
           passo(dia(c.av_em), (/visit|agend/i.test(c.etapa) ? `${etapaBonita(c.etapa)} combinada na conversa e registrada no CRM` : `Avançou para ${etapaBonita(c.etapa)} pela conversa, registrado no CRM`) + (dias(c.contato_em, c.av_em) >= 4 ? ` (${dias(c.contato_em, c.av_em)} dias depois)` : ''))]
        : [passo(dia(c.contato_em), c.parado_dias ? `Retomada após ${c.parado_dias} dias sem conversa` : 'Retomada de conversa parada'),
           passo(dia(c.resp_em), 'Cliente voltou a responder'),
           ...(c.etapa ? [passo(dia(c.av_em), `Avançou para ${etapaBonita(c.etapa)}`)] : [])];
      return el('div', { class: 'dg-caso' },
        el('div', { class: 'dg-caso-top' }, el('b', { text: curtoNome(c.nome) }), el('span', { text: cons })),
        el('ol', { class: 'dg-caso-passos' }, ...passos),
        el('p', { class: 'dg-interno', text: c.tipo === 'visita' ? 'Interno: movido pelo Pipeline Inteligente (IA)' : 'Interno: respondeu a um disparo automático' + (c.etapa ? ' e avançou depois' : '') }));
    };
    const kpis = [
      ret.responderam ? { v: nf(ret.responderam), l: `clientes parados há mais de 7 dias voltaram a conversar com a loja${ret.parados_contatados ? ` (de ${nf(ret.parados_contatados)} recontatados)` : ''}` } : null,
      ret.avancos_ia > ret.visitas_ia ? { v: nf(ret.avancos_ia), l: `avanços no funil identificados nas conversas e registrados no CRM${ret.visitas_ia ? `, ${nf(ret.visitas_ia)} deles visitas` : ''}` }
        : ret.visitas_ia ? { v: nf(ret.visitas_ia), l: 'visitas combinadas no WhatsApp identificadas e registradas no CRM' } : null,
      ret.avancaram ? { v: nf(ret.avancaram), l: 'conversas retomadas que avançaram de etapa no funil' } : null,
      ret.organizados ? { v: nf(ret.organizados), l: 'leads tirados da fila "Aguardando atendimento" assim que receberam resposta' } : null,
    ].filter(Boolean).slice(0, 4);
    pRet = (n, num) => pagina(n, num, 'Oportunidades recuperadas',
      tx('h2', 's7.titulo', { class: 'dg-h' }), tx('p', 's7.lead', { class: 'dg-lead' }),
      el('div', { class: 'dg-kpis', style: `grid-template-columns:repeat(${kpis.length},1fr)` }, ...kpis.map((k, i) => el('div', { class: 'dg-kpi' + (i === 0 ? ' prim' : '') }, el('b', { text: k.v }), el('span', { text: k.l })))),
      casos.length ? el('h3', { class: 'dg-h3', text: 'Casos do período' }) : null,
      casos.length ? el('div', { class: 'dg-casos' }, ...casos.map(cartao)) : null,
      tx('div', 's7.leitura', { class: 'dg-box' }));
  }

  // 6. Plano de ação
  const nivel = (v) => el('span', { class: 'dg-tag ' + ({ ALTO: 'alto', 'MÉDIO': 'medio', BAIXO: 'baixo', SUPORTE: 'suporte' }[v] || ''), text: v });
  const p6 = (n, num) => pagina(n, num, 'Plano de ação',
    tx('h2', 's5.titulo', { class: 'dg-h' }), tx('p', 's5.lead', { class: 'dg-lead' }),
    el('table', { class: 'dg-tab dg-plano' },
      el('thead', {}, el('tr', {}, el('th', { text: '#' }), el('th', { text: 'Iniciativa' }), el('th', { text: 'Impacto' }), el('th', { text: 'Esforço' }))),
      el('tbody', {}, ...(t.s5?.iniciativas || []).map((x, i) => el('tr', {}, el('td', { class: 'idx', text: String(i + 1) }),
        el('td', {}, tx('strong', `s5.iniciativas.${i}.t`), /^[,.;:]/.test(x.d || '') ? '' : ' ', tx('span', `s5.iniciativas.${i}.d`)), el('td', {}, nivel(x.impacto)), el('td', {}, nivel(x.esforco)))))),
    el('h3', { class: 'dg-h3', text: 'Cronograma' }),
    el('div', { class: 'dg-fases' }, ...(t.s5?.fases || []).map((f, i) => el('div', { class: 'dg-fase' + (i === 0 ? ' prim' : '') },
      tx('p', `s5.fases.${i}.periodo`, { class: 'dg-fase-p' }), tx('h4', `s5.fases.${i}.titulo`),
      el('ul', { class: 'dg-ul' }, ...f.itens.map((_, j) => tx('li', `s5.fases.${i}.itens.${j}`)))))),
    tx('div', 's5.indicadores', { class: 'dg-box' }));

  // 7. Metodologia
  const sab = h.sabado ? ` e sábado das ${hhmm(h.sabado[0])} às ${hhmm(h.sabado[1])}` : '';
  const met = [
    ['Período', `${dataCurta(r.inicio)} a ${dataCurta(r.fim)} (${d.dias} dias)`],
    ['Fontes', 'Conversas de WhatsApp registradas no CRM, oportunidades, etapas do funil e histórico de atendimento das contas da loja'],
    ['Volume', `${nf(d.conversas_ativas)} conversas ativas e ${Number(d.mensagens) >= 1000 ? `mais de ${nf(Math.floor(Number(d.mensagens) / 1000))} mil` : nf(d.mensagens)} mensagens analisadas`],
    ['Lead novo', 'Contato cuja primeira mensagem foi enviada pelo cliente dentro do período'],
    ['Tempo de resposta', 'Intervalo entre a mensagem do cliente e a próxima resposta humana. Mensagens automáticas não contam como resposta.'],
    ['Horário comercial', `Segunda a sexta das ${hhmm(h.semana?.[0])} às ${hhmm(h.semana?.[1])}${sab}`],
    ['Exclusões', 'Contatos identificados como "não é lead" e registros internos do sistema'],
    ['Temas de conversa', 'Classificação por termos-chave (por exemplo: financiamento, parcela, entrada, troca, avaliação, endereço, horário)'],
  ];
  const p7 = (n, num) => pagina(n, num, 'Metodologia',
    el('h2', { class: 'dg-h', text: 'Base de dados e premissas' }),
    el('p', { class: 'dg-lead', text: 'Leitura direta do CRM e das conversas de WhatsApp registradas no período.' }),
    el('table', { class: 'dg-tab dg-met' }, el('thead', {}, el('tr', {}, el('th', { text: 'Item' }), el('th', { text: 'Detalhe' }))),
      el('tbody', {}, ...met.map(([a, b]) => el('tr', {}, el('td', { text: a }), el('td', { text: b }))))),
    el('h3', { class: 'dg-h3', text: 'Limitações' }), lista('s6.limitacoes'),
    el('div', { class: 'dg-assina' }, el('b', { text: 'Level Up Marketing' }), el('span', { text: 'Inteligência comercial, CRM e automação para o varejo automotivo.' })));

  const finais = [pRet, p6, p7].filter(Boolean).map((f, i) => f(6 + i, 5 + i));
  return el('div', { class: 'dg-doc' + (editando ? ' editando' : '') }, capa, p2, p3, p4, p5, ...finais);
};

/* ---------- Página ---------- */
export const renderDiagnostico = async (main) => {
  main.replaceChildren(clone('tpl-diagnostico'));
  const form = $('.dg-form', main), selCli = $('.f-dg-cli', main);
  const ini = $('.f-dg-ini', main), fim = $('.f-dg-fim', main);
  const ontem = addDias(hoje(), -1);
  fim.value = ontem; ini.value = addDias(ontem, -29); fim.max = ontem; ini.max = ontem;
  const satOn = $('.f-dg-sab', main);
  const sync = () => { $$('.f-dg-sab-h', main).forEach((x) => { x.disabled = !satOn.checked; }); };
  satOn.addEventListener('change', sync); sync();

  let atual = null, editando = false, sujo = false;
  const lista = $('.slot-dg-lista', main), visor = $('.slot-dg-visor', main), topo = $('.slot-dg-topo', main);

  const carregarClientes = async () => {
    const cs = await rpc('atend_diagnostico_clientes');
    selCli.replaceChildren(el('option', { value: '', text: 'Escolha o cliente' }), ...cs.map((c) => el('option', { value: c.id, text: `${c.nome} (${c.contas.length} ${c.contas.length === 1 ? 'subconta' : 'subcontas'})` })));
  };

  const carregarLista = async () => {
    const rs = await rpc('atend_diagnosticos');
    $('.slot-dg-vazio', main).hidden = rs.length > 0;
    lista.replaceChildren(...rs.map((r) => el('tr', {},
      el('td', { class: 'txt name' }, el('b', { text: r.cliente })),
      el('td', { class: 'txt', 'data-label': 'Período', text: `${dataCurta(r.inicio)} a ${dataCurta(r.fim)}` }),
      el('td', { class: 'num', 'data-label': 'Leads novos', text: nf(r.leads) }),
      el('td', { class: 'txt hide-sm', 'data-label': 'Gerado', text: new Date(r.criado_em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) + (r.por ? ` · ${r.por}` : '') }),
      el('td', { class: 'txt hide-sm', 'data-label': 'Textos', text: (r.origem === 'ia' ? 'IA' : 'Padrão') + (r.editado ? ', editados' : '') }),
      el('td', { class: 'txt acts' },
        el('button', { type: 'button', class: 'lu-ghost sm', text: 'Abrir', onclick: () => abrir(r.id) }),
        el('button', { type: 'button', class: 'lu-ghost sm danger', text: 'Excluir', 'aria-label': `Excluir relatório de ${r.cliente}`, onclick: () => excluir(r) })))));
  };

  const desenhar = () => {
    visor.replaceChildren(montar(atual, editando));
    $('.act-dg-editar', main).textContent = editando ? 'Parar de editar' : 'Editar textos';
    $('.act-dg-editar', main).setAttribute('aria-pressed', editando ? 'true' : 'false');
    $('.act-dg-salvar', main).hidden = !editando;
    if (editando) $$('[data-k]', visor).forEach((e) => e.addEventListener('input', () => { sujo = true; }));
  };

  const coletar = () => {
    const t = structuredClone(atual.textos);
    $$('[data-k]', visor).forEach((e) => definir(t, e.dataset.k, paraTexto(e)));
    return t;
  };

  const salvar = async () => {
    const t = coletar();
    const b = $('.act-dg-salvar', main); b.disabled = true;
    try {
      await rpc('atend_diagnostico_salvar', { p_id: atual.id, p_textos: t });
      atual.textos = t; sujo = false; toast('Textos salvos.');
    } catch (e) { toast(e.message, true); } finally { b.disabled = false; }
  };

  const abrir = async (id) => {
    if (sujo && !confirm('Há textos editados sem salvar. Descartar?')) return;
    try {
      atual = await rpc('atend_diagnostico', { p_id: id });
      if (!atual) { toast('Relatório não encontrado.', true); return; }
      editando = false; sujo = false;
      $('.slot-dg-titulo', main).textContent = `${atual.cliente} · ${dataCurta(atual.inicio)} a ${dataCurta(atual.fim)}`;
      const avisos = [];
      if (atual.textos_origem !== 'ia') avisos.push('Textos padrão: a IA não respondeu quando o relatório foi gerado. Revise antes de enviar.');
      if (atual.dados?.crm?.fonte === 'banco') avisos.push('O funil veio do banco (o CRM não respondeu), então os números por etapa podem estar abaixo do real.');
      if ((atual.dados?.crm?.falhas || []).length) avisos.push('Algumas subcontas não responderam no CRM: ' + atual.dados.crm.falhas.map((f) => f.conta).join(', ') + '.');
      $('.slot-dg-aviso', main).textContent = avisos.join(' ');
      $('.slot-dg-aviso', main).hidden = !avisos.length;
      $('.act-dg-lista', main).hidden = !(atual.dados?.sinal_lista || []).length;
      topo.hidden = false; $('.dg-gerar', main).hidden = true; $('.dg-hist', main).hidden = true;
      desenhar();
      topo.scrollIntoView({ block: 'start' });
    } catch (e) { toast(e.message, true); }
  };

  const fechar = () => {
    if (sujo && !confirm('Há textos editados sem salvar. Descartar?')) return;
    atual = null; editando = false; sujo = false;
    visor.replaceChildren(); topo.hidden = true;
    $('.dg-gerar', main).hidden = false; $('.dg-hist', main).hidden = false;
    carregarLista().catch(() => {});
  };

  const excluir = async (r) => {
    if (!confirm(`Excluir o relatório de ${r.cliente} (${dataCurta(r.inicio)} a ${dataCurta(r.fim)})? Não dá para desfazer.`)) return;
    try { await rpc('atend_diagnostico_excluir', { p_id: r.id }); toast('Relatório excluído.'); carregarLista(); } catch (e) { toast(e.message, true); }
  };

  const imprimir = () => {
    if (editando && sujo) { toast('Salve os textos antes de baixar o PDF.', true); return; }
    const area = $('#print-area');
    area.replaceChildren(montar(atual, false));
    document.body.classList.add('dg-imprimindo');
    const antes = document.title;
    document.title = `Diagnóstico Comercial - ${atual.cliente} - ${atual.fim}`;
    const fim_ = () => { document.body.classList.remove('dg-imprimindo'); area.replaceChildren(); document.title = antes; window.removeEventListener('afterprint', fim_); };
    window.addEventListener('afterprint', fim_);
    setTimeout(() => window.print(), 60);
  };

  const baixarLista = () => {
    const ls = atual.dados?.sinal_lista || [];
    const curto = nomesCurtos(atual.dados?.consultores || []);
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const linhas = [['Contato', 'Telefone', 'Consultor', 'Última mensagem do cliente'].map(esc).join(';'),
      ...ls.map((x) => [x.nome, x.telefone, curto(x.consultor), x.ultima ? new Date(x.ultima).toLocaleString('pt-BR') : ''].map(esc).join(';'))];
    const a = el('a', { href: URL.createObjectURL(new Blob(['﻿' + linhas.join('\n')], { type: 'text/csv;charset=utf-8' })), download: `conversas-aguardando-${atual.cliente}-${atual.fim}.csv` });
    document.body.append(a); a.click(); a.remove();
  };

  $('.act-dg-voltar', main).addEventListener('click', fechar);
  $('.act-dg-editar', main).addEventListener('click', () => {
    if (editando && sujo) { if (!confirm('Parar de editar sem salvar? As mudanças serão descartadas.')) return; sujo = false; }
    editando = !editando; desenhar();
  });
  $('.act-dg-salvar', main).addEventListener('click', salvar);
  $('.act-dg-pdf', main).addEventListener('click', imprimir);
  $('.act-dg-lista', main).addEventListener('click', baixarLista);

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const msg = $('.slot-dg-status', main);
    if (!selCli.value) { msg.textContent = 'Escolha o cliente.'; msg.className = 'lu-msg erro slot-dg-status'; selCli.focus(); return; }
    if (!ini.value || !fim.value || ini.value > fim.value) { msg.textContent = 'Confira o período.'; msg.className = 'lu-msg erro slot-dg-status'; return; }
    const btn = $('.act-dg-gerar', main);
    btn.disabled = true; btn.textContent = 'Gerando…';
    msg.className = 'lu-msg slot-dg-status';
    msg.textContent = 'Lendo as conversas, o funil no CRM e escrevendo os textos. Leva cerca de 1 minuto.';
    try {
      const { data } = await sb.auth.getSession();
      const token = data?.session?.access_token;
      if (!token) throw new Error('Sua sessão expirou. Entre novamente.');
      const horario = {
        semana: [$('.f-dg-sem-a', main).value, $('.f-dg-sem-b', main).value],
        sabado: satOn.checked ? [$('.f-dg-sab-a', main).value, $('.f-dg-sab-b', main).value] : null,
      };
      const r = await fetch(N8N_DIAGNOSTICO, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ token, cliente: Number(selCli.value), inicio: ini.value, fim: fim.value, horario }) });
      let j = {};
      try { j = await r.json(); } catch { /* sem corpo */ }
      if (!r.ok || !j.ok) throw new Error(j.message || 'Não foi possível gerar o relatório. Tente de novo em alguns minutos.');
      msg.textContent = '';
      toast(j.message || 'Relatório gerado.');
      await abrir(j.id);
    } catch (e) {
      msg.className = 'lu-msg erro slot-dg-status';
      msg.textContent = /Failed to fetch|NetworkError/i.test(e.message) ? 'Não foi possível falar com o gerador. Tente de novo em alguns minutos.' : e.message;
    } finally { btn.disabled = false; btn.textContent = 'Gerar relatório'; }
  });

  try { await Promise.all([carregarClientes(), carregarLista()]); }
  catch (e) { toast(e.message, true); }
};
