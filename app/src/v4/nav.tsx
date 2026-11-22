// 极简导航：一个栈 + 一层弹层。够用就好，不引第三方路由。
import React, { createContext, useContext, useMemo, useState } from 'react';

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
  | 'how-it-works'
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
  open: (s: SheetName) => void;
  close: () => void;
  toast: string;
  say: (t: string) => void;
  day?: string;
};

const Ctx = createContext<Nav | null>(null);

export function NavProvider({ children, initial = 'launch' }: { children: React.ReactNode; initial?: Route }) {
  const [stack, setStack] = useState<Route[]>([initial]);
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [toast, setToast] = useState('');
  const [dayKey, setDayKey] = useState<string | undefined>();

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
        setStack([r]);
      },
      canBack: stack.length > 1,
      sheet,
      open: (s) => setSheet(s),
      close: () => setSheet(null),
      toast,
      say,
      day: dayKey,
    };
  }, [stack, sheet, toast, dayKey]);

  return <Ctx.Provider value={nav}>{children}</Ctx.Provider>;
}

export function useNav() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useNav 必须在 NavProvider 里用');
  return v;
}
