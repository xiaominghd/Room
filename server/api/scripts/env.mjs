// 读 server/.env：让预览/评测默认就用真模型，而不是每次都手工 export。
// 只补环境里还没有的变量（命令行/容器里显式给的值优先）。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
/** server/.env：scripts → api → server */
export const DEFAULT_ENV_FILE = path.resolve(here, '..', '..', '.env');

export function loadEnvFile(file = DEFAULT_ENV_FILE, { override = false } = {}) {
  if (!file || !fs.existsSync(file)) return { loaded: false, file, keys: [] };
  const keys = [];
  const text = fs.readFileSync(file, 'utf8');
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const k = m[1];
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    keys.push(k);
    if (override || process.env[k] === undefined) process.env[k] = v;
  }
  return { loaded: true, file, keys };
}
