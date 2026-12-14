-- Relatórios PDF: conversas retomadas e avanços que vieram das automações da LevelUp
-- (disparos para contatos parados, IA que identifica visita na conversa e organização da fila "Aguardando").
-- No PDF isso aparece como resultado do processo da loja; a origem fica só na tela da equipe.
CREATE OR REPLACE FUNCTION dash_atend.diagnostico_retomadas(p_contas bigint[], p_ini date, p_fim date)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path TO '' AS $function$
DECLARE
  v_ini timestamptz := (p_ini::timestamp AT TIME ZONE 'America/Sao_Paulo');
  v_fim timestamptz := ((p_fim + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo');
  v_re text := '(visit|agend|negoc|cr[eé]dit|aprov|ficha|venda|vendid)';
BEGIN
  RETURN (
    WITH nomes AS MATERIALIZED (SELECT * FROM dash_atend.nomes_etapas(p_contas)),
    att AS MATERIALIZED (
      SELECT a.id, a.ghl_account_id, a.contact_name, a.assigned_user_name_snapshot, a.pipeline_stage_id, a.pipeline_stage_changed_at,
        a.first_customer_message_at, a.pipeline_last_classification, a.pipeline_last_analyzed_at, a.pipeline_last_target_stage_id
      FROM metrics_dev.ghl_attendances a WHERE a.ghl_account_id = ANY (p_contas)),
    -- disparos automáticos no período
    am AS MATERIALIZED (
      SELECT m.attendance_id, m.sent_at FROM metrics_dev.ghl_messages m JOIN att ON att.id = m.attendance_id
      WHERE m.author_type = 'automation' AND m.direction = 'outbound' AND m.sent_at >= v_ini AND m.sent_at < v_fim),
    ms AS MATERIALIZED (
      SELECT m.attendance_id, m.sent_at, m.direction FROM metrics_dev.ghl_messages m
      WHERE m.attendance_id IN (SELECT DISTINCT attendance_id FROM am) AND NOT COALESCE(m.is_system_event, false)
        AND m.sent_at >= v_ini - interval '8 days' AND m.sent_at < v_fim + interval '8 days'),
    -- primeiro disparo para quem estava sem falar com a loja havia 7 dias ou mais
    parados AS (
      SELECT DISTINCT ON (am.attendance_id) am.attendance_id, am.sent_at FROM am
      WHERE NOT EXISTS (SELECT 1 FROM ms WHERE ms.attendance_id = am.attendance_id AND ms.direction = 'inbound'
        AND ms.sent_at BETWEEN am.sent_at - interval '7 days' AND am.sent_at)
      ORDER BY am.attendance_id, am.sent_at),
    -- resposta em menos de 3 minutos costuma ser mensagem automática do próprio cliente (empresa), então não conta
    resp AS (
      SELECT p.*,
        (SELECT min(ms.sent_at) FROM ms WHERE ms.attendance_id = p.attendance_id AND ms.direction = 'inbound' AND ms.sent_at > p.sent_at + interval '3 minutes' AND ms.sent_at < p.sent_at + interval '7 days') AS resp_em,
        (SELECT max(x.sent_at) FROM metrics_dev.ghl_messages x WHERE x.attendance_id = p.attendance_id AND x.sent_at < p.sent_at - interval '1 minute' AND NOT COALESCE(x.is_system_event, false)) AS antes
      FROM parados p),
    retomadas AS (
      SELECT r.*, a.contact_name, a.assigned_user_name_snapshot, a.ghl_account_id,
        CASE WHEN n.nome ~* v_re AND COALESCE(a.pipeline_stage_changed_at, 'infinity') > r.resp_em THEN n.nome END AS etapa_av,
        CASE WHEN n.nome ~* v_re AND COALESCE(a.pipeline_stage_changed_at, 'infinity') > r.resp_em THEN a.pipeline_stage_changed_at END AS av_em
      FROM resp r JOIN att a ON a.id = r.attendance_id
      LEFT JOIN nomes n ON n.loja_id = a.ghl_account_id AND n.stage_id = a.pipeline_stage_id
      WHERE r.resp_em IS NOT NULL),
    -- visitas que a IA identificou na conversa e levou para a etapa no CRM
    ia AS (
      SELECT a.id AS attendance_id, a.contact_name, a.assigned_user_name_snapshot, a.ghl_account_id, n.nome AS etapa,
        a.pipeline_last_analyzed_at AS em, a.first_customer_message_at
      FROM att a JOIN nomes n ON n.loja_id = a.ghl_account_id AND n.stage_id = a.pipeline_last_target_stage_id
      WHERE a.pipeline_last_classification = 'MOVER' AND a.pipeline_last_analyzed_at >= v_ini AND a.pipeline_last_analyzed_at < v_fim + interval '1 day'),
    contas AS (SELECT id, trim(both chr(10) from name) AS nome FROM metrics_dev.ghl_accounts WHERE id = ANY (p_contas)),
    casos AS (
      SELECT 'retomada' AS tipo, r.contact_name AS nome, COALESCE(NULLIF(trim(r.assigned_user_name_snapshot), ''), c.nome) AS consultor,
        r.sent_at AS contato_em, r.resp_em, r.av_em, r.etapa_av AS etapa,
        CASE WHEN r.antes IS NOT NULL THEN round(extract(epoch FROM (r.sent_at - r.antes)) / 86400) END AS parado_dias, 1 AS prio
      FROM retomadas r JOIN contas c ON c.id = r.ghl_account_id WHERE r.etapa_av IS NOT NULL
      UNION ALL
      SELECT 'visita', i.contact_name, COALESCE(NULLIF(trim(i.assigned_user_name_snapshot), ''), c.nome), i.first_customer_message_at, NULL, i.em, i.etapa,
        NULL, 2
      FROM ia i JOIN contas c ON c.id = i.ghl_account_id
      WHERE i.attendance_id NOT IN (SELECT attendance_id FROM retomadas WHERE etapa_av IS NOT NULL)
      UNION ALL
      SELECT 'retomada', r.contact_name, COALESCE(NULLIF(trim(r.assigned_user_name_snapshot), ''), c.nome), r.sent_at, r.resp_em, NULL, NULL,
        CASE WHEN r.antes IS NOT NULL THEN round(extract(epoch FROM (r.sent_at - r.antes)) / 86400) END, 3
      FROM retomadas r JOIN contas c ON c.id = r.ghl_account_id
      WHERE r.etapa_av IS NULL AND r.attendance_id NOT IN (SELECT attendance_id FROM ia)
    ),
    casos_ok AS (
      -- nomes de contato que não são pessoas (vazios, a própria loja, empresas genéricas) ficam de fora
      SELECT * FROM casos
      WHERE length(regexp_replace(COALESCE(nome, ''), '[^[:alpha:]]', '', 'g')) >= 3
        AND nome !~* '(royal|compras|adicione|teste|loja|motors|ve[ií]culos|aquecedor|ltda|me$)'
    )
    SELECT jsonb_build_object(
      'parados_contatados', (SELECT count(*) FROM parados),
      'responderam', (SELECT count(*) FROM retomadas),
      'avancaram', (SELECT count(*) FROM retomadas WHERE etapa_av IS NOT NULL),
      'visitas_ia', (SELECT count(*) FROM ia WHERE etapa ~* '(visit|agend)'),
      'avancos_ia', (SELECT count(*) FROM ia),
      'organizados', (SELECT count(*) FROM metrics_dev.ghl_attendance_automation_events e WHERE e.ghl_account_id = ANY (p_contas)
        AND e.status = 'moved' AND e.event_at >= v_ini AND e.event_at < v_fim),
      -- até 6 casos de cada tipo, os mais recentes primeiro
      'casos', COALESCE((SELECT jsonb_agg(to_jsonb(x) - 'prio' - 'rn' ORDER BY x.prio, COALESCE(x.av_em, x.resp_em) DESC)
        FROM (SELECT c.*, row_number() OVER (PARTITION BY c.tipo, c.etapa IS NULL ORDER BY c.prio, COALESCE(c.av_em, c.resp_em) DESC) AS rn FROM casos_ok c) x WHERE x.rn <= 6), '[]')
    )
  );
END $function$;
REVOKE ALL ON FUNCTION dash_atend.diagnostico_retomadas(bigint[], date, date) FROM PUBLIC, anon, authenticated;
