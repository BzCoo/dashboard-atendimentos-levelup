-- Relatórios PDF (Diagnóstico Comercial): números do período, textos editáveis e histórico.
-- Os números são calculados pelo n8n (fluxo "DASH ATENDIMENTOS - Diagnóstico comercial"), que chama
-- dash_atend.diagnostico_dados com a conexão de serviço (a leitura das mensagens passa de 8 s).

CREATE TABLE IF NOT EXISTS dash_atend.diagnosticos (
  id bigserial PRIMARY KEY,
  cliente_id bigint,
  cliente text NOT NULL,
  contas bigint[] NOT NULL,
  inicio date NOT NULL,
  fim date NOT NULL,
  horario jsonb NOT NULL,
  dados jsonb NOT NULL,
  textos jsonb NOT NULL DEFAULT '{}',
  textos_origem text,                 -- 'ia' ou 'regras'
  criado_por uuid,
  criado_em timestamptz NOT NULL DEFAULT now(),
  atualizado_por uuid,
  atualizado_em timestamptz
);
ALTER TABLE dash_atend.diagnosticos ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS diagnosticos_criado_idx ON dash_atend.diagnosticos (criado_em DESC);

-- Dentro do horário comercial? h = {"semana":["08:00","18:00"],"sabado":["08:00","13:00"]|null}
CREATE OR REPLACE FUNCTION dash_atend.diag_no_horario(p_ts timestamptz, p_h jsonb)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  WITH l AS (SELECT (p_ts AT TIME ZONE 'America/Sao_Paulo') AS t)
  SELECT CASE
    WHEN extract(isodow FROM l.t) BETWEEN 1 AND 5 THEN l.t::time >= (p_h->'semana'->>0)::time AND l.t::time < (p_h->'semana'->>1)::time
    WHEN extract(isodow FROM l.t) = 6 AND jsonb_typeof(p_h->'sabado') = 'array' THEN l.t::time >= (p_h->'sabado'->>0)::time AND l.t::time < (p_h->'sabado'->>1)::time
    ELSE false END
  FROM l
$$;

