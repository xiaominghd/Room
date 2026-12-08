import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Btn, Field, Note, Pad, Page, Sub, Title, useKeyboardPad } from '../ui';
import { C } from '../theme';
import { useNav } from '../nav';
import { api, ApiError, getToken, setToken } from '../api';

/* ---------------- 启动页 ---------------- */

export function Launch() {
  const nav = useNav();
  return (
    <Page>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        {/* 门：和 demo 的 logo 一个形状 */}
        <View style={{ width: 56, height: 76, borderWidth: 1.5, borderColor: C.rust, borderTopLeftRadius: 26, borderTopRightRadius: 26, borderBottomLeftRadius: 4, borderBottomRightRadius: 4, justifyContent: 'center', alignItems: 'flex-end', paddingRight: 12, marginBottom: 22 }}>
          <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: C.rust }} />
        </View>
        <Text style={{ fontSize: 34, fontWeight: '600', color: C.ink, letterSpacing: 6 }}>房间</Text>
        <Text style={{ marginTop: 10, fontSize: 13, color: C.ink2, letterSpacing: 2 }}>两个人，一间房</Text>
        <View style={{ marginTop: 24, width: 200 }}>
          <Btn label="开始" onPress={() => nav.go('login')} />
        </View>
      </View>
    </Page>
  );
}

/* ---------------- 登录 ---------------- */

export function Login({ onLoggedIn }: { onLoggedIn: (me: { id: string; name: string }) => void }) {
  const nav = useNav();
  const kbPad = useKeyboardPad();
  const [phone, setPhone] = useState('');
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function go() {
    setErr('');
    if (!/^1[3-9]\d{9}$/.test(phone)) return setErr('手机号不对');
    if (pass.length < 8) return setErr('密码至少 8 位');
    setBusy(true);
    try {
      const d = await api.login(phone, pass);
      setToken(d.token);
      onLoggedIn(d.user);
    } catch (e) {
      const k = e as ApiError;
      setErr(k.code === 'bad_credential' ? '手机号或密码不对' : k.code === 'network' ? '连不上服务器' : '登录失败');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page>
      <Pad style={{ paddingBottom: kbPad }}>
        <View style={{ height: 40 }} />
        <Title>登录</Title>
        <Field placeholder="手机号" value={phone} onChangeText={setPhone} keyboardType="number-pad" maxLength={11} />
        <Field placeholder="密码" value={pass} onChangeText={setPass} secureTextEntry />
        {err ? <Note>{err}</Note> : null}
        <View style={{ height: 28 }} />
        <Btn label={busy ? '稍等…' : '登录'} onPress={go} wide disabled={busy} />
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 18, marginTop: 18 }}>
          <Btn kind="link" label="没有账号，注册" onPress={() => nav.go('register')} />
          <Btn kind="link" label="忘记密码" onPress={() => nav.go('forgot-password')} />
        </View>
      </Pad>
    </Page>
  );
}

/* ---------------- 注册 ---------------- */

