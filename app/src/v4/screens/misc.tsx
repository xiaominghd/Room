import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Btn, CardList, Chip, Field, GroupLabel, Muted, Note, Pad, Page, Row, Sub, Title, TopBar } from '../ui';
import { C } from '../theme';
import { useNav } from '../nav';
import { FEEDBACK, HOW_IT_WORKS, PRIVACY, ROOM, TERMS } from '../data';

/* ---------------- 导出 ---------------- */

export function Export() {
  const nav = useNav();
  const [range, setRange] = useState<'all' | '30' | '7'>('all');
  const [fmt, setFmt] = useState<'pdf' | 'text'>('pdf');
  const [done, setDone] = useState(false);

  return (
    <Page>
      <TopBar title="导出" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Pad>
          <GroupLabel>范围</GroupLabel>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Chip label="全部" on={range === 'all'} onPress={() => setRange('all')} />
            <Chip label="近 30 天" on={range === '30'} onPress={() => setRange('30')} />
            <Chip label="近 7 天" on={range === '7'} onPress={() => setRange('7')} />
          </View>

          <GroupLabel>格式</GroupLabel>
          <CardList>
            <Row label="PDF 纪念册" value={fmt === 'pdf' ? '已选' : ''} onPress={() => setFmt('pdf')} />
            <Row label="纯文本" value={fmt === 'text' ? '已选' : ''} onPress={() => setFmt('text')} last />
          </CardList>

          {done ? <Note>已生成，对方已收到提示</Note> : null}
          <Btn label="生成导出文件" wide onPress={() => setDone(true)} />
        </Pad>
      </ScrollView>
    </Page>
  );
}

/* ---------------- 这个房间怎么运转 ---------------- */

export function HowItWorks() {
  const nav = useNav();
  return (
    <Page>
      <TopBar title="这个房间怎么运转" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
        {HOW_IT_WORKS.map((h) => (
          <View key={h.k} style={{ marginBottom: 20 }}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: C.ink, letterSpacing: 0.5 }}>{h.k}</Text>
            <Text style={{ marginTop: 6, fontSize: 13.5, lineHeight: 25, color: C.ink2 }}>{h.v}</Text>
          </View>
        ))}
        <View style={{ marginBottom: 20 }}>
          <Text style={{ fontSize: 13, fontWeight: '600', color: C.ink, letterSpacing: 0.5 }}>关掉</Text>
          <Text style={{ marginTop: 6, fontSize: 13.5, lineHeight: 25, color: C.ink3 }}>暂时不能关掉。</Text>
        </View>
      </ScrollView>
    </Page>
  );
}

/* ---------------- 隐私政策 ---------------- */

export function Privacy() {
  const nav = useNav();
  return (
    <Page>
      <TopBar title="隐私政策" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
        {PRIVACY.map((p, i) => (
          <Text key={i} style={{ fontSize: 14, lineHeight: 24, color: C.ink, marginBottom: 14 }}>
            {p}
          </Text>
        ))}
        <Muted>版本 1.0 生效日期 2025-09-01</Muted>
      </ScrollView>
    </Page>
  );
}

/* ---------------- 用户协议 ---------------- */

export function Terms() {
  const nav = useNav();
  return (
    <Page>
      <TopBar title="用户协议" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
        {TERMS.map((p, i) => (
          <Text key={i} style={{ fontSize: 14, lineHeight: 24, color: C.ink, marginBottom: 14 }}>
            {p}
          </Text>
        ))}
        <Muted>版本 1.0 生效日期 2025-09-01</Muted>
      </ScrollView>
    </Page>
  );
}

/* ---------------- 反馈 ---------------- */

export function Feedback() {
  const nav = useNav();
  return (
    <Page>
      <TopBar title="反馈" onBack={nav.back} />
      <Pad>
        <Note>不提供在线客服与工单</Note>
        <CardList>
          <Row label="邮箱" value={FEEDBACK.email} />
          <Row label="运营者手机号" value={FEEDBACK.phone} last />
        </CardList>
      </Pad>
    </Page>
  );
}

/* ---------------- 房间信息 ---------------- */

export function RoomInfo() {
  const nav = useNav();
  const [name, setName] = useState(ROOM.name);
  return (
    <Page>
      <TopBar title="房间信息" onBack={nav.back} />
      <Pad>
        <GroupLabel>房间名</GroupLabel>
        <Field value={name} onChangeText={setName} placeholder="我们的房间" maxLength={12} />
        <Btn label="保存名字" kind="ghost" wide onPress={() => nav.say('已保存')} />

        <GroupLabel>房间码</GroupLabel>
        <Text style={{ fontSize: 30, letterSpacing: 6, color: C.ink, marginVertical: 8, textAlign: 'center', fontVariant: ['tabular-nums'] }}>{ROOM.code}</Text>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
          <Btn label="换一个码" kind="ghost" onPress={() => nav.say('这一版还不能换')} />
          <Btn label="分享" onPress={() => nav.say('这一版还不能分享')} />
        </View>
      </Pad>
    </Page>
  );
}
