-- 自检：标了「期望」的语句**都应该报错**。没报错 = 那条规则没锁住。
-- 每条独立执行（不包在一个事务里），一条失败不会牵连后面的。
-- 跑法：docker cp verify.sql room-db:/tmp/ && docker exec room-db psql -U room -d room -f /tmp/verify.sql

-- ---------------------------------------------------------------- 准备
insert into rooms (id, name, join_code)
values ('22222222-2222-2222-2222-222222222222', '自检房', 'ABC234')
on conflict (id) do nothing;

insert into users (id, phone, password_hash, room_id, slot, username, joined_at) values
  ('22222222-2222-2222-2222-22222222222a', '13900000011', 'x', '22222222-2222-2222-2222-222222222222', 1, '甲', now()),
  ('22222222-2222-2222-2222-22222222222b', '13900000012', 'x', '22222222-2222-2222-2222-222222222222', 2, '乙', now())
on conflict do nothing;

insert into days (room_id, day) values ('22222222-2222-2222-2222-222222222222', '2030-01-01')
on conflict (room_id, day) do nothing;

-- ---------------------------------------------------------------- 1 第三个人进不来
insert into users (phone, password_hash, room_id, slot, username, joined_at)
values ('13900000013', 'x', '22222222-2222-2222-2222-222222222222', 3, '丙', now());
-- 期望：slot_domain

-- ---------------------------------------------------------------- 2 同名进不来
-- 两间房各坐一个人，第二间房里再用同一个名字：名字唯一是「房间内」的，所以要看第一间房
insert into rooms (id, name, join_code)
values ('33333333-3333-3333-3333-333333333333', '另一间', 'XYZ789')
on conflict (id) do nothing;

insert into users (id, phone, password_hash, room_id, slot, username, joined_at) values
  ('33333333-3333-3333-3333-33333333333a', '13900000015', 'x', '33333333-3333-3333-3333-333333333333', 1, '丙', now())
on conflict do nothing;

insert into users (phone, password_hash, room_id, slot, username, joined_at)
values ('13900000016', 'x', '33333333-3333-3333-3333-333333333333', 2, '丙', now());
-- 期望：users_name（同一间房里重名）

-- ---------------------------------------------------------------- 3 空房间名
update rooms set name = '   ' where id = '22222222-2222-2222-2222-222222222222';
-- 期望：name_len

-- ---------------------------------------------------------------- 4 房间码带 0/1/I/O/L
update rooms set join_code = 'ABC01L' where id = '22222222-2222-2222-2222-222222222222';
-- 期望：code_shape

-- ---------------------------------------------------------------- 5 关门那句不能空
insert into door_closures (room_id, by_user, line)
values ('22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-22222222222a', '  ');
-- 期望：line_len

-- ---------------------------------------------------------------- 6 一个人只能关一道门
insert into door_closures (room_id, by_user, line)
values ('22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-22222222222a', '今晚到这儿');

insert into door_closures (room_id, by_user, line)
values ('22222222-2222-2222-2222-222222222222', '22222222-2222-2222-2222-22222222222a', '再关一次');
-- 期望：第二条 door_one_closed

-- ---------------------------------------------------------------- 7 没有卡不许开门
update door_closures set opened_at = now()
where room_id = '22222222-2222-2222-2222-222222222222'
  and by_user = '22222222-2222-2222-2222-22222222222a' and opened_at is null;
-- 期望：opened_needs_key

-- ---------------------------------------------------------------- 8 此刻一人一条
insert into day_moments (day_id, user_id, text)
select id, '22222222-2222-2222-2222-22222222222a', '今天不错'
from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01';

insert into day_moments (day_id, user_id, text)
select id, '22222222-2222-2222-2222-22222222222a', '再来一条'
from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01';
-- 期望：第二条 day_moments_pkey

-- ---------------------------------------------------------------- 9 同一条消息，同一个人只能标一次
insert into messages (room_id, day_id, seq, sender_id, kind, body, client_id)
select '22222222-2222-2222-2222-222222222222', id, 9001, '22222222-2222-2222-2222-22222222222a', 'text', '你好', 'verify-1'
from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01'
on conflict do nothing;

