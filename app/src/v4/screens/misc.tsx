import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Share, Text, View } from 'react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Btn, CardList, Chip, Field, GroupLabel, Muted, Note, Pad, Page, Row, Sub, Title, TopBar } from '../ui';
import { C } from '../theme';
import { useNav } from '../nav';
import { api, exportText } from '../api';
import { FEEDBACK, PRIVACY, TERMS } from '../data';

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));
}

/* ---------------- 导出 ---------------- */

export function Export() {
  const nav = useNav();
  const [range, setRange] = useState<'all' | '30' | '7'>('all');
  const [fmt, setFmt] = useState<'pdf' | 'text'>('text');
  const [busy, setBusy] = useState(false);

  const generate = async () => {
    setBusy(true);
    try {
      const text = await exportText(range);
      if (fmt === 'pdf') {
        const html = `<html><body style="font-family: -apple-system, 'PingFang SC', sans-serif; white-space: pre-wrap; font-size: 14px; line-height: 1.8; padding: 24px;">${escapeHtml(text)}</body></html>`;
        const { uri } = await Print.printToFileAsync({ html });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: '导出 PDF' });
        } else {
          nav.say('PDF 已生成：' + uri);
        }
      } else {
        await Share.share({ message: text, title: '房间导出' });
      }
    } catch (e: any) {
      nav.say('导出失败：' + (e?.code || '网络'));
    } finally {
      setBusy(false);
    }
  };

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
            <Row label="纯文本" value={fmt === 'text' ? '已选' : ''} onPress={() => setFmt('text')} />
            <Row label="PDF 纪念册" value={fmt === 'pdf' ? '已选' : ''} onPress={() => setFmt('pdf')} last />
          </CardList>

          {busy ? <ActivityIndicator color={C.ink2} style={{ marginTop: 14 }} /> : null}
          <Btn label={busy ? '生成中…' : '生成导出文件'} wide onPress={generate} disabled={busy} />
        </Pad>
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
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.state()
      .then((s) => {
        if (s.room) {
          setName(s.room.name);
          setCode(s.room.joinCode || '');
        }
      })
      .catch(() => nav.say('房间信息加载失败'))
      .finally(() => setLoading(false));
  }, []);

  const save = async () => {
    const v = name.trim();
    if (!v) return nav.say('房间名不能为空');
    setBusy(true);
    try {
      const r = await api.patchRoom(v);
      setName(r.room.name);
      nav.say('已保存');
    } catch (e: any) {
      nav.say(e?.code === 'bad_name' ? '房间名 1–12 字' : '保存失败');
    } finally {
      setBusy(false);
    }
  };

  const recode = async () => {
    setBusy(true);
    try {
      const r = await api.recode();
      setCode(r.joinCode);
      nav.say('换了新码');
    } catch (e: any) {
      nav.say(e?.code === 'room_closed' ? '这间房不会再进人了' : '换码失败');
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    if (!code) return nav.say('房间已满，当前没有可分享的码');
    try {
      await Share.share({ message: `来「${name || '我们的房间'}」找我，房间码 ${code}` });
    } catch {}
  };

  return (
    <Page>
      <TopBar title="房间信息" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Pad>
          {loading ? <ActivityIndicator color={C.ink2} style={{ marginTop: 24 }} /> : null}
          <GroupLabel>房间名</GroupLabel>
          <Field value={name} onChangeText={setName} placeholder="我们的房间" maxLength={12} />
          <Btn label={busy ? '稍等…' : '保存名字'} kind="ghost" wide onPress={save} disabled={busy || loading} />

          <GroupLabel>房间码</GroupLabel>
          <Text style={{ fontSize: code ? 30 : 14, letterSpacing: code ? 6 : 0, color: C.ink, marginVertical: 8, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
            {loading ? ' ' : code || '房间已满，当前没有房间码'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
            <Btn label="换一个码" kind="ghost" onPress={recode} disabled={busy || loading} />
            <Btn label="分享" onPress={share} disabled={busy || loading} />
          </View>
        </Pad>
      </ScrollView>
    </Page>
  );
}