CREATE OR REPLACE FUNCTION dash_atend.diagnostico_dados(p_contas bigint[], p_ini date, p_fim date, p_h jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO '' AS $function$
DECLARE
  v_ini timestamptz := (p_ini::timestamp AT TIME ZONE 'America/Sao_Paulo');
  v_fim timestamptz := ((p_fim + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo');
  v_por_conta boolean := cardinality(p_contas) > 1;
BEGIN
  RETURN (
    WITH nomes AS (SELECT * FROM dash_atend.nomes_etapas(p_contas)),
    contas AS (SELECT id, trim(both chr(10) from name) AS nome FROM metrics_dev.ghl_accounts WHERE id = ANY (p_contas)),
    att AS (
      SELECT a.*, c.nome AS conta_nome, n.nome AS etapa,
        CASE WHEN v_por_conta THEN c.nome ELSE COALESCE(NULLIF(trim(a.assigned_user_name_snapshot), ''), 'Sem responsável') END AS consultor
      FROM metrics_dev.ghl_attendances a
      JOIN contas c ON c.id = a.ghl_account_id
      LEFT JOIN nomes n ON n.loja_id = a.ghl_account_id AND n.stage_id = a.pipeline_stage_id
    ),
    -- primeira mensagem (não de sistema) de cada atendimento com cliente escrevendo no período
    prim AS (
      SELECT DISTINCT ON (m.attendance_id) m.attendance_id, m.direction
      FROM metrics_dev.ghl_messages m
      WHERE m.attendance_id IN (SELECT id FROM att WHERE first_customer_message_at >= v_ini - interval '1 day' AND first_customer_message_at < v_fim)
        AND NOT COALESCE(m.is_system_event, false)
      ORDER BY m.attendance_id, m.sent_at, m.id
    ),
    leads AS (
      SELECT a.*, dash_atend.diag_no_horario(a.first_customer_message_at, p_h) AS no_horario,
        (a.first_customer_message_at AT TIME ZONE 'America/Sao_Paulo') AS local_t
      FROM att a JOIN prim p ON p.attendance_id = a.id
      WHERE p.direction = 'inbound' AND a.first_customer_message_at >= v_ini AND a.first_customer_message_at < v_fim
        AND COALESCE(a.etapa, '') !~* 'n[aã]o\s*(é|e)?\s*lead'
    ),
    prospec AS (
      SELECT a.consultor, count(*) AS n FROM att a JOIN prim p ON p.attendance_id = a.id
      WHERE p.direction = 'outbound' AND COALESCE(a.opportunity_created_at, a.first_customer_message_at) >= v_ini
        AND COALESCE(a.opportunity_created_at, a.first_customer_message_at) < v_fim
      GROUP BY 1
    ),
    -- mensagens do período (conversas dos atendimentos destas contas)
    msg AS (
      SELECT m.attendance_id, m.sent_at, m.direction, m.body,
        (m.direction = 'outbound' AND NOT COALESCE(m.is_automated, false) AND COALESCE(m.author_type, '') NOT IN ('automation', 'system')) AS humano
      FROM metrics_dev.ghl_messages m
      WHERE m.attendance_id IN (SELECT id FROM att) AND m.sent_at >= v_ini AND m.sent_at < v_fim AND NOT COALESCE(m.is_system_event, false)
    ),
    seq AS (
      SELECT x.*, lag(x.direction) OVER w AS dir_ant,
        min(CASE WHEN x.humano THEN x.sent_at END) OVER (PARTITION BY x.attendance_id ORDER BY x.sent_at ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING) AS prox_resp
      FROM (SELECT * FROM msg WHERE direction = 'inbound' OR humano) x
      WINDOW w AS (PARTITION BY x.attendance_id ORDER BY x.sent_at)
    ),
    turnos AS (
      SELECT s.attendance_id, extract(epoch FROM (s.prox_resp - s.sent_at)) AS seg
      FROM seq s WHERE s.direction = 'inbound' AND s.dir_ant IS DISTINCT FROM 'inbound' AND s.prox_resp IS NOT NULL
    ),
    turnos_c AS (SELECT a.consultor, t.seg FROM turnos t JOIN att a ON a.id = t.attendance_id),
    -- temas: % das conversas com mensagem do cliente no período em que ele cita cada tema
    conv_cli AS (
      SELECT attendance_id, string_agg(lower(COALESCE(body, '')), ' ') AS txt
      FROM msg WHERE direction = 'inbound' GROUP BY attendance_id
    ),
    temas AS (
      SELECT count(*) AS conversas,
        count(*) FILTER (WHERE txt ~ '(financ|parcel|entrada|ficha|simula|cr[eé]dito|banco|score|cpf)') AS financiamento,
        count(*) FILTER (WHERE txt ~ '(pre[cç]o|valor|desconto|quanto (fica|sai|custa|é|e)|menor pre|negoci)') AS preco,
        count(*) FILTER (WHERE txt ~ '(troca|trocar|avaliar (o )?meu|avalia[cç][aã]o d[oa] meu|pegam? (o )?meu|pegam? usad|dar na troca|dou na troca)') AS troca,
        count(*) FILTER (WHERE txt ~ '(visita|endere[cç]|onde fica|onde voc[eê]s ficam|localiza|hor[aá]rio|passar a[ií]|passo a[ií]|vou a[ií]|ir a[ií]|ir na loja|agendar|test ?drive|abre (hoje|amanh|s[aá]bado|domingo))') AS visita,
        count(*) FILTER (WHERE txt ~ '(à vista|a vista|avista|pix|dinheiro)') AS avista
      FROM conv_cli
    ),
    -- conversas com sinal de compra esperando retorno (última mensagem do cliente)
    sinal AS (
      SELECT a.id, a.contact_name, a.contact_phone, a.consultor, a.last_message_at
      FROM att a JOIN conv_cli c ON c.attendance_id = a.id
      WHERE a.last_message_direction = 'inbound' AND a.last_message_at >= v_ini
        AND c.txt ~ '(financ|parcel|entrada|ficha|simula|troca|avalia[cç]|visita|endere[cç]|test drive|quando posso)'
    ),
    -- funil: etapa atual das oportunidades abertas
    funil AS (
      SELECT a.ghl_account_id AS conta, a.pipeline_stage_id AS stage_id, COALESCE(a.etapa, 'Sem etapa') AS etapa, count(*) AS n,
        count(*) FILTER (WHERE COALESCE(a.pipeline_stage_changed_at, a.opportunity_created_at, a.created_at) < now() - interval '14 days') AS parados
      FROM att a WHERE lower(COALESCE(a.opportunity_status, 'open')) = 'open' AND a.ghl_opportunity_id IS NOT NULL
      GROUP BY 1, 2, 3
    ),
    vendas AS (
      SELECT count(DISTINCT x.op) AS n FROM (
        SELECT a.ghl_opportunity_id AS op FROM att a WHERE a.converted_at >= v_ini AND a.converted_at < v_fim
        UNION SELECT a.ghl_opportunity_id FROM att a WHERE lower(COALESCE(a.opportunity_status, '')) = 'won' AND COALESCE(a.opportunity_status_changed_at, a.updated_at) >= v_ini AND COALESCE(a.opportunity_status_changed_at, a.updated_at) < v_fim
        UNION SELECT h.ghl_opportunity_id FROM metrics_dev.ghl_opportunity_stage_history h JOIN nomes n ON n.loja_id = h.ghl_account_id AND n.stage_id = h.stage_id
          WHERE h.ghl_account_id = ANY (p_contas) AND dash_atend.etapa_venda(n.nome) AND h.entered_at >= v_ini AND h.entered_at < v_fim
      ) x WHERE x.op IS NOT NULL
    ),
    novas_op AS (
      SELECT count(*) AS n, count(*) FILTER (WHERE COALESCE(NULLIF(trim(a.opportunity_source), ''), 'x') ~* '^(x|unknown|null|desconhecid)') AS sem_origem
      FROM att a WHERE a.opportunity_created_at >= v_ini AND a.opportunity_created_at < v_fim
    ),
    ativos AS (
      SELECT
        count(*) FILTER (WHERE dash_atend.etapa_venda(COALESCE(a.etapa, '')) OR a.etapa ~* '(p[oó]s.?venda|vendid|comprou aqui|cliente finalizado)' OR lower(COALESCE(a.opportunity_status, '')) = 'won') AS pos_venda,
        count(*) FILTER (WHERE a.etapa ~* '(parou de responder|n[aã]o respondeu|stand ?by|outra loja|recusad|perdid|insucesso|cpf ruim|desist)' OR lower(COALESCE(a.opportunity_status, '')) IN ('lost', 'abandoned')) AS encerradas
      FROM att a
    ),
    por_c AS (
      SELECT l.consultor,
        count(*) AS leads,
        count(*) FILTER (WHERE l.first_human_response_at IS NULL) AS sem_resposta,
        percentile_cont(.5) WITHIN GROUP (ORDER BY extract(epoch FROM (l.first_human_response_at - l.first_customer_message_at))) FILTER (WHERE l.no_horario AND l.first_human_response_at IS NOT NULL) AS med_exp_s,
        percentile_cont(.5) WITHIN GROUP (ORDER BY extract(epoch FROM (l.first_human_response_at - l.first_customer_message_at))) FILTER (WHERE l.first_human_response_at IS NOT NULL) AS med_24h_s,
        percentile_cont(.5) WITHIN GROUP (ORDER BY extract(epoch FROM (l.first_human_response_at - l.first_customer_message_at))) FILTER (WHERE NOT l.no_horario AND l.first_human_response_at IS NOT NULL) AS med_fora_s
      FROM leads l GROUP BY 1
    ),
    por_c2 AS (
      SELECT p.*, COALESCE(pr.n, 0) AS prospeccao,
        (SELECT round(100.0 * count(*) FILTER (WHERE t.seg <= 300) / NULLIF(count(*), 0)) FROM turnos_c t WHERE t.consultor = p.consultor) AS pct_5min,
        (SELECT round(avg(t.seg)) FROM turnos_c t WHERE t.consultor = p.consultor) AS media_s,
        (SELECT count(*) FROM sinal s WHERE s.consultor = p.consultor) AS sinal
      FROM por_c p LEFT JOIN prospec pr ON pr.consultor = p.consultor
    )
    SELECT jsonb_build_object(
      'inicio', p_ini, 'fim', p_fim, 'dias', p_fim - p_ini + 1, 'horario', p_h,
      'contas', (SELECT jsonb_agg(jsonb_build_object('id', id, 'nome', nome) ORDER BY nome) FROM contas),
      'agrupado_por', CASE WHEN v_por_conta THEN 'conta' ELSE 'responsavel' END,
      'leads', (SELECT count(*) FROM leads),
      'leads_fora', (SELECT count(*) FROM leads WHERE NOT no_horario),
      'leads_domingo', (SELECT count(*) FROM leads WHERE extract(isodow FROM local_t) = 7),
      'por_hora', (SELECT jsonb_agg(jsonb_build_object('h', h, 'n', (SELECT count(*) FROM leads l WHERE extract(hour FROM l.local_t) = h),
          'fora', (SELECT count(*) FROM leads l WHERE extract(hour FROM l.local_t) = h AND NOT l.no_horario)) ORDER BY h) FROM generate_series(0, 23) h),
      'por_dia', (SELECT jsonb_agg(jsonb_build_object('d', d, 'n', (SELECT count(*) FROM leads l WHERE extract(isodow FROM l.local_t) = d)) ORDER BY d) FROM generate_series(1, 7) d),
      'consultores', COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.leads DESC) FROM por_c2 p), '[]'),
      'med_exp_s', (SELECT percentile_cont(.5) WITHIN GROUP (ORDER BY extract(epoch FROM (first_human_response_at - first_customer_message_at))) FROM leads WHERE no_horario AND first_human_response_at IS NOT NULL),
      'med_fora_s', (SELECT percentile_cont(.5) WITHIN GROUP (ORDER BY extract(epoch FROM (first_human_response_at - first_customer_message_at))) FROM leads WHERE NOT no_horario AND first_human_response_at IS NOT NULL),
      'sem_resposta', (SELECT count(*) FROM leads WHERE first_human_response_at IS NULL),
      'temas', (SELECT to_jsonb(t) FROM temas t),
      'sinal_compra', (SELECT count(*) FROM sinal),
      'sinal_lista', COALESCE((SELECT jsonb_agg(jsonb_build_object('nome', contact_name, 'telefone', contact_phone, 'consultor', consultor, 'ultima', last_message_at) ORDER BY last_message_at DESC) FROM sinal), '[]'),
      'funil', COALESCE((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.n DESC) FROM funil f), '[]'),
      'vendas', (SELECT n FROM vendas),
      'vendas_status', (SELECT count(*) FROM att a WHERE lower(COALESCE(a.opportunity_status, '')) = 'won' AND COALESCE(a.opportunity_status_changed_at, a.updated_at) >= v_ini AND COALESCE(a.opportunity_status_changed_at, a.updated_at) < v_fim),
      'novas_oportunidades', (SELECT n FROM novas_op),
      'sem_origem', (SELECT sem_origem FROM novas_op),
      'pos_venda', (SELECT pos_venda FROM ativos),
      'encerradas', (SELECT encerradas FROM ativos),
      'conversas_ativas', (SELECT count(DISTINCT attendance_id) FROM msg),
      'mensagens', (SELECT count(*) FROM msg),
      'gerado_em', now()
    )
  );
