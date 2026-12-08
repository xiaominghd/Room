import React, { useEffect, useState } from 'react';
import { Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { Btn, CardList, Field, GroupLabel, Muted, Note, Pad, Page, Row, Sub, Title, TopBar } from '../ui';
import { C } from '../theme';
import { useNav } from '../nav';
import { api } from '../api';
import { FEEDBACK, RESET_PHONE } from '../data';

const accountDeleteBox = {
  marginTop: 18,
  backgroundColor: C.card,
  borderWidth: 1,
  borderColor: C.line,
  borderRadius: 14,
  paddingVertical: 15,
  paddingHorizontal: 14,
  alignItems: 'center' as const,
};

/* ---------------- 我的 ---------------- */

export function Me({ onLogout }: { onLogout: () => void }) {
  const nav = useNav();
  const [meName, setMeName] = useState('');
  const [roomName, setRoomName] = useState('');
  const [partnerName, setPartnerName] = useState('还没有人');

  useEffect(() => {
    api.state()
      .then((s) => {
        if (s.room) setRoomName(s.room.name);
        else setRoomName('');
        setMeName(s.me.name);
        const other = (s.members || []).find((m) => m.id !== s.me.id);
        setPartnerName(other ? other.name : '还没有人');
      })
      .catch(() => {});
  }, [nav.version]);

  return (
    <Page>
      <TopBar title="我的" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Pad>
          <Pressable
            onPress={() => nav.go('profile')}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: C.card,
              borderWidth: 1,
              borderColor: C.line,
              borderRadius: 18,
              padding: 16,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 16, fontWeight: '600', color: C.ink }}>{meName || '加载中…'}</Text>
              <Text style={{ marginTop: 4, fontSize: 11.5, color: C.ink3 }}>
                {roomName
                  ? (partnerName === '还没有人' ? `「${roomName}」还没有人` : `和 ${partnerName} 在「${roomName}」`)
                  : '还没有进入房间'}
              </Text>
              {roomName && partnerName === '还没有人' ? (
                <Text
                  onPress={() => nav.go('invite')}
                  style={{ marginTop: 7, fontSize: 12, color: C.rust }}
                >
                  加入对方的房间
                </Text>
              ) : null}
            </View>
            <Text style={{ fontSize: 18, color: C.ink3 }}>›</Text>
          </Pressable>

          <GroupLabel>账号</GroupLabel>
          <CardList>
            <Row label="账号与安全" onPress={() => nav.go('account-security')} />
            <Row label="通知" onPress={() => nav.go('notifications')} last />
          </CardList>

          <GroupLabel>房间</GroupLabel>
          <CardList>
            <Row label="房间信息" onPress={() => nav.go('room-info')} />
            <Row label="导出" onPress={() => nav.go('export')} />
            <Row label="离开" onPress={() => nav.open('leave-room')} last />
          </CardList>

          <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 14, marginTop: 26 }}>
            <Btn kind="link" label="隐私政策" onPress={() => nav.go('privacy')} />
            <Btn kind="link" label="用户协议" onPress={() => nav.go('terms')} />
            <Text style={{ fontSize: 12, color: C.ink3 }}>v1.0.0</Text>
            <Btn kind="link" label="反馈" onPress={() => nav.go('feedback')} />
          </View>


        </Pad>
      </ScrollView>
    </Page>
  );
}

/* ---------------- 个人资料 ---------------- */

export function Profile() {
  const nav = useNav();
  const [p, setP] = useState<{ name: string; phone: string; room: string; joined: string }>({
    name: '', phone: '', room: '', joined: '',
  });

  useEffect(() => {
    api.state().then((s) => {
      const other = (s.members || []).find((m) => m.id !== s.me.id)?.name || '还没有人';
      const joined = s.me.joinedAt
        ? new Date(s.me.joinedAt).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })
        : '';
      setP({
        name: s.me.name,
        phone: s.me.phone || '',
        room: s.room ? `${other} · ${s.room.name}` : '还没有房间',
        joined,
      });
    }).catch(() => {});
  }, [nav.version]);

  return (
    <Page>
      <TopBar title="个人资料" onBack={nav.back} />
      <Pad>
        <CardList>
          <Row label="用户名" value={p.name} onPress={() => nav.open('rename')} />
          <Row label="手机号" value={p.phone} />
          <Row label="房间" value={p.room} />
          <Row label="加入时间" value={p.joined} last />
        </CardList>
      </Pad>
    </Page>
  );
}

