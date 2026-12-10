-- Bom dia enviado na hora pelo painel (botão "Enviar agora" em Comunicação › Bom dia).
-- O interruptor da página passa a ser só do envio automático (9h15); o envio manual funciona com ele desligado.
-- p_origem: 'agenda' (9h15) respeita o interruptor; 'manual' ignora. p_dia escolhe o texto (segunda..sexta); sem ele, usa o dia de hoje.
DROP FUNCTION IF EXISTS public.atend_service_bomdia_preparar(text[], boolean);
CREATE OR REPLACE FUNCTION public.atend_service_bomdia_preparar(p_grupos text[], p_enviar boolean DEFAULT false, p_dia text DEFAULT NULL, p_origem text DEFAULT 'agenda')
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE c jsonb; v_dia text; v_texto text; r jsonb := '[]'; j text; v_msg text;
BEGIN
  SELECT valor INTO c FROM dash_atend.config WHERE chave = 'bom_dia';
  INSERT INTO dash_atend.bomdia_grupos (jid, visto_em) SELECT x, now() FROM unnest(p_grupos) x WHERE x ~ '^[0-9]+@g\.us$'
    ON CONFLICT (jid) DO UPDATE SET visto_em = now();
  IF COALESCE(p_origem, 'agenda') <> 'manual' AND NOT COALESCE((c->>'ativo')::boolean, true) THEN
    RETURN jsonb_build_object('ativo', false, 'mensagens', '[]'::jsonb);
  END IF;
  v_dia := CASE WHEN p_dia IN ('segunda','terca','quarta','quinta','sexta') THEN p_dia
    ELSE (ARRAY['segunda','terca','quarta','quinta','sexta','sabado','domingo'])[extract(isodow FROM now() AT TIME ZONE 'America/Sao_Paulo')::int] END;
  v_texto := trim(COALESCE(c->'textos'->>v_dia, ''));
  IF v_texto = '' THEN RETURN jsonb_build_object('ativo', true, 'dia', v_dia, 'mensagens', '[]'::jsonb, 'aviso', 'sem texto para ' || v_dia); END IF;
  FOREACH j IN ARRAY p_grupos LOOP
    CONTINUE WHEN COALESCE(c->'excluidos', '[]'::jsonb) ? j;
    CONTINUE WHEN EXISTS (SELECT 1 FROM dash_atend.grupos_crm g WHERE g.jid = j AND g.pausado);
    v_msg := CASE WHEN EXISTS (SELECT 1 FROM dash_atend.grupos_crm g WHERE g.jid = j) THEN dash_atend.render_disparo(v_texto, j)
                  ELSE regexp_replace(v_texto, '\{[a-z_]+\}', '', 'g') END;
    r := r || jsonb_build_object('grupo_jid', j, 'mensagem', v_msg);
    IF p_enviar THEN UPDATE dash_atend.bomdia_grupos SET ultimo_preparo = now(), ultima_mensagem = left(v_msg, 500) WHERE jid = j; END IF;
  END LOOP;
  IF p_enviar THEN
    UPDATE dash_atend.config SET valor = valor || jsonb_build_object('ultimo_envio', now(), 'ultimo_total', jsonb_array_length(r), 'ultimo_origem', COALESCE(p_origem, 'agenda')), atualizado_em = now() WHERE chave = 'bom_dia';
  END IF;
  RETURN jsonb_build_object('ativo', true, 'dia', v_dia, 'mensagens', r);
END $function$;
REVOKE ALL ON FUNCTION public.atend_service_bomdia_preparar(text[], boolean, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atend_service_bomdia_preparar(text[], boolean, text, text) TO service_role;

-- Registro de quem pediu o envio manual (chamado pelo fluxo com o login da pessoa)
CREATE OR REPLACE FUNCTION public.atend_bomdia_pedir_envio(p_dia text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_user uuid := dash_atend.exigir_admin(); c jsonb;
BEGIN
  IF p_dia NOT IN ('segunda','terca','quarta','quinta','sexta') THEN RAISE EXCEPTION 'Escolha o dia do texto (segunda a sexta)'; END IF;
  SELECT valor INTO c FROM dash_atend.config WHERE chave = 'bom_dia';
  IF trim(COALESCE(c->'textos'->>p_dia, '')) = '' THEN RAISE EXCEPTION 'O texto de % está vazio', p_dia; END IF;
  IF (c->>'ultimo_envio') IS NOT NULL AND (c->>'ultimo_envio')::timestamptz > now() - interval '5 minutes' THEN
    RAISE EXCEPTION 'Um bom dia saiu há menos de 5 minutos. Espere um pouco antes de mandar de novo.';
  END IF;
  INSERT INTO dash_atend.eventos (user_id, acao, detalhe) VALUES (v_user, 'bomdia_enviar', jsonb_build_object('dia', p_dia));
  RETURN jsonb_build_object('ok', true, 'dia', p_dia);
END $function$;
REVOKE ALL ON FUNCTION public.atend_bomdia_pedir_envio(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atend_bomdia_pedir_envio(text) TO authenticated;
