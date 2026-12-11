// Nó "Juntar e salvar" do fluxo "DASH ATENDIMENTOS - Diagnóstico comercial".
// Usa o texto da IA só se ele vier no mesmo formato do rascunho; senão fica o texto por regras.
const SB = String($env.SUPABASE_URL || '').replace(/\/$/, '');
const SK = String($env.SUPABASE_SECRET_KEY || '');
const pedido = $('Validar pedido').first().json;
const base = $('Textos por regras').first().json;
const regras = base.textos;
let ia = null;
try {
  const c = $json.choices && $json.choices[0] && $json.choices[0].message && $json.choices[0].message.content;
  if (c) ia = JSON.parse(c);
} catch (e) { ia = null; }

// Confere se b tem a mesma forma de a (chaves, tipos e tamanho das listas)
const mesmaForma = (a, b) => {
  if (Array.isArray(a)) return Array.isArray(b) && b.length === a.length && a.every((x, i) => mesmaForma(x, b[i]));
  if (a && typeof a === 'object') return b && typeof b === 'object' && !Array.isArray(b) && Object.keys(a).every((k) => mesmaForma(a[k], b[k]));
  if (typeof a === 'string') return typeof b === 'string' && (a === '' || b.trim() !== '');
  return typeof a === typeof b;
};
let textos = regras, origem = 'regras';
if (ia && mesmaForma(regras, ia)) {
  // números de destaque e níveis sempre vêm das regras
  ia.s1.kpis.forEach((k, i) => { k.v = regras.s1.kpis[i].v; });
  ia.s4.ativos.forEach((k, i) => { k.n = regras.s4.ativos[i].n; });
  const NIV = ['ALTO', 'MÉDIO', 'BAIXO', 'SUPORTE'];
  ia.s5.iniciativas.forEach((x, i) => {
    if (!NIV.includes(x.impacto)) x.impacto = regras.s5.iniciativas[i].impacto;
    if (!NIV.includes(x.esforco)) x.esforco = regras.s5.iniciativas[i].esforco;
  });
  textos = ia; origem = 'ia';
}
const id = await this.helpers.httpRequest({
  method: 'POST', url: SB + '/rest/v1/rpc/atend_service_diagnostico_salvar',
  headers: { apikey: SK, Authorization: 'Bearer ' + SK, 'Content-Type': 'application/json' },
  body: { p: { cliente_id: pedido.cliente_id, cliente: pedido.cliente, contas: pedido.contas.map((c) => ({ id: c.id })), inicio: pedido.inicio, fim: pedido.fim, horario: pedido.horario, dados: base.dados, textos, origem, user: pedido.user } },
  json: true, timeout: 30000,
});
return [{ json: { ok: true, id: Number(id), origem, message: origem === 'ia' ? 'Relatório gerado.' : 'Relatório gerado com textos padrão (a IA não respondeu).' } }];
