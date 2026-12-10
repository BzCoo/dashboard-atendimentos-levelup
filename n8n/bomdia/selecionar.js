const latest=new Map();
for(const {json:r} of $input.all()){
if(!/^[0-9]+@g\.us$/.test(String(r.grupo_jid||'')))continue;
const t=Date.parse(r.evento_em);if(!Number.isFinite(t))throw new Error('Histórico CRM inválido');
const old=latest.get(r.grupo_jid),ot=old?Date.parse(old.evento_em):-1;
if(!old||t>ot||(t===ot&&r.ativo===false))latest.set(r.grupo_jid,r);
}
const campos=['','segunda','terca','quarta','quinta','sexta'];
const agora=$now.setZone('America/Sao_Paulo');
// Envio manual pelo botão "Enviar agora" da Central: usa o texto do dia escolhido e não depende do horário
const manual=$('Painel - validar pedido').isExecuted&&$('Painel - validar pedido').first().json.ok===true;
const diaManual=manual?String($('Painel - validar pedido').first().json.dia||''):'';
const campo=manual?diaManual:campos[agora.weekday];
if(!campo)return [];
const ativos=[...latest.values()].filter(r=>r.ativo===true).sort((a,b)=>a.grupo_jid.localeCompare(b.grupo_jid));
// Textos, liga/desliga do automático e grupos fora do bom dia vêm da Central LevelUp (Comunicação > Bom dia).
// Se o banco não responder, usa os textos do nó EDITAR - Mensagens da semana (como antes).
const vaiEnviar=$execution.mode==='production'&&(manual||(agora.hour===9&&agora.minute===15));
const SB=String($env.SUPABASE_URL||'').replace(/\/$/,'');
const SK=String($env.SUPABASE_SECRET_KEY||'');
if(SB&&SK){
  try{
    const r=await this.helpers.httpRequest({method:'POST',url:SB+'/rest/v1/rpc/atend_service_bomdia_preparar',headers:{apikey:SK,Authorization:'Bearer '+SK,'Content-Type':'application/json'},body:{p_grupos:ativos.map(x=>x.grupo_jid),p_enviar:vaiEnviar,p_dia:campo,p_origem:manual?'manual':'agenda'},json:true,timeout:60000});
    if(r&&r.ativo===false)return [];
    if(Array.isArray(r?.mensagens))return r.mensagens.filter(m=>m&&m.grupo_jid&&String(m.mensagem||'').trim()).map(m=>({json:{grupo_jid:m.grupo_jid,mensagem:m.mensagem,etiqueta:'CRM',origem:manual?'painel-manual':'painel'}}));
  }catch(e){/* cai no texto do fluxo */}
}
if(manual)throw new Error('Envio manual: o banco não respondeu; nada foi enviado.');
const mensagem=String($('EDITAR - Mensagens da semana').first().json[campo]||'').trim();
if(!mensagem)throw new Error('Preencha a mensagem de '+campo+' no nó EDITAR - Mensagens da semana');
return ativos.map(r=>({json:{grupo_jid:r.grupo_jid,mensagem,etiqueta:'CRM',evento_em:r.evento_em,origem:'fluxo'}}));
