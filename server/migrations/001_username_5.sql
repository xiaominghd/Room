-- 2026-12-04：用户名收紧到 1–5 字（房间名仍是 1–12）
alter table users drop constraint if exists name_len;
alter table users add constraint name_len
  check (username is null or char_length(btrim(username)) between 1 and 5);
