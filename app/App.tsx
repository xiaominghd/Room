// 房间 · v4 的最小可用入口
// 只有三件事：登录（或注册建房）→ 聊天（实时 + 关门）→ 退出。
// 别的屏都还没有，属于下一版；旧界面在 legacy/ 里，只作参考。
import React, { useState } from 'react';
import { SafeAreaView, StatusBar, StyleSheet } from 'react-native';
import Auth from './src/v4/Auth';
import Chat from './src/v4/Chat';
import { C } from './src/v4/theme';
import { setToken } from './src/v4/api';

type Me = { id: string; name: string };

export default function App() {
  const [me, setMe] = useState<Me | null>(null);

  return (
    <SafeAreaView style={st.root}>
      <StatusBar barStyle="dark-content" />
      {me ? (
        <Chat
          me={me}
          onLogout={() => {
            setToken('');
            setMe(null);
          }}
        />
      ) : (
        <Auth onDone={(u: Me) => setMe(u)} />
      )}
    </SafeAreaView>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: C.bg },
});
