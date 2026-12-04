#!/usr/bin/env node
// 预览一天的卡：不写库、不改数据，只把四档正文打出来（含字数/目标/状态/违规码）。
//
// 用法：
//   node scripts/card-preview.mjs --fixture 01-normal
//   node scripts/card-preview.mjs --fixture 01-normal --strategy direct
//   node scripts/card-preview.mjs --all --strategy direct,ladder
//   node scripts/card-preview.mjs --fixture 07-argument --json
//   node scripts/card-preview.mjs --fixture 01-normal --no-env     # 故意不读 .env，看兜底
//
// 默认会读 server/.env（真模型）；没有 key 时走确定性兜底：能看清「没有模型时长什么样」。

import { writeCard, cardLengths, lengthFor, validateCard, nameList } from '../src/card-writer.js';
import { extractDayFacts } from '../src/card-facts.js';
import { loadFixtures, toMessages, sourceText, FIXTURE_FILE } from '../test/fixtures/cards.mjs';
import { loadEnvFile, DEFAULT_ENV_FILE } from './env.mjs';

function parseArgs(argv) {
  const out = { strategy: ['ladder'], fixture: null, all: false, json: false, file: FIXTURE_FILE, env: DEFAULT_ENV_FILE };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--fixture') out.fixture = argv[++i];
    else if (a === '--all') out.all = true;
    else if (a === '--json') out.json = true;
    else if (a === '--file') out.file = argv[++i];
    else if (a === '--env') out.env = argv[++i];
    else if (a === '--no-env') out.env = null;
    else if (a === '--strategy') out.strategy = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--help' || a === '-h') out.help = true;
  }
  return out;
}

const REVS = [1, 7, 14, 21];

async function runOne(f, strategy) {
  const messages = toMessages(f);
  const user = { id: 'u1' };
  const userName = f.userName || '';
  const partnerName = f.partnerName || '';
  const lengths = cardLengths(messages);

  let facts = null;
  if (strategy !== 'direct') {
    facts = await extractDayFacts({ day: f.day, messages, user, images: [], userName, partnerName });
  }

  const rows = [];
  let prev = null;
  for (const rev of REVS) {
    if (f.kept && rev > 1) break; // 留过的那天停在 rev1
    const started = Date.now();
    const r = await writeCard({
      day: f.day, rev, messages, user,
      previousText: prev ? prev.text : null,
      previousStatus: prev ? prev.status : 'ok',
      facts: rev === 1 ? facts : null,
      strategy, userName, partnerName,
    });
    const check = validateCard(r.text, {
      rev, L: lengthFor(rev, lengths), day: f.day,
      names: nameList(userName, partnerName), evidence: sourceText(messages),
    });
    rows.push({
      rev,
      text: r.text,
      len: [...(r.text || '')].length,
      L: lengthFor(rev, lengths),
      status: r.status,
      source: r.source,
      codes: r.codes || [],
      hard: check.hard,
      ms: Date.now() - started,
    });
    prev = r;
  }
  return { facts, rows, lengths };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法：node scripts/card-preview.mjs --fixture <name> [--strategy ladder,direct] [--json] [--no-env]');
    return;
  }
  const env = args.env ? loadEnvFile(args.env) : { loaded: false };
  const days = loadFixtures(args.file);
  const picked = args.all ? days : days.filter((d) => !args.fixture || d.name === args.fixture);
  if (!picked.length) {
    console.error(`没有这个 fixture：${args.fixture || '(空)'}`);
    console.error(`可选：${days.map((d) => d.name).join(', ')}`);
    process.exitCode = 1;
    return;
  }
  if (!args.json) {
    const where = env.loaded ? `${env.file}（真模型：${process.env.LLM_MODEL || '?'}）` : '没有 .env / 没配 key（走兜底）';
    console.log(`env: ${where}`);
  }

  const payload = [];
  for (const f of picked) {
    for (const strategy of args.strategy) {
      const { facts, rows, lengths } = await runOne(f, strategy);
      const item = {
        fixture: f.name, day: f.day, strategy, lengths,
        facts: facts ? { ok: facts.ok, error: facts.error || null } : null,
        rows,
      };
      payload.push(item);
      if (args.json) continue;
      console.log(`\n=== ${f.name} · ${f.day} · ${strategy} ===`);
      console.log(`C=${lengths.C} L1=${lengths.L1} L7=${lengths.L7} L14=${lengths.L14} L21=${lengths.L21}`
        + (facts ? ` facts=${facts.ok ? 'ok' : `fail(${facts.error})`}` : ''));
      for (const r of rows) {
        const codes = [...new Set([...(r.codes || []), ...(r.hard || [])])];
        console.log(`  rev${r.rev} ${r.len}/${r.L}字 ${r.status} ${r.source}${codes.length ? ` [${codes.join('+')}]` : ''} ${r.ms}ms`);
        console.log(`    ${r.text}`);
      }
    }
  }
  if (args.json) console.log(JSON.stringify(payload, null, 2));
}

main().catch((e) => {
  console.error('[preview]', e && (e.stack || e.message));
  process.exitCode = 1;
});