export function Register({ onLoggedIn }: { onLoggedIn: (me: { id: string; name: string }) => void }) {
  const nav = useNav();
  const kbPad = useKeyboardPad();
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [code, setCode] = useState(nav.inviteCode || '');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [agree, setAgree] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function go() {
    setErr('');
    if (!/^1[3-9]\d{9}$/.test(phone)) return setErr('手机号不对');
    const nm = name.trim();
    if (nm && ([...nm].length > 5 || /\s/.test(nm))) return setErr('昵称 1–5 个字，不能有空格');
    if (p1.length < 8) return setErr('密码至少 8 位');
    if (p1 !== p2) return setErr('两次密码不一样');
    if (!agree) return setErr('先同意协议');
    setBusy(true);
    try {
      const d = await api.register(phone, p1, code.trim() || undefined, nm || undefined);
      setToken(d.token);
      onLoggedIn(d.user);
    } catch (e) {
      const k = e as ApiError;
      setErr(
        k.code === 'phone_taken' ? '这个手机号注册过，去登录'
          : k.code === 'no_such_room' ? '房间码不对'
            : k.code === 'room_full' ? '这个房间已经满了'
              : k.code === 'network' ? '连不上服务器'
                : '注册失败',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page>
      <Pad style={{ paddingBottom: kbPad }}>
        <View style={{ height: 30 }} />
        <Title>注册</Title>
        <Field placeholder="手机号" value={phone} onChangeText={setPhone} keyboardType="number-pad" maxLength={11} />
        <Field placeholder="房间码（有就填，没有会自动建房）" value={code} onChangeText={(v) => setCode(v.toUpperCase())} autoCapitalize="characters" maxLength={6} />
        <Field placeholder="昵称（1–5 字，可不填）" value={name} onChangeText={setName} maxLength={5} />
        <Field placeholder="密码（至少 8 位）" value={p1} onChangeText={setP1} secureTextEntry />
        <Field placeholder="再次输入密码" value={p2} onChangeText={setP2} secureTextEntry />
        <Pressable onPress={() => setAgree(!agree)} style={{ flexDirection: 'row', alignItems: 'center', marginTop: 14 }}>
          <View
            style={{
              width: 16,
              height: 16,
              borderRadius: 4,
              borderWidth: 1,
              borderColor: agree ? C.rust : C.line,
              backgroundColor: agree ? C.rust : 'transparent',
              marginRight: 8,
            }}
          />
          <Text style={{ fontSize: 12, color: C.ink2 }}>
            我已阅读并同意 <Text style={{ color: C.ink }}>用户协议</Text> 和{' '}
            <Text style={{ color: C.ink }}>隐私政策</Text>
          </Text>
        </Pressable>
        {err ? <Note>{err}</Note> : null}
        <View style={{ height: 28 }} />
        <Btn label={busy ? '稍等…' : '注册'} onPress={go} wide disabled={busy} />
        <View style={{ alignItems: 'center', marginTop: 18 }}>
          <Btn kind="link" label="已有账号，去登录" onPress={() => nav.go('login')} />
        </View>
      </Pad>
    </Page>
  );
}

/* ---------------- 进房码 ---------------- */

export function Invite() {
  const nav = useNav();
  const [code, setCode] = useState(nav.inviteCode || '');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const next = (route: 'login' | 'register') => {
    nav.setInviteCode(code.trim().toUpperCase());
    nav.go(route);
  };
  const joinNow = async () => {
    if (!getToken()) return next('login');
    setBusy(true);
    setErr('');
    try {
      await api.joinRoom(code.trim().toUpperCase());
      nav.reset('room');
    } catch (e: any) {
      setErr(
        e?.code === 'no_such_room' ? '房间码不对'
          : e?.code === 'room_full' ? '这个房间已经满了'
            : e?.code === 'already_in_room' ? '你已经在一间房里'
              : '进房失败',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <Page>
      <Pad>
        <View style={{ height: 40 }} />
        <Title>进房码</Title>
        <Field
          placeholder="房间码"
          value={code}
          onChangeText={(v) => setCode(v.toUpperCase())}
          autoCapitalize="characters"
          maxLength={6}
        />
        {err ? <Note>{err}</Note> : null}
        <View style={{ marginTop: 20 }}>
          <Btn label={busy ? '稍等…' : '进入房间'} onPress={joinNow} wide disabled={busy || code.trim().length < 6} />
        </View>
        <View style={{ alignItems: 'center', marginTop: 18 }}>
          <Btn kind="link" label="注册并进房" onPress={() => next('register')} />
          <Btn kind="link" label="已有账号，登录后进房" onPress={() => next('login')} />
        </View>
      </Pad>
    </Page>
  );
}

/* ---------------- 落地页（网页形态） ---------------- */

export function InviteH5() {
  const nav = useNav();
  return (
    <Page>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
        <Text style={{ fontSize: 21, color: C.ink, textAlign: 'center', lineHeight: 30 }}>
          有人留了一个房间
        </Text>
        <View style={{ alignSelf: 'stretch', marginTop: 32 }}>
          <Btn label="去下载" onPress={() => nav.say('这一版还不能下载')} wide />
        </View>
        <View style={{ alignSelf: 'stretch', marginTop: 10 }}>
          <Btn kind="ghost" label="已装，打开" onPress={() => nav.go('login')} wide />
        </View>
      </View>
    </Page>
  );
}

const st = StyleSheet.create({
  door: {
    width: 56,
    height: 76,
    borderWidth: 1.5,
    borderColor: C.rust,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
    justifyContent: 'center',
    alignItems: 'flex-end',
    paddingRight: 12,
  },
  doorKnob: { width: 5, height: 5, borderRadius: 3, backgroundColor: C.rust },
});