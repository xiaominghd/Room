// 房间 · App 入口
// 24 个页面全都在（形态照 demo），里面先用假数据；聊天/登录/关门已经接真接口。
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, SafeAreaView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { NavProvider, useNav } from './src/v4/nav';
import { Sheets } from './src/v4/sheets';
import { C } from './src/v4/theme';
import { api, getToken, setToken } from './src/v4/api';
import { Toast } from './src/v4/ui';
import { clearSession, loadSession, saveSession } from './src/v4/session';
import { registerPushToken } from './src/v4/push';
import { Invite, InviteH5, Launch, Login, Register } from './src/v4/screens/onboarding';
import { Room } from './src/v4/screens/room';
import { Album, DayCard, DayOriginals } from './src/v4/screens/album';
import {
  AccountDelete,
  AccountSecurity,
  ChangePassword,
  ForgotPassword,
  Me,
  Notifications,
  PhoneChange,
  Profile,
} from './src/v4/screens/me';
import { Export, Feedback, Privacy, RoomInfo, Terms } from './src/v4/screens/misc';

type Profile = { id: string; name: string };

function Router({
  me,
  onLoggedIn,
  onLogout,
}: {
  me: Profile | null;
  onLoggedIn: (m: Profile) => void;
  onLogout: () => void;
}) {
  const nav = useNav();

  switch (nav.route) {
    case 'launch':
      return <Launch />;
    case 'invite-h5':
      return <InviteH5 />;
    case 'invite':
      return <Invite />;
    case 'login':
      return <Login onLoggedIn={onLoggedIn} />;
    case 'register':
      return <Register onLoggedIn={onLoggedIn} />;
    case 'room':
      return me ? <Room me={me} /> : <Login onLoggedIn={onLoggedIn} />;
    case 'album':
      return <Album />;
    case 'day-card':
      return <DayCard />;
    case 'day-originals':
      return <DayOriginals />;
    case 'me':
      return <Me onLogout={onLogout} />;
    case 'profile':
      return <Profile />;
    case 'account-security':
      return <AccountSecurity onLogout={onLogout} />;
    case 'forgot-password':
      return <ForgotPassword />;
    case 'change-password':
      return <ChangePassword />;
    case 'phone-change':
      return <PhoneChange />;
    case 'account-delete':
      return <AccountDelete />;
    case 'notifications':
      return <Notifications />;
    case 'export':
      return <Export />;
    case 'privacy':
      return <Privacy />;
    case 'terms':
      return <Terms />;
    case 'feedback':
      return <Feedback />;
    case 'room-info':
      return <RoomInfo />;
    default:
      return <Launch />;
  }
}

function Shell() {
  const [me, setMe] = useState<Profile | null>(null);
  const [booting, setBooting] = useState(true);
  const nav = useNav();

  // 冷启动：先恢复本地会话，再用 /v1/room/state 校验 token。
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const saved = await loadSession();
        if (!saved) {
          if (alive) nav.reset('login');
          return;
        }
        setToken(saved.token);
        try {
          const st = await api.state();
          if (!alive) return;
          setMe(st.me);
          nav.reset('room');
          registerPushToken().catch(() => {});
        } catch (e: any) {
          if (e && (e.code === 'unauthorized' || e.code === 'account_deleted')) {
            setToken('');
            await clearSession().catch(() => {});
            if (alive) nav.reset('login');
          } else if (alive) {
            // 断网/服务端暂时不可用：保留 token，先按上次的用户进房，恢复网络后重试
            setMe(saved.user);
            nav.reset('room');
            nav.say('连不上服务器，稍后重试');
          }
        }
      } catch {
        if (alive) nav.reset('login');
      } finally {
        if (alive) setBooting(false);
      }
    })();
    return () => { alive = false; };
  }, []);

  const onLoggedIn = async (m: Profile) => {
    setMe(m);
    saveSession(getToken(), m).catch(() => {});
    registerPushToken().catch(() => {});
    try {
      const st = await api.state();
      if (st.room) {
        nav.reset('room');
      } else if (nav.inviteCode) {
        await api.joinRoom(nav.inviteCode);
        nav.setInviteCode('');
        nav.reset('room');
      } else {
        nav.reset('invite');
      }
    } catch {
      if (nav.inviteCode) {
        nav.say('进房失败，检查房间码');
        nav.reset('invite');
      } else {
        nav.reset('room');
      }
    }
  };

  const logout = () => {
    api.logout().catch(() => {});
    setToken('');
    setMe(null);
    clearSession().catch(() => {});
    nav.reset('login');
  };

  if (booting) {
    return (
      <View style={st.boot}>
        <Text style={st.bootTitle}>房间</Text>
        <ActivityIndicator color={C.ink2} style={{ marginTop: 16 }} />
        <Text style={st.bootHint}>正在恢复登录状态</Text>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <Router me={me} onLoggedIn={onLoggedIn} onLogout={logout} />
      <Sheets onLogout={logout} me={me} />
      <Toast text={nav.toast} />
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaView style={st.root}>
      <StatusBar barStyle="dark-content" />
      <NavProvider initial="login">
        <Shell />
      </NavProvider>
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
  boot: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.bg },
  bootTitle: { fontSize: 24, fontWeight: '700', color: C.ink, letterSpacing: 2 },
  bootHint: { marginTop: 12, fontSize: 12, color: C.ink3 },
});
