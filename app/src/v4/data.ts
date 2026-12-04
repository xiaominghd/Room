// 假数据：先把「形态」铺满，接口后面再一个个换掉。
// 和 demo 里的 S 对应，文案一模一样。

export type M = {
  id: string;
  seq: number;
  from: 'me' | 'them';
  kind: 'text' | 'voice' | 'image' | 'card';
  body?: string;
  dur?: string;
  place?: string;
  time: string;
  marked?: boolean;
  status?: 'sending' | 'sent' | 'failed';
};

export type Day = {
  date: string; // 10 月 17 日
  key: string; // 2025-10-17
  age: number;
  keeps: { me?: boolean; them?: boolean };
  card?: { my: string; theirs: string; rev?: number };
  photos?: number; // 老字段：只有数量；接口回的是 photoList
  photoList?: { id: string; mediaId?: string; mark?: boolean }[];
  originals?: M[];
  moment?: { me?: string; them?: string };
  marks?: string[]; // 自己标的特别记忆：只在原文页显示成小点
};

export const ME = { name: '小满', phone: '138****8000', joined: '2025 年 9 月 12 日' };
export const THEM = { name: '阿澄' };
export const ROOM = { name: '我们的房间', code: '7K2M9X' };

export const MESSAGES: M[] = [
  { id: 'm1', seq: 1, from: 'me', kind: 'text', body: '晚上吃什么？我回来路上可以带点菜', time: '20:48', marked: true },
  { id: 'm2', seq: 2, from: 'them', kind: 'text', body: '都行，冰箱里有昨天的排骨', time: '20:52' },
  { id: 'm3', seq: 3, from: 'them', kind: 'voice', dur: '0:12', time: '20:55' },
  { id: 'm4', seq: 4, from: 'them', kind: 'text', body: '周末去试试新开的店吧，听说要提前订位', time: '21:02' },
  { id: 'm5', seq: 5, from: 'me', kind: 'text', body: '那订周六晚上？', time: '21:05', status: 'sent' },
];

export const DAYS: Day[] = [
  {
    date: '10 月 17 日',
    key: '2025-10-17',
    age: 0,
    keeps: {},
    card: {
      my: '今天还没结束，卡会在明天出现。',
      theirs: '',
    },
    originals: MESSAGES,
    moment: { me: '今天还行' },
  },
  {
    date: '10 月 16 日',
    key: '2025-10-16',
    age: 1,
    keeps: { me: true },
    photos: 6,
    card: {
      my: '白天各忙各的，晚上聊到想吃什么。阿澄提议周末去试新开的店，你下班路上拍了很好看的云。',
      theirs: '她把话说清楚了，我没接住。但那天没有变坏。',
    },
    originals: [
      { id: 'd1', seq: 1, from: 'them', kind: 'text', body: '今天有点累，先不聊了', time: '22:10' },
      { id: 'd2', seq: 2, from: 'me', kind: 'text', body: '好，早点睡', time: '22:12' },
      { id: 'd3', seq: 3, from: 'them', kind: 'image', time: '22:14', place: '楼下' },
      { id: 'd4', seq: 4, from: 'them', kind: 'voice', dur: '0:12', time: '22:15' },
      { id: 'd5', seq: 5, from: 'them', kind: 'text', body: '嗯。明天说', time: '22:16' },
    ],
    moment: { me: '下班路上顺手拍的', them: '今天云很好看' },
    marks: ['周末去试试新开的店'],
  },
  {
    date: '10 月 9 日',
    key: '2025-10-09',
    age: 8,
    keeps: { them: true },
    photos: 2,
    card: {
      my: '那天你们只说了几句，但她记住了你随口提的那件小事。',
      theirs: '他没当回事，我当了回事。',
    },
    originals: [
      { id: 'e1', seq: 1, from: 'me', kind: 'text', body: '周末要不要回去一趟', time: '20:10' },
      { id: 'e2', seq: 2, from: 'them', kind: 'text', body: '看看吧', time: '20:40' },
    ],
  },
  {
    date: '10 月 2 日',
    key: '2025-10-02',
    age: 15,
    keeps: {},
    photos: 1,
    card: {
      my: '那天说了很多计划，最后什么也没定下来。',
      theirs: '说了很多，做了一点。',
    },
    originals: [
      { id: 'f1', seq: 1, from: 'me', kind: 'text', body: '十一要不要出去', time: '15:20' },
      { id: 'f2', seq: 2, from: 'them', kind: 'text', body: '再说吧', time: '15:40' },
    ],
  },
];
export const HOW_IT_WORKS = [
  { k: '记忆', v: '第二天成卡；第 7、14 天各压一次；第 21 天定型，原文同时消失。' },
  { k: 'AI', v: '读原文和上一版卡；关门时读你写的那句。不留存，不训练。' },
  { k: '停', v: '关门真的收不到消息；想再开，要先写一张卡递出去。' },
];

export const PRIVACY = [
  '手机号是唯一编号，密码只存哈希，不存证件与真名。',
  '消息原文留 21 天，到期从服务器删除；留过的照片与卡永久保留。',
  'AI 第 1 天读原文生成卡，之后读上一版卡压缩；开门时读关门期间的上下文；不留存、不用于训练。',
  '忘记密码只能人工重置：用注册手机号发短信给运营者。',
  '日志不记消息内容、不记手机号、不记密码。',
];

export const TERMS = [
  '这个房间只有两个人。房间码谁拿到谁就能进，满两个人后失效。',
  '房间里的内容属于你们两个人；相册是共同的，任何一方都不能单方删除。',
  '不要用这个房间做违法的事。',
];

export const FEEDBACK = {
  email: 'hi@room.example',
  phone: '138 0013 8000',
};

export const RESET_PHONE = '138 0013 8000';
