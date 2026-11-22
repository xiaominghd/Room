import React, { useState } from 'react';
import { Pressable, ScrollView, Switch, Text, View } from 'react-native';
import { Btn, CardList, Field, GroupLabel, Muted, Note, Pad, Page, Row, Sub, Title, TopBar } from '../ui';
import { C } from '../theme';
import { useNav } from '../nav';
import { FEEDBACK, ME, RESET_PHONE, ROOM, THEM } from '../data';

/* ---------------- 我的 ---------------- */

export function Me({ onLogout }: { onLogout: () => void }) {
  const nav = useNav();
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
              <Text style={{ fontSize: 16, fontWeight: '600', color: C.ink }}>{ME.name}</Text>
              <Text style={{ marginTop: 4, fontSize: 11.5, color: C.ink3 }}>
                和 {THEM.name} 在「{ROOM.name}」
              </Text>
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
            <Row label="这个房间怎么运转" onPress={() => nav.go('how-it-works')} />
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
  return (
    <Page>
      <TopBar title="个人资料" onBack={nav.back} />
      <Pad>
        <CardList>
          <Row label="用户名" value={ME.name} onPress={() => nav.open('rename')} />
          <Row label="手机号" value={ME.phone} />
          <Row label="房间" value={`${THEM.name} · ${ROOM.name}`} />
          <Row label="加入时间" value={ME.joined} last />
        </CardList>
      </Pad>
    </Page>
  );
}

/* ---------------- 账号与安全 ---------------- */

export function AccountSecurity({ onLogout }: { onLogout: () => void }) {
  const nav = useNav();
  return (
    <Page>
      <TopBar title="账号与安全" onBack={nav.back} />
      <Pad>
        <CardList>
          <Row label="手机号" value={ME.phone} />
          <Row label="修改密码" onPress={() => nav.go('change-password')} />
          <Row label="换手机号" onPress={() => nav.go('phone-change')} />
          <Row label="退出登录" onPress={() => nav.open('logout-confirm')} last />
        </CardList>
        <Pressable
          onPress={() => nav.go('account-delete')}
          style={{
            marginTop: 18,
            backgroundColor: C.card,
            borderWidth: 1,
            borderColor: C.line,
            borderRadius: 14,
            paddingVertical: 15,
            alignItems: 'center',
          }}
        >
          <Text style={{ fontSize: 14.5, color: C.rust }}>注销账号</Text>
        </Pressable>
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
  return (
    <Page>
      <TopBar title="修改密码" onBack={nav.back} />
      <Pad>
        <Field placeholder="当前密码" value={a} onChangeText={setA} secureTextEntry />
        <Field placeholder="新密码（至少 8 位）" value={b} onChangeText={setB} secureTextEntry />
        <Btn label="提交" wide onPress={() => nav.say('这一版还没接')} />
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
  return (
    <Page>
      <TopBar title="换手机号" onBack={nav.back} />
      <Pad>
        <Field placeholder="新手机号" value={a} onChangeText={setA} keyboardType="number-pad" maxLength={11} />
        <Field placeholder="再次输入新手机号" value={b} onChangeText={setB} keyboardType="number-pad" maxLength={11} />
        <Field placeholder="密码" value={p} onChangeText={setP} secureTextEntry />
        <Note>没有短信验证，无法验证新号归属</Note>
        <Note>换号后，旧号可以再注册</Note>
        <Btn label="提交" wide onPress={() => nav.say('这一版还没接')} />
      </Pad>
    </Page>
  );
}

/* ---------------- 注销账号 ---------------- */

export function AccountDelete() {
  const nav = useNav();
  const [p, setP] = useState('');
  const [word, setWord] = useState('');
  return (
    <Page>
      <TopBar title="注销账号" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
        <View style={{ flexDirection: 'row', gap: 12, marginBottom: 8 }}>
          <Text style={{ fontSize: 13, color: C.ink3 }}>1</Text>
          <Text style={{ flex: 1, fontSize: 14, color: C.ink }}>共同相册会变成只读，留给你</Text>
        </View>
        <View style={{ flexDirection: 'row', gap: 12 }}>
          <Text style={{ fontSize: 13, color: C.ink3 }}>2</Text>
          <Text style={{ flex: 1, fontSize: 14, color: C.ink }}>7 天内登录就撤销</Text>
        </View>
        <View style={{ marginTop: 18 }}>
          <Field placeholder="密码" value={p} onChangeText={setP} secureTextEntry />
          <Field placeholder="输入「注销」确认" value={word} onChangeText={setWord} />
          <Btn label="注销" kind="rust" wide onPress={() => nav.say('这一版还没接')} />
        </View>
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
  return (
    <Page>
      <TopBar title="通知" onBack={nav.back} />
      <Pad>
        <Note>只推新消息</Note>
        <CardList>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 }}>
            <Text style={{ fontSize: 15, color: C.ink }}>新消息通知</Text>
            <Switch value={a} onValueChange={setA} />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 }}>
            <Text style={{ fontSize: 15, color: C.ink }}>锁屏显示内容</Text>
            <Switch value={b} onValueChange={setB} />
          </View>
        </CardList>
        <CardList>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 10 }}>
            <Text style={{ fontSize: 15, color: C.ink }}>今晚不提醒</Text>
            <Switch value={c} onValueChange={setC} />
          </View>
        </CardList>
        <Note>到明天 8:00，只是不响，消息照常进</Note>
      </Pad>
    </Page>
  );
}