END $function$;
REVOKE ALL ON FUNCTION dash_atend.diagnostico_dados(bigint[], date, date, jsonb) FROM PUBLIC, anon, authenticated;

-- Página: clientes com subcontas ativas (para escolher o diagnóstico)
CREATE OR REPLACE FUNCTION public.atend_diagnostico_clientes()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  PERFORM dash_atend.exigir_admin();
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', c.id, 'nome', c.name,
      'contas', (SELECT jsonb_agg(jsonb_build_object('id', a.id, 'nome', trim(both chr(10) from a.name)) ORDER BY a.name) FROM metrics_dev.ghl_accounts a WHERE a.client_id = c.id AND a.is_active)) ORDER BY c.name)
    FROM public.clients c WHERE EXISTS (SELECT 1 FROM metrics_dev.ghl_accounts a WHERE a.client_id = c.id AND a.is_active)), '[]');
END $function$;

CREATE OR REPLACE FUNCTION public.atend_diagnosticos()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  PERFORM dash_atend.exigir_admin();
  RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'cliente', d.cliente, 'inicio', d.inicio, 'fim', d.fim, 'criado_em', d.criado_em,
      'leads', d.dados->'leads', 'origem', d.textos_origem, 'editado', d.atualizado_em IS NOT NULL,
      'por', COALESCE(NULLIF(m.nome, ''), u.email)) ORDER BY d.criado_em DESC)
    FROM (SELECT * FROM dash_atend.diagnosticos ORDER BY criado_em DESC LIMIT 60) d
    LEFT JOIN auth.users u ON u.id = d.criado_por LEFT JOIN dash_atend.membros m ON m.user_id = d.criado_por), '[]');