insert into day_marks (day_id, by_user, source_message_id, text)
select d.id, '22222222-2222-2222-2222-22222222222a', m.id, '你好'
from days d
join messages m on m.room_id = d.room_id and m.seq = 9001
where d.room_id = '22222222-2222-2222-2222-222222222222' and d.day = '2030-01-01'
on conflict do nothing;

insert into day_marks (day_id, by_user, source_message_id, text)
select d.id, '22222222-2222-2222-2222-22222222222a', m.id, '再标一次'
from days d
join messages m on m.room_id = d.room_id and m.seq = 9001
where d.room_id = '22222222-2222-2222-2222-222222222222' and d.day = '2030-01-01';
-- 期望：marks_one_per_person

-- ---------------------------------------------------------------- 10 生成好的卡不能改
insert into day_cards (day_id, for_user, rev, text)
select id, '22222222-2222-2222-2222-22222222222a', 1, '第一版'
from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01'
on conflict do nothing;

update day_cards set text = '偷偷改一句'
where for_user = '22222222-2222-2222-2222-22222222222a' and rev = 1
  and day_id = (select id from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01');
-- 期望：已经生成好的卡不能改

-- ---------------------------------------------------------------- 11 定型之后不再接受新版本
insert into day_cards (day_id, for_user, rev, text)
select id, '22222222-2222-2222-2222-22222222222b', 21, '定型'
from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01'
on conflict do nothing;

insert into day_cards (day_id, for_user, rev, text)
select id, '22222222-2222-2222-2222-22222222222b', 7, '迟到的第七版'
from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01';
-- 期望：已经定型

-- ---------------------------------------------------------------- 12 有人留：purge_day 不动原文
insert into day_keeps (day_id, user_id)
select id, '22222222-2222-2222-2222-22222222222a'
from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01'
on conflict do nothing;

select purge_day(
  (select id from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01'),
  '定型的一句话'
);

select count(*) as remaining_with_keep
from messages m
join days d on d.id = m.day_id
where d.room_id = '22222222-2222-2222-2222-222222222222'
  and d.day = '2030-01-01' and m.kind <> 'card';
-- 期望：remaining_with_keep = 1（原文还在）

-- ---------------------------------------------------------------- 13 没人留：原文删掉，卡片留下
delete from day_keeps
where day_id = (select id from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01');

select purge_day(
  (select id from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01'),
  '定型的一句话'
);

select count(*) as remaining_without_keep
from messages m
join days d on d.id = m.day_id
where d.room_id = '22222222-2222-2222-2222-222222222222'
  and d.day = '2030-01-01' and m.kind <> 'card';
-- 期望：remaining_without_keep = 0（原文删了）

select for_user, rev, status from day_cards
where day_id = (select id from days where room_id = '22222222-2222-2222-2222-222222222222' and day = '2030-01-01')
order by for_user, rev;
-- 期望：能看到 rev = 21 的行

-- ---------------------------------------------------------------- 清理
delete from day_marks where day_id in (select id from days where room_id = '22222222-2222-2222-2222-222222222222');
delete from day_moments where day_id in (select id from days where room_id = '22222222-2222-2222-2222-222222222222');
delete from day_cards where day_id in (select id from days where room_id = '22222222-2222-2222-2222-222222222222');
delete from day_keeps where day_id in (select id from days where room_id = '22222222-2222-2222-2222-222222222222');
delete from door_closures where room_id = '22222222-2222-2222-2222-222222222222';
delete from messages where room_id = '22222222-2222-2222-2222-222222222222';
delete from days where room_id = '22222222-2222-2222-2222-222222222222';
delete from users where room_id = '22222222-2222-2222-2222-222222222222';
delete from users where room_id = '33333333-3333-3333-3333-333333333333';
delete from rooms where id = '33333333-3333-3333-3333-333333333333';
delete from rooms where id = '22222222-2222-2222-2222-222222222222';
