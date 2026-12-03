// 把一天里的图片读成模型能吃的 image_url 块。
//
// 规则：
//   - 只取 kind=image、未撤回、有 mediaId 的消息
//   - 最多 CARD_MAX_IMAGES 张（默认 6），取最近的
//   - 单张和总量都有上限，避免请求体超过模型接口限制
//   - detail=low：512×512 足够判断「画面里有什么」，token 更省
//   - 读不到文件就跳过，不让一张坏图拖垮整张卡

const MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
};

const MAX_IMAGES = Number(process.env.CARD_MAX_IMAGES || 6);
const MAX_ONE_BYTES = Number(process.env.CARD_IMAGE_MAX_BYTES || 8 * 1024 * 1024);
const MAX_TOTAL_BYTES = Number(process.env.CARD_IMAGES_TOTAL_BYTES || 24 * 1024 * 1024);

/**
 * @param repo  store（需要 getMedia）
 * @param messages 当天消息（messagesOfDay 的返回）
 * @returns [{ type:'image_url', image_url:{ url, detail:'low' } }]
 */
export async function loadDayImageBlocks(repo, messages, options = {}) {
  const max = Number(options.max || MAX_IMAGES);
  const ids = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || m.recalledAt) continue;
    if (m.kind !== 'image' || !m.mediaId) continue;
    ids.push(m.mediaId);
  }
  const picked = ids.slice(-max); // 最近的

  const blocks = [];
  let total = 0;
  for (const id of picked) {
    const media = await repo.getMedia(id);
    if (!media || !media.bytes) continue;
    const bytes = Buffer.from(media.bytes);
    if (!bytes.length || bytes.length > MAX_ONE_BYTES) continue;
    if (total + bytes.length > MAX_TOTAL_BYTES) continue;
    const ext = String(media.ext || '').toLowerCase();
    const mime = media.contentType || MIME[ext] || '';
    if (!mime.startsWith('image/')) continue;
    total += bytes.length;
    blocks.push({
      type: 'image_url',
      image_url: { url: `data:${mime};base64,${bytes.toString('base64')}`, detail: 'low' },
    });
  }
  return blocks;
}