END $function$;

CREATE OR REPLACE FUNCTION public.atend_diagnostico(p_id bigint)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
BEGIN
  PERFORM dash_atend.exigir_admin();
  RETURN (SELECT to_jsonb(d) - 'criado_por' - 'atualizado_por' FROM dash_atend.diagnosticos d WHERE d.id = p_id);
END $function$;

CREATE OR REPLACE FUNCTION public.atend_diagnostico_salvar(p_id bigint, p_textos jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_user uuid := dash_atend.exigir_admin();
BEGIN
  IF jsonb_typeof(p_textos) <> 'object' THEN RAISE EXCEPTION 'Textos invalidos'; END IF;
  UPDATE dash_atend.diagnosticos SET textos = p_textos, atualizado_por = v_user, atualizado_em = now() WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Relatorio nao encontrado'; END IF;
  RETURN jsonb_build_object('ok', true);
END $function$;

CREATE OR REPLACE FUNCTION public.atend_diagnostico_excluir(p_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_user uuid := dash_atend.exigir_admin();
BEGIN
  DELETE FROM dash_atend.diagnosticos WHERE id = p_id;
  INSERT INTO dash_atend.eventos (user_id, acao, detalhe) VALUES (v_user, 'diagnostico_excluir', jsonb_build_object('id', p_id));
  RETURN jsonb_build_object('ok', true);
END $function$;

-- Chamado pelo fluxo do n8n com o login da pessoa: confirma que é da equipe e devolve as subcontas do cliente
CREATE OR REPLACE FUNCTION public.atend_diagnostico_pedir(p_cliente bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_user uuid := dash_atend.exigir_admin();
BEGIN
  INSERT INTO dash_atend.eventos (user_id, acao, detalhe) VALUES (v_user, 'diagnostico_gerar', jsonb_build_object('cliente', p_cliente));
  RETURN jsonb_build_object('user', v_user, 'cliente', (SELECT name FROM public.clients WHERE id = p_cliente),
    'contas', (SELECT jsonb_agg(jsonb_build_object('id', id, 'nome', trim(both chr(10) from name), 'location_id', ghl_location_id, 'pipeline_id', ghl_pipeline_id) ORDER BY id)
      FROM metrics_dev.ghl_accounts WHERE client_id = p_cliente AND is_active));
END $function$;

-- Chamado pelo n8n (service_role) para gravar o relatório pronto
CREATE OR REPLACE FUNCTION public.atend_service_diagnostico_salvar(p jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE v_id bigint;
BEGIN
  INSERT INTO dash_atend.diagnosticos (cliente_id, cliente, contas, inicio, fim, horario, dados, textos, textos_origem, criado_por)
  VALUES ((p->>'cliente_id')::bigint, COALESCE(p->>'cliente', 'Cliente'),
    ARRAY(SELECT (x->>'id')::bigint FROM jsonb_array_elements(p->'contas') x), (p->>'inicio')::date, (p->>'fim')::date,
    p->'horario', p->'dados', COALESCE(p->'textos', '{}'), p->>'origem', NULLIF(p->>'user', '')::uuid)
  RETURNING id INTO v_id;
  RETURN v_id;
END $function$;
REVOKE ALL ON FUNCTION public.atend_service_diagnostico_salvar(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.atend_service_diagnostico_salvar(jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.atend_diagnostico_clientes(), public.atend_diagnosticos(), public.atend_diagnostico(bigint),
  public.atend_diagnostico_salvar(bigint, jsonb), public.atend_diagnostico_excluir(bigint), public.atend_diagnostico_pedir(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.atend_diagnostico_clientes(), public.atend_diagnosticos(), public.atend_diagnostico(bigint),
  public.atend_diagnostico_salvar(bigint, jsonb), public.atend_diagnostico_excluir(bigint), public.atend_diagnostico_pedir(bigint) TO authenticated;
