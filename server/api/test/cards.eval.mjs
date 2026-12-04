#!/usr/bin/env node
// 评测：把 20 个固定的一天跑一遍（direct / ladder，可加 extract 关掉），输出指标。
//
// 用法：
//   node test/cards.eval.mjs                                  # 默认 ladder
//   node test/cards.eval.mjs --strategy direct,ladder
//   node test/cards.eval.mjs --strategy ladder --no-extract
//   node test/cards.eval.mjs --out out/cards.csv
//
// 没有配 LLM 时会跑确定性兜底：指标仍然能看（长度带、单调性、口吻），
// 「编造率 / 具体性」要配了模型才有意义。

import fs from 'node:fs';
import path from 'node:path';
import { writeCard, cardLengths, lengthFor, validateCard, nameList, proseOf, splitDatePrefix } from '../src/card-writer.js';
import { extractDayFacts } from '../src/card-facts.js';
import { similarity } from '../src/card-select.js';
import { loadFixtures, toMessages, sourceText, FIXTURE_FILE } from './fixtures/cards.mjs';
import { loadEnvFile, DEFAULT_ENV_FILE } from '../scripts/env.mjs';

const REVS = [1, 7, 14, 21];
const DATE_RE = /^\s*\d{1,2}\s*月\s*\d{1,2}\s*日\s*[·・.、,，:：\-—]?\s*/;

function parseArgs(argv) {
  const out = { strategy: ['ladder'], out: null, file: FIXTURE_FILE, extract: true, quiet: false, env: DEFAULT_ENV_FILE };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--strategy') out.strategy = String(argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean);
    else if (a === '--out') out.out = argv[++i];
    else if (a === '--file') out.file = argv[++i];
    else if (a === '--env') out.env = argv[++i];
    else if (a === '--no-env') out.env = null;
    else if (a === '--no-extract') out.extract = false;
    else if (a === '--quiet') out.quiet = true;
  }
  return out;
}

function pct(n, d) {
  return d ? `${Math.round((n / d) * 100)}%` : '-';
}

