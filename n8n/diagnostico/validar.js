// Nó "Validar pedido" do fluxo "DASH ATENDIMENTOS - Diagnóstico comercial".
// A página Relatórios PDF manda {token, cliente, inicio, fim, horario} como text/plain.
// Só segue se o login for da equipe (Dev ou Gestor): o banco confere com o token da própria pessoa.
const SB = String($env.SUPABASE_URL || '').replace(/\/$/, '');
const PUB = 'sb_publishable_FgLVOWk8hlf-42DfNPSCGw_ihBAjxl5';
let b = $json.body;
if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
b = b || {};
const falha = (m) => [{ json: { ok: false, message: m } }];
const token = String(b.token || '');
if (!token) return falha('Faça login de novo.');
const cliente = Number(b.cliente);
if (!Number.isInteger(cliente) || cliente <= 0) return falha('Escolha o cliente.');
const dataOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(Date.parse(s + 'T12:00:00Z'));
const inicio = String(b.inicio || ''), fim = String(b.fim || '');
if (!dataOk(inicio) || !dataOk(fim) || inicio > fim) return falha('Período inválido.');
const dias = (Date.parse(fim) - Date.parse(inicio)) / 864e5 + 1;
if (dias > 120) return falha('Escolha um período de até 120 dias.');
const hora = (s, d) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(s || '')) ? String(s) : d);
const h = b.horario || {};
const semana = [hora(h.semana && h.semana[0], '08:00'), hora(h.semana && h.semana[1], '18:00')];
const sabado = h.sabado === null || h.sabado === false ? null : [hora(h.sabado && h.sabado[0], '08:00'), hora(h.sabado && h.sabado[1], '13:00')];
const horario = { semana, sabado };
let r;
try {
  r = await this.helpers.httpRequest({ method: 'POST', url: SB + '/rest/v1/rpc/atend_diagnostico_pedir', headers: { apikey: PUB, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: { p_cliente: cliente }, json: true, timeout: 20000 });
} catch (e) {
  const msg = e.response?.body?.message || e.response?.data?.message || e.description || '';
  return falha(msg ? String(msg).slice(0, 200) : 'Não foi possível confirmar seu acesso.');
}
const contas = (r && Array.isArray(r.contas) ? r.contas : []).filter((c) => Number.isInteger(Number(c.id)));
if (!contas.length) return falha('Esse cliente não tem subcontas ativas.');
const ids = contas.map((c) => Number(c.id));
// Valores já conferidos: só números, datas e horas validadas entram na consulta
const arr = `ARRAY[${ids.join(',')}]::bigint[]`;
const sql = `SET statement_timeout = '170s'; SELECT dash_atend.diagnostico_dados(${arr}, '${inicio}', '${fim}', '${JSON.stringify(horario)}'::jsonb) || jsonb_build_object('retomadas', dash_atend.diagnostico_retomadas(${arr}, '${inicio}', '${fim}')) AS dados;`;
return [{ json: { ok: true, user: r.user, cliente_id: cliente, cliente: r.cliente, contas, inicio, fim, horario, sql } }];
