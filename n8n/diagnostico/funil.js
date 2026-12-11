// Nó "Funil do CRM" do fluxo "DASH ATENDIMENTOS - Diagnóstico comercial".
// Conta as oportunidades abertas por etapa direto no CRM (o banco guarda só parte do histórico),
// além das bases de pós-venda e de negociações encerradas sem venda.
// Se o CRM falhar, o relatório segue com o funil calculado pelo banco.
const SB = String($env.SUPABASE_URL || '').replace(/\/$/, '');
const SK = String($env.SUPABASE_SECRET_KEY || '');
const call = async (fn, body, profile) => {
  const h = { apikey: SK, Authorization: 'Bearer ' + SK, 'Content-Type': 'application/json' };
  if (profile) { h['Content-Profile'] = profile; h['Accept-Profile'] = profile; }
  return await this.helpers.httpRequest({ method: 'POST', url: SB + '/rest/v1/rpc/' + fn, headers: h, body: body || {}, json: true, timeout: 30000 });
};
const pedido = $('Validar pedido').first().json;
let dados = $json.dados;
if (typeof dados === 'string') dados = JSON.parse(dados);
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const RE_ENCERRADA = /(PAROU DE RESPONDER|NAO RESPONDE|STAND ?BY|OUTRA LOJA|RECUSAD|PERDID|INSUCESSO|DESIST|SEM INTERESSE|CPF RUIM|REPROVAD)/;
const RE_POS = /(POS.?VENDA|POS VENDA|CLIENTE[S]? (FINALIZAD|ATIV)|VENDID|ENTREGUE)/;

const etapas = new Map(); // grupo -> {nome, n, pos, chaves}
// "ATENDIMENTO / INFORMAÇÕES" e "ATENDIMENTO" contam juntas; LEAD e LEADS também
const grupo = (k) => k.split(/\s*[\/\-|]\s*/)[0].replace(/S$/, '');
const falhas = [];
let posVenda = 0, encerradas = 0, perdidas = 0, totalAberto = 0;

const contar = async (token, qs) => {
  const r = await this.helpers.httpRequest({ method: 'GET', url: 'https://services.leadconnectorhq.com/opportunities/search', qs: { ...qs, limit: 1 }, headers: { Authorization: 'Bearer ' + token, Version: '2021-07-28', Accept: 'application/json' }, json: true, timeout: 30000 });
  return Number(r?.meta?.total || 0);
};

for (const c of pedido.contas) {
  try {
    const token = await call('get_ghl_account_token', { p_account_id: Number(c.id) }, 'metrics_dev');
    if (typeof token !== 'string' || !token) throw new Error('token do CRM ausente');
    const p = await this.helpers.httpRequest({ method: 'GET', url: 'https://services.leadconnectorhq.com/opportunities/pipelines', qs: { locationId: c.location_id }, headers: { Authorization: 'Bearer ' + token, Version: '2021-07-28', Accept: 'application/json' }, json: true, timeout: 30000 });
    const pipes = p.pipelines || [];
    const base = { location_id: c.location_id };
    for (const pipe of pipes) {
      const principal = pipe.id === c.pipeline_id;
      const ehPos = RE_POS.test(norm(pipe.name));
      if (ehPos && !principal) { posVenda += await contar(token, { ...base, pipeline_id: pipe.id, status: 'all' }); continue; }
      if (principal) perdidas += await contar(token, { ...base, pipeline_id: pipe.id, status: 'lost' });
      // Nos outros funis só interessam as etapas de pós-venda e de negociação encerrada
      const stages = (pipe.stages || []).slice().sort((a, b) => (a.position || 0) - (b.position || 0))
        .filter((st) => principal || RE_POS.test(norm(st.name)) || RE_ENCERRADA.test(norm(st.name)));
      for (let i = 0; i < stages.length; i += 5) {
        await Promise.all(stages.slice(i, i + 5).map(async (st) => {
          const n = await contar(token, { ...base, pipeline_id: pipe.id, pipeline_stage_id: st.id, status: 'open' });
          const k = norm(st.name);
          if (RE_POS.test(k)) { posVenda += n; return; }
          if (RE_ENCERRADA.test(k)) { encerradas += n; return; }
          if (!principal) return;
          totalAberto += n;
          const g = grupo(k);
          const e = etapas.get(g) || { nome: st.name, n: 0, pos: st.position || 0, chaves: new Set() };
          if (g === k) e.nome = st.name;
          e.n += n; e.pos = Math.min(e.pos, st.position || 0); e.chaves.add(k);
          etapas.set(g, e);
        }));
      }
    }
  } catch (e) {
    falhas.push({ conta: c.nome || c.id, erro: String(e?.response?.body?.message || e?.message || e).slice(0, 200) });
  }
}

// "Parados há mais de 14 dias" vem do banco, pela etapa atual de cada oportunidade
const parados = new Map();
for (const f of dados.funil || []) {
  const k = norm(f.etapa);
  const x = parados.get(k) || { n: 0, p: 0 };
  x.n += Number(f.n) || 0; x.p += Number(f.parados) || 0;
  parados.set(k, x);
}
// etapas com menos de 1% do funil (ex.: nomes de pessoas) ficam de fora do gráfico
const lista = [...etapas.values()].filter((e) => e.n > 0 && e.n >= totalAberto * 0.01).sort((a, b) => a.pos - b.pos).map((e) => {
  let n = 0, p = 0;
  for (const k of e.chaves) { const x = parados.get(k); if (x) { n += x.n; p += x.p; } }
  const nome = e.nome.charAt(0) + e.nome.slice(1).toLowerCase();
  return { nome, n: e.n, parados_pct: n ? Math.round((100 * p) / n) : null };
});
const okCrm = falhas.length < pedido.contas.length && lista.length > 0;
dados.crm = okCrm
  ? { fonte: 'crm', etapas: lista, total_aberto: totalAberto, pos_venda: posVenda, encerradas: encerradas + perdidas, falhas }
  : { fonte: 'banco', etapas: [...parados.entries()].map(([k, x]) => ({ nome: k, n: x.n, parados_pct: x.n ? Math.round((100 * x.p) / x.n) : null })).sort((a, b) => b.n - a.n).slice(0, 8),
      total_aberto: [...parados.values()].reduce((s, x) => s + x.n, 0), pos_venda: dados.pos_venda, encerradas: dados.encerradas, falhas };
delete dados.funil;
return [{ json: { dados } }];
