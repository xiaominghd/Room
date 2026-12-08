-- 2026-12-06：21 天收尾只保留最终版卡（rev=21）
-- 旧版 rev1/7/14 的正文和 photos 一并删除；留过的一天仍由 day_keeps 拦住，不执行。
create or replace function purge_day(p_day bigint, p_card_text text default null)
returns void
language plpgsql
as $$
declare
  v_room uuid;
begin
  -- 锁住这一天：和「留」串行
  select room_id into v_room from days where id = p_day for update;
  if not found then
    raise exception '没有这一天';
  end if;

  -- 有人留过：不压、不删
  if exists (select 1 from day_keeps where day_id = p_day) then
    return;
  end if;

  -- 先定型：给这一天的每个人写 rev=21（已经写过就跳过）
  insert into day_cards (day_id, for_user, rev, text, status)
  select p_day, u.id, 21, p_card_text,
         case when p_card_text is null then 'degraded' else 'ok' end
  from users u
  where u.room_id = v_room and u.deleted_at is null
  on conflict (day_id, for_user, rev) do nothing;

  -- 只留最终版：旧版卡里的正文和 photos 不再保留
  delete from day_cards where day_id = p_day and rev <> 21;

  -- 再删原文：卡片不删（门口没取走的卡也留着）
  delete from messages where day_id = p_day and kind <> 'card';
end $$;
