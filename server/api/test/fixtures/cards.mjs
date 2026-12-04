// 样例装载：把 fixtures 变成 repo.messagesOfDay 的形状，给预览脚本和评测脚本共用。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export const FIXTURE_FILE = path.join(here, 'cards.fixtures.json');

export function loadFixtures(file = FIXTURE_FILE) {
  const raw = fs.readFileSync(file, 'utf8');
  const data = JSON.parse(raw);
  return Array.isArray(data) ? data : data.days || [];
}

/**
 * @param f fixture 里的一天
 * @param opts user/partner 的 id（默认 u1/u2，和 writeCard 的 user.id 对得上）
 * @returns 按 seq 升序的消息数组
 */
export function toMessages(f, { user = 'u1', partner = 'u2' } = {}) {
  const out = [];
  for (const m of f.messages || []) {
    out.push({
      id: out.length + 1,
      seq: Number(m.seq) || out.length + 1,
      senderId: m.from === 'me' ? user : partner,
      kind: m.kind,
      body: m.kind === 'text' ? String(m.body || '') : null,
      mediaId: m.kind === 'image' ? `img-${f.name}-${m.seq}` : null,
      voiceSec: m.kind === 'voice' ? 12 : null,
      recalledAt: m.recalled ? '2026-01-01T00:00:00Z' : null,
      createdAt: m.at || null,
    });
  }
  // fixture 只写 imageCount 时，补几条没有字节的图片消息（模型看不到图，只影响张数和 C）
  let seq = out.reduce((n, m) => Math.max(n, m.seq), 0);
  for (let i = 0; i < (f.imageCount || 0); i += 1) {
    seq += 1;
    out.push({
      id: out.length + 1,
      seq,
      senderId: partner,
      kind: 'image',
      body: null,
      mediaId: `img-${f.name}-auto-${i + 1}`,
      voiceSec: null,
      recalledAt: null,
      createdAt: null,
    });
  }
  return out.sort((a, b) => a.seq - b.seq);
}

export function sourceText(messages) {
  return (messages || [])
    .filter((m) => m && m.kind === 'text' && !m.recalledAt)
    .map((m) => String(m.body || ''))
    .join('\n');
}
