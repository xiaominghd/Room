-- 通知偏好：先落库；推送通道还没接，开关只影响后续通知策略
alter table users
  add column if not exists notification_prefs jsonb not null default '{}'::jsonb;