function avg(xs) {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

function quantile(xs, q) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

/** 具体性：期望里的事实（地名/物件/数量）在卡里出现了几个 */
function concreteness(text, expect = {}) {
  const terms = [...(expect.places || []), ...(expect.objects || []), ...(expect.numbers || [])];
  if (!terms.length) return null;
  const hit = terms.filter((t) => t && text.includes(t)).length;
  return hit / terms.length;
}

/** 编造：卡里两位数以上的数字，在原文里找不到 */
function unsupportedNumbers(text, source, day) {
  const body = text.replace(DATE_RE, '');
  const nums = body.match(/[0-9]{2,}/g) || [];
  return nums.filter((n) => !source.includes(n));
}

async function runOne(f, strategy, { extract }) {
  const messages = toMessages(f);
  const user = { id: 'u1' };
  const userName = f.userName || '';
  const partnerName = f.partnerName || '';
  const lengths = cardLengths(messages);
  const source = sourceText(messages);

  let facts = null;
  if (extract && strategy !== 'direct') {
    facts = await extractDayFacts({ day: f.day, messages, user, images: [], userName, partnerName });
  }

  const rows = [];
  let prev = null;
  for (const rev of REVS) {
    if (f.kept && rev > 1) break;
    const started = Date.now();
    const r = await writeCard({
      day: f.day, rev, messages, user,
      previousText: prev ? prev.text : null,
      previousStatus: prev ? prev.status : 'ok',
      facts: rev === 1 ? facts : null,
      strategy, userName, partnerName,
    });
    const L = lengthFor(rev, lengths);
    const prose = proseOf(rev, r.text, f.day);
    const check = validateCard(r.text, { rev, L, day: f.day, names: nameList(userName, partnerName), evidence: source });
    rows.push({
      rev, text: r.text, prose, L,
      len: [...(r.text || '')].length,
      proseLen: prose.length,
      totalLen: rev >= 21 ? r.text.length : prose.length,
      status: r.status, source: r.source, codes: r.codes || [], hard: check.hard,
      ms: Date.now() - started,
      overlap: prev ? similarity(proseOf(prev.rev, prev.text, f.day), prose) : null,
      dateOk: rev >= 21 ? splitDatePrefix(r.text, f.day).has : null,
      unsupported: unsupportedNumbers(r.text, source, f.day),
      concreteness: concreteness(prose, f.expect),
    });
    prev = r;
  }
  return { rows, lengths, facts };
}

function summarize(strategy, perDay) {
  const rows = perDay.flatMap((d) => d.rows);
  const n = rows.length;
  // 「不写超」是硬要求；「落在 ±20%」是参考（标准允许「不足就短」）
  const notLong = rows.filter((r) => r.L && r.proseLen <= Math.round(r.L * 1.3)).length;
  const inBand = rows.filter((r) => r.L && r.proseLen >= Math.round(r.L * 0.8) && r.proseLen <= Math.round(r.L * 1.2)).length;
  const monotonic = perDay.filter((d) => {
    const r = d.rows;
    if (r.length < 4) return true;
    return r[0].proseLen >= r[1].proseLen && r[1].proseLen >= r[2].proseLen && r[2].proseLen >= r[3].proseLen;
  }).length;
  const strict = perDay.filter((d) => {
    const r = d.rows;
    if (r.length < 4) return true;
    return r[0].proseLen > r[1].proseLen && r[1].proseLen > r[2].proseLen && r[2].proseLen > r[3].proseLen;
  }).length;
  const overlaps = rows.map((r) => r.overlap).filter((x) => x != null);
  const fabricated = rows.filter((r) => r.unsupported.length).length;
  const dateOk = rows.filter((r) => r.rev >= 21).map((r) => r.dateOk !== false);
  const concrete = rows.map((r) => r.concreteness).filter((x) => x != null);
  const firstPerson = rows.filter((r) => (r.codes || []).includes('first_person')).length;
  const imageWord = rows.filter((r) => (r.codes || []).includes('image_word')).length;
  const nickname = rows.filter((r) => (r.codes || []).includes('nickname')).length;
  const degraded = rows.filter((r) => r.status !== 'ok').length;
  const ms = rows.map((r) => r.ms);
  return {
    strategy,
    cards: n,
    degraded: pct(degraded, n),
    notLong: pct(notLong, n),
    inBand: pct(inBand, n),
    monotonic: pct(monotonic, perDay.length),
    strict: pct(strict, perDay.length),
    overlap: overlaps.length ? avg(overlaps).toFixed(2) : '-',
    fabricated: pct(fabricated, n),
    firstPerson: pct(firstPerson, n),
    imageWord: pct(imageWord, n),
    nickname: pct(nickname, n),
    datePrefix: pct(dateOk.filter(Boolean).length, dateOk.length),
    concrete: concrete.length ? avg(concrete).toFixed(2) : '-',
    p50: quantile(ms, 0.5),
    p95: quantile(ms, 0.95),
  };
}

function toCsv(strategies, results) {
  const head = ['strategy', 'fixture', 'day', 'rev', 'status', 'source', 'len', 'proseLen', 'L', 'codes', 'overlap', 'unsupported', 'concreteness'];
  const lines = [head.join(',')];
  for (const s of strategies) {
    for (const d of results[s]) {
      for (const r of d.rows) {
        lines.push([
          s, d.fixture, d.day, r.rev, r.status, r.source, r.len, r.proseLen, r.L,
          [...new Set([...(r.codes || []), ...(r.hard || [])])].join('+'),
          r.overlap == null ? '' : r.overlap.toFixed(2),
          r.unsupported.join('+'),
          r.concreteness == null ? '' : r.concreteness.toFixed(2),
        ].join(','));
      }
    }
  }
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.env) loadEnvFile(args.env);
  console.log(`env: ${process.env.LLM_MODEL ? `真模型 ${process.env.LLM_MODEL}` : '没配 key（兜底）'}`);
  const days = loadFixtures(args.file);
  const results = {};
  for (const strategy of args.strategy) {
    results[strategy] = [];
    for (const f of days) {
      const { rows, lengths, facts } = await runOne(f, strategy, { extract: args.extract });
      results[strategy].push({ fixture: f.name, day: f.day, rows, lengths, facts });
      if (!args.quiet) {
        const bad = rows.filter((r) => r.status !== 'ok' || r.hard.length);
        console.log(`${strategy.padEnd(7)} ${f.name.padEnd(18)} ${bad.length ? '⚠' : '✓'} ${bad.map((r) => `rev${r.rev}:${r.status}${r.hard.length ? `[${r.hard.join('+')}]` : ''}`).join(' ') || ''}`);
      }
    }
  }

  const summaries = args.strategy.map((s) => summarize(s, results[s]));
  console.log('\n指标（20 天 × 4 档）：');
  console.table(summaries);

  const csv = toCsv(args.strategy, results);
  if (args.out) {
    const file = path.resolve(args.out);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${csv}\n`, 'utf8');
    console.log(`\n明细写到 ${file}`);
  }

  const bad = summaries.filter((s) => Number(s.fabricated === '0%') === false && s.fabricated !== '-');
  if (bad.length) {
    console.log('\n⚠ 有编造嫌疑：配了模型后这一项必须是 0%');
  }
}

main().catch((e) => {
  console.error('[eval]', e && (e.stack || e.message));
  process.exitCode = 1;
});