/* ---------------- 账号与安全 ---------------- */

export function AccountSecurity({ onLogout }: { onLogout: () => void }) {
  const nav = useNav();
  const [phone, setPhone] = useState('');
  const [deletion, setDeletion] = useState<{ daysLeft: number } | null>(null);

  useEffect(() => {
    api.state().then((s) => {
      if (s.me.phone) setPhone(s.me.phone);
      setDeletion(s.account?.deletion || null);
    }).catch(() => {});
  }, [nav.version]);

  return (
    <Page>
      <TopBar title="账号与安全" onBack={nav.back} />
      <Pad>
        <CardList>
          <Row label="手机号" value={phone || '加载中…'} />
          <Row label="修改密码" onPress={() => nav.go('change-password')} />
          <Row label="换手机号" onPress={() => nav.go('phone-change')} />
          <Row label="退出登录" onPress={() => nav.open('logout-confirm')} last />
        </CardList>
        {deletion ? (
          <Pressable
            onPress={() => {
              api.cancelDelete()
                .then(() => { setDeletion(null); nav.bump(); nav.say('已撤销注销'); })
                .catch(() => nav.say('撤销失败'));
            }}
            style={accountDeleteBox}
          >
            <Text style={{ fontSize: 14.5, color: C.ink }}>已申请注销，还有 {deletion.daysLeft} 天 · 点此撤销</Text>
          </Pressable>
        ) : (
          <Pressable onPress={() => nav.go('account-delete')} style={accountDeleteBox}>
            <Text style={{ fontSize: 14.5, color: C.rust }}>注销账号</Text>
          </Pressable>
        )}
      </Pad>
    </Page>
  );
}

/* ---------------- 找回密码 ---------------- */

export function ForgotPassword() {
  const nav = useNav();
  return (
    <Page>
      <TopBar title="找回密码" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
        <Note>没有自助找回。用注册手机号发短信给这个号码——只认这个号。</Note>
        <Text style={{ fontSize: 28, color: C.ink, letterSpacing: 1, marginTop: 18 }}>{RESET_PHONE}</Text>
        <Note>内容写「找回密码」</Note>
        <Note>人工核对后回一个临时密码：8 位，24 小时，用一次；登录后要改。</Note>
        <Note>不是实时，通常 24 小时内。</Note>
        <View style={{ marginTop: 24 }}>
          <Btn label="回登录" onPress={nav.back} wide />
        </View>
      </ScrollView>
    </Page>
  );
}

/* ---------------- 修改密码 ---------------- */

