#!/usr/bin/env node
// 重写已经存在的卡：老版本写作器留下的 ok 卡，sync 会跳过（「已有正常卡就不再动」），
// 所以换模型/换规则之后要一次性重做。默认 dry-run，只报告会动哪些天。
//
// 只动「没人留、还没有 rev21」的天；留过的天停在 rev1，定型的天不再改。
//
// 跑法（容器里，DATABASE_URL 已经配好）：
//   docker cp server/api/scripts/recard.mjs room-api:/app/scripts/recard.mjs
//   docker exec room-api node scripts/recard.mjs                     # dry-run
//   docker exec room-api node scripts/recard.mjs --room <uuid>       # 只做一间房
//   docker exec room-api node scripts/recard.mjs --apply --limit 50  # 真写
//
// 参数：
//   --apply          真删真写（默认只看）
//   --room <uuid>    只处理一间房
//   --from/--to YYYY-MM-DD  日期范围
//   --limit N        最多处理几天（默认 50）
//   --budget N       最多调几次模型（默认 200）

import pg from 'pg';
import * as D from '../src/domain.js';
import { createPgRepo } from '../src/store-pg.js';
import { syncDayCards } from '../src/cards.js';
import { writeCard } from '../src/card-writer.js';

const TZ = process.env.ROOM_TZ || 'Asia/Shanghai';

function parseArgs(argv) {
  const out = { apply: false, room: null, from: null, to: null, limit: 50, budget: 200 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--apply') out.apply = true;
    else if (a === '--room') out.room = argv[++i];
    else if (a === '--from') out.from = argv[++i];
    else if (a === '--to') out.to = argv[++i];
    else if (a === '--limit') out.limit = Number(argv[++i]);
    else if (a === '--budget') out.budget = Number(argv[++i]);
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!process.env.DATABASE_URL) {
    console.error('没有 DATABASE_URL：在容器里跑（docker exec room-api node scripts/recard.mjs）');
    process.exitCode = 1;
    return;
  }
  const repo = await createPgRepo(process.env.DATABASE_URL);
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();

  const today = D.todayIn(TZ);
  const days = await repo.daysBefore(args.to || today);
  const budget = { left: args.budget };
  let considered = 0;
  let touched = 0;
  let calls = 0;

  try {
    for (const d of days) {
      if (touched >= args.limit) break;
      if (args.from && D.toYmd(d.day) < args.from) continue;
      if (args.room && d.roomId !== args.room) continue;

      const keeps = await repo.keepsOf(d.id);
      if (keeps.length) continue; // 留过：停在 rev1，不动
      const cards = await repo.cardsOf(d.id);
      if (cards.some((c) => Number(c.rev) >= 21)) continue; // 已定型：不再改
      const messages = await repo.messagesOfDay(d.id);
      if (!messages.some((m) => !m.recalledAt && (m.kind !== 'text' || String(m.body || '').trim()))) continue;

      considered += 1;
      const oldText = cards.length ? (cards.find((c) => c.rev === 1) || cards[0]).text : '(没有卡)';
      const day = D.toYmd(d.day);
      if (!args.apply) {
        console.log(`[dry] ${day} 房间 ${String(d.roomId).slice(0, 8)} 现有 ${cards.length} 版，会重做：${String(oldText).slice(0, 40)}`);
        touched += 1;
        continue;
      }

      await client.query('delete from day_cards where day_id=$1 and rev < 21', [d.id]);
      const users = await repo.members(d.roomId);
      if (!users.length) continue;
      const before = budget.left;
      const res = await syncDayCards(repo, {
        day: { ...d, day },
        age: D.ageDays(day, today),
        today,
        users,
        final: false, // 重做不动原文、不写 21
        write: (a) => writeCard({ ...a, budget }),
      });
      calls += before - budget.left;
      touched += 1;
      const fresh = await repo.cardsOf(d.id);
      const rev1 = fresh.find((c) => c.rev === 1);
      console.log(`[done] ${day} 新增 ${res.created.length} 版 调用 ${before - budget.left} 次 → ${String(rev1 && rev1.text).slice(0, 60)}`);
      if (budget.left <= 0) {
        console.log('模型调用次数用完了，剩下的下次再跑（先 --budget 调大）');
        break;
      }
    }
  } finally {
    await client.end();
    if (repo.close) await repo.close();
  }

  console.log(`\n${args.apply ? '已重做' : '会重做'} ${touched} 天（候选 ${considered} 天，调用 ${calls} 次，剩余预算 ${budget.left}）`);
  if (!args.apply) console.log('确认无误后加 --apply 才会真的删旧卡并重写');
}

main().catch((e) => {
  console.error('[recard]', e && (e.stack || e.message));
  process.exitCode = 1;
});
