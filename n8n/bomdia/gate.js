if($execution.mode!=='production')return [];
const manual=$('Painel - validar pedido').isExecuted&&$('Painel - validar pedido').first().json.ok===true;
if(manual)return $input.all();
if(!$('Pular feriados nacionais').isExecuted)return [];
const now=$now.setZone('America/Sao_Paulo');if(now.hour!==9||now.minute!==15)return [];
return $input.all();