export function ChangePassword() {
  const nav = useNav();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    setErr('');
    if (b.length < 8) return setErr('新密码至少 8 位');
    setBusy(true);
    try {
      await api.changePassword(a, b);
      nav.say('密码改好了');
      nav.back();
    } catch (e: any) {
      setErr(
        e?.code === 'bad_credential' ? '当前密码不对'
          : e?.code === 'same_password' ? '新密码不能和现在一样'
            : e?.code === 'weak_password' ? '新密码至少 8 位'
              : '修改失败',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <TopBar title="修改密码" onBack={nav.back} />
      <Pad>
        <Field placeholder="当前密码" value={a} onChangeText={setA} secureTextEntry />
        <Field placeholder="新密码（至少 8 位）" value={b} onChangeText={setB} secureTextEntry />
        {err ? <Note>{err}</Note> : null}
        <Btn label={busy ? '稍等…' : '提交'} wide onPress={submit} disabled={busy} />
        <View style={{ alignItems: 'center', marginTop: 16 }}>
          <Btn kind="link" label="忘记当前密码" onPress={() => nav.go('forgot-password')} />
        </View>
      </Pad>
    </Page>
  );
}

/* ---------------- 换手机号 ---------------- */

export function PhoneChange() {
  const nav = useNav();
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [p, setP] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const submit = async () => {
    setErr('');
    if (!/^1[3-9]\d{9}$/.test(a)) return setErr('手机号不对');
    if (a !== b) return setErr('两次手机号不一样');
    setBusy(true);
    try {
      await api.changePhone(a, p);
      nav.say('换号成功，请用新号登录');
      nav.bump();
      nav.back();
    } catch (e: any) {
      setErr(
        e?.code === 'bad_credential' ? '密码不对'
          : e?.code === 'phone_taken' ? '这个号已经被用了'
            : e?.code === 'same_phone' ? '这就是现在的号'
              : '换号失败',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Page>
      <TopBar title="换手机号" onBack={nav.back} />
      <Pad>
        <Field placeholder="新手机号" value={a} onChangeText={setA} keyboardType="number-pad" maxLength={11} />
        <Field placeholder="再次输入新手机号" value={b} onChangeText={setB} keyboardType="number-pad" maxLength={11} />
        <Field placeholder="密码" value={p} onChangeText={setP} secureTextEntry />
        {err ? <Note>{err}</Note> : null}
        <Btn label={busy ? '稍等…' : '提交'} wide onPress={submit} disabled={busy} />
      </Pad>
    </Page>
  );
}

/* ---------------- 注销账号 ---------------- */

export function AccountDelete() {
  const nav = useNav();
  const [p, setP] = useState('');
  const [word, setWord] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [deletion, setDeletion] = useState<{ daysLeft: number } | null>(null);

  useEffect(() => {
    api.state().then((s) => setDeletion(s.account?.deletion || null)).catch(() => {});
  }, [nav.version]);

  const submit = async () => {
    setErr('');
    if (word.trim() !== '注销') return setErr('请输入「注销」两个字');
    setBusy(true);
    try {
      const r = await api.requestDelete(p);
      setDeletion(r.deletion);
      nav.say('已申请注销');
      nav.bump();
    } catch (e: any) {
      setErr(e?.code === 'bad_credential' ? '密码不对' : '申请失败');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    try {
      await api.cancelDelete();
      setDeletion(null);
      nav.say('已撤销注销');
      nav.bump();
    } catch {
      nav.say('撤销失败');
    }
  };

  return (
    <Page>
      <TopBar title="注销账号" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
        <View style={{ flexDirection: 'row', gap: 12, marginBottom: 8 }}>
          <Text style={{ fontSize: 13, color: C.ink3 }}>1</Text>
          <Text style={{ flex: 1, fontSize: 14, color: C.ink }}>共同相册会变成只读，留给还在的人</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Text style={{ fontSize: 13, color: C.ink3 }}>2</Text>
          <Text style={{ flex: 1, fontSize: 14, color: C.ink }}>7 天内登录就撤销</Text>
        </View>
        {deletion ? (
          <View style={{ marginTop: 18 }}>
            <Note>已申请注销，还有 {deletion.daysLeft} 天。</Note>
            <Btn label="撤销注销" wide onPress={cancel} />
          </View>
        ) : (
          <View style={{ marginTop: 18 }}>
            <Field placeholder="密码" value={p} onChangeText={setP} secureTextEntry />
            <Field placeholder="输入「注销」确认" value={word} onChangeText={setWord} />
            {err ? <Note>{err}</Note> : null}
            <Btn label={busy ? '稍等…' : '注销'} kind="rust" wide onPress={submit} disabled={busy} />
          </View>
        )}
      </ScrollView>
    </Page>
  );
}

/* ---------------- 通知 ---------------- */

export function Notifications() {
  const nav = useNav();
  const [a, setA] = useState(true);
  const [b, setB] = useState(false);
  const [c, setC] = useState(false);

  useEffect(() => {
    api.notificationPrefs()
      .then((r) => {
        setA(r.prefs.newMessage !== false);
        setB(!!r.prefs.lockScreen);
        setC(!!r.prefs.quietTonight);
      })
      .catch(() => {});
  }, []);

  const save = (next: { newMessage: boolean; lockScreen: boolean; quietTonight: boolean }) => {
    api.saveNotificationPrefs(next).catch(() => nav.say('通知偏好没保存'));
  };

  return (
    <Page>
      <TopBar title="通知" onBack={nav.back} />
      <Pad>
        <CardList>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 }}>
            <Text style={{ fontSize: 15, color: C.ink }}>新消息通知</Text>
            <Switch value={a} onValueChange={(v) => { setA(v); save({ newMessage: v, lockScreen: b, quietTonight: c }); }} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 }}>
            <Text style={{ fontSize: 15, color: C.ink }}>锁屏显示内容</Text>
            <Switch value={b} onValueChange={(v) => { setB(v); save({ newMessage: a, lockScreen: v, quietTonight: c }); }} />
          </View>
        </CardList>
        <CardList>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 }}>
            <Text style={{ fontSize: 15, color: C.ink }}>今晚不提醒</Text>
            <Switch value={c} onValueChange={(v) => { setC(v); save({ newMessage: a, lockScreen: b, quietTonight: v }); }} />
          </View>
        </CardList>
      </Pad>
    </Page>
  );
}
