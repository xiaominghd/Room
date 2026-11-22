// 房间 · App 入口
// 24 个页面全都在（形态照 demo），里面先用假数据；聊天/登录/关门已经接真接口。
import React, { useState } from 'react';
import { SafeAreaView, StatusBar, StyleSheet, Text, View } from 'react-native';
import { NavProvider, useNav } from './src/v4/nav';
import { Sheets } from './src/v4/sheets';
import { C } from './src/v4/theme';
import { setToken } from './src/v4/api';
import { Toast } from './src/v4/ui';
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
import { Export, Feedback, HowItWorks, Privacy, RoomInfo, Terms } from './src/v4/screens/misc';

type Profile = { id: string; name: string };

function Router({ me, onLoggedIn }: { me: Profile | null; onLoggedIn: (m: Profile) => void }) {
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
      return <Me onLogout={() => {}} />;
    case 'profile':
      return <Profile />;
    case 'account-security':
      return <AccountSecurity onLogout={() => {}} />;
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
    case 'how-it-works':
      return <HowItWorks />;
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
  const nav = useNav();
  const logout = () => {
    setToken('');
    setMe(null);
  };
  return (
    <View style={{ flex: 1 }}>
      <Router me={me} onLoggedIn={setMe} />
      <Sheets onLogout={logout} />
      <Toast text={nav.toast} />
      {me ? (
        <View style={st.tabbar}>
          <Tab label="房间" active={nav.route === 'room'} onPress={() => nav.go('room')} />
          <Tab label="相册" active={nav.route === 'album'} onPress={() => nav.go('album')} />
          <Tab label="我的" active={nav.route === 'me'} onPress={() => nav.go('me')} />
        </View>
      ) : null}
    </View>
  );
}

function Tab({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Text onPress={onPress} style={[st.tab, active && st.tabOn]}>
      {label}
    </Text>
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
  tabbar: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    borderTopWidth: 1,
    borderTopColor: C.line2,
    backgroundColor: C.bg,
  },
  tab: { fontSize: 13, color: C.ink3 },
  tabOn: { color: C.ink, fontWeight: '600' },
});
