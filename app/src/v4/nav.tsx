// 极简导航：一个栈 + 一层弹层。够用就好，不引第三方路由。
import React, { createContext, useContext, useMemo, useState } from 'react';
import type { Msg } from './api';

export type Route =
  | 'launch'
  | 'login'
  | 'register'
  | 'invite'
  | 'invite-h5'
  | 'room'
  | 'album'
  | 'day-card'
  | 'day-originals'
  | 'me'
  | 'profile'
  | 'account-security'
  | 'forgot-password'
  | 'change-password'
  | 'phone-change'
  | 'account-delete'
  | 'notifications'
  | 'export'
  | 'privacy'
  | 'terms'
  | 'feedback'
  | 'room-info'
  | 'live';

export type SheetName =
  | 'leave-room'
  | 'keep-day'
  | 'unkeep-day'
  | 'delete-mark'
  | 'rename'
  | 'logout-confirm'
  | 'notify-ask'
  | 'actions'
  | 'image-viewer';

type Nav = {
  route: Route;
  go: (r: Route, day?: string) => void;
  back: () => void;
  reset: (r: Route) => void;
  canBack: boolean;
  sheet: SheetName | null;
  open: (s: SheetName, message?: Msg) => void;
  close: () => void;
  toast: string;
  say: (t: string) => void;
  day?: string;
  /** 长按选中的消息；`actions` 弹层用它判断「引用 / 特别记忆」 */
  actionMessage: Msg | null;
  /** 正在引用的消息；输入栏据此显示引用条 */
  replyTarget: Msg | null;
  setReplyTarget: (m: Msg | null) => void;
  /** 数据变化计数器：标记/留/此刻后让当前页重新拉 */
  version: number;
  bump: () => void;
  /** 图片查看器：当前这一组图和索引 */
  viewerMediaIds: string[];
  viewerIndex: number;
  openViewer: (ids: string[], index?: number) => void;
  setViewerIndex: (index: number) => void;
  /** 从邀请页带过来的房间码；登录/注册后自动进房 */
  inviteCode: string;
  setInviteCode: (code: string) => void;
};

const Ctx = createContext<Nav | null>(null);

export function NavProvider({ children, initial = 'launch' }: { children: React.ReactNode; initial?: Route }) {
  const [stack, setStack] = useState<Route[]>([initial]);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [toast, setToast] = useState('');
  const [dayKey, setDayKey] = useState<string | undefined>();
  const [actionMessage, setActionMessage] = useState<Msg | null>(null);
  const [replyTarget, setReplyTarget] = useState<Msg | null>(null);
  const [version, setVersion] = useState(0);
  const [viewerMediaIds, setViewerMediaIds] = useState<string[]>([]);
  const [viewerIndex, setViewerIndex] = useState(0);
  const [inviteCode, setInviteCode] = useState('');

  const nav = useMemo<Nav>(() => {
    const say = (t: string) => {
      setToast(t);
      setTimeout(() => setToast(''), 1800);
    };
    return {
      route: stack[stack.length - 1],
      go: (r, d) => {
        setSheet(null);
        if (d) setDayKey(d);
        setStack((s) => [...s, r]);
      },
      back: () => setStack((s) => (s.length > 1 ? s.slice(0, -1) : s)),
      reset: (r) => {
        setSheet(null);
        setDayKey(undefined);
        setReplyTarget(null);
        setViewerMediaIds([]);
        setViewerIndex(0);
        setInviteCode('');
        setStack([r]);
      },
      canBack: stack.length > 1,
      sheet,
      open: (s, message) => {
        setActionMessage(message || null);
        setSheet(s);
      },
      close: () => { setSheet(null); setViewerMediaIds([]); setViewerIndex(0); },
      toast,
      say,
      day: dayKey,
      actionMessage,
      replyTarget,
      setReplyTarget,
      version,
      bump: () => setVersion((v) => v + 1),
      viewerMediaIds,
      viewerIndex,
      openViewer: (ids, index = 0) => {
        if (!ids.length) return;
        setViewerMediaIds(ids);
        setViewerIndex(Math.max(0, Math.min(index, ids.length - 1)));
        setSheet('image-viewer');
      },
      setViewerIndex,
      inviteCode,
      setInviteCode,
    };
  }, [stack, sheet, toast, dayKey, actionMessage, replyTarget, version, viewerMediaIds, viewerIndex, inviteCode]);

  return <Ctx.Provider value={nav}>{children}</Ctx.Provider>;
}

export function useNav() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useNav 必须在 NavProvider 里用');
  return v;
}
