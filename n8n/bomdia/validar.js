// Nó "Painel - validar pedido" do fluxo "WhatsApp - Bom dia grupos etiqueta CRM" (OjYTYkCYWus8MlW5).
// O botão "Enviar agora" da Central (Comunicação › Bom dia) manda {token, dia} como text/plain.
// O pedido só segue se o login for da equipe (Dev ou Gestor): o banco confere com o token da própria pessoa.
const SB = String($env.SUPABASE_URL || '').replace(/\/$/, '');
const PUB = 'sb_publishable_FgLVOWk8hlf-42DfNPSCGw_ihBAjxl5';
let b = $json.body;
if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
b = b || {};
const token = String(b.token || '');
const dia = String(b.dia || '');
if (!token) return [{ json: { ok: false, message: 'Faça login de novo.' } }];
try {
  await this.helpers.httpRequest({ method: 'POST', url: SB + '/rest/v1/rpc/atend_bomdia_pedir_envio', headers: { apikey: PUB, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: { p_dia: dia }, json: true, timeout: 20000 });
} catch (e) {
  const msg = e.response?.body?.message || e.response?.data?.message || e.description || '';
  return [{ json: { ok: false, message: msg ? String(msg).slice(0, 200) : 'Não foi possível confirmar seu acesso.' } }];
}
return [{ json: { ok: true, message: 'Enviando', dia, manual: true } }];
