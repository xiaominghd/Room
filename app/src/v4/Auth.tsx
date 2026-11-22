import React, { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { C, R, S } from './theme';
import { api, ApiError, getBase, setBase, setToken } from './api';

type Props = { onDone: (me: { id: string; name: string }) => void };

export default function Auth({ onDone }: Props) {
  const [host, setHost] = useState(getBase());
  const [phone, setPhone] = useState('');
  const [pass, setPass] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function go(kind: 'register' | 'login') {
    setErr('');
    if (!/^1[3-9]\d{9}$/.test(phone)) return setErr('手机号不对');
    if (pass.length < 8) return setErr('密码至少 8 位');
    setBase(host);
    setBusy(true);
    try {
      const data =
        kind === 'register'
          ? await api.register(phone, pass, code.trim() ? code.trim().toUpperCase() : undefined)
          : await api.login(phone, pass);
      setToken(data.token);
      onDone(data.user);
    } catch (e) {
      const k = e as ApiError;
      setErr(
        k.code === 'phone_taken'
          ? '这个手机号注册过，直接登录'
          : k.code === 'no_such_room'
          ? '房间码不对'
          : k.code === 'room_full'
          ? '这间房已经满了'
          : k.code === 'bad_credential'
          ? '手机号或密码不对'
          : k.code === 'network'
          ? '连不上服务器，检查地址和 Wi-Fi'
          : k.message || '出错了'
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={st.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={st.body} keyboardShouldPersistTaps="handled">
        <Text style={st.title}>房间</Text>
        <Text style={st.sub}>两个人，一间房</Text>

        <Text style={st.label}>服务器</Text>
        <TextInput style={st.input} value={host} onChangeText={setHost} autoCapitalize="none" placeholder="http://192.168.x.x:8080" placeholderTextColor={C.ink3} />

        <Text style={st.label}>手机号</Text>
        <TextInput style={st.input} value={phone} onChangeText={setPhone} keyboardType="number-pad" maxLength={11} placeholder="11 位" placeholderTextColor={C.ink3} />

        <Text style={st.label}>密码</Text>
        <TextInput style={st.input} value={pass} onChangeText={setPass} secureTextEntry placeholder="至少 8 位" placeholderTextColor={C.ink3} />

        <Text style={st.label}>房间码（别人邀请你才填）</Text>
        <TextInput style={st.input} value={code} onChangeText={setCode} autoCapitalize="characters" maxLength={6} placeholder="6 位" placeholderTextColor={C.ink3} />

        {err ? <Text style={st.err}>{err}</Text> : null}

        <Pressable style={[st.btn, busy && st.btnOff]} onPress={() => go('register')} disabled={busy}>
          <Text style={st.btnTx}>{busy ? '稍等…' : code ? '进这间房' : '注册并建房'}</Text>
        </Pressable>

        <Pressable style={st.linkWrap} onPress={() => go('login')} disabled={busy}>
          <Text style={st.link}>已有账号，登录</Text>
        </Pressable>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  body: { padding: S.page, paddingTop: 72 },
  title: { fontSize: 30, fontWeight: '600', color: C.ink, letterSpacing: 1 },
  sub: { marginTop: 6, marginBottom: 28, fontSize: 14, color: C.ink2 },
  label: { marginTop: 14, marginBottom: 6, fontSize: 12, color: C.ink3 },
  input: {
    height: 48,
    borderRadius: R.md,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.card,
    paddingHorizontal: 14,
    fontSize: 16,
    color: C.ink,
  },
  err: { marginTop: 14, color: C.rust, fontSize: 13 },
  btn: {
    marginTop: 26,
    height: 50,
    borderRadius: R.pill,
    backgroundColor: C.dark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnOff: { opacity: 0.6 },
  btnTx: { color: C.white, fontSize: 16, fontWeight: '500' },
  linkWrap: { marginTop: 18, alignItems: 'center' },
  link: { color: C.ink2, fontSize: 14 },
});
