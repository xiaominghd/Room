import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { C, R } from '../theme';
import { TOP_INSET, useKeyboardPad } from '../ui';
import { useNav } from '../nav';
import { api, ApiError, Msg, openStream } from '../api';

type Row = Msg & { pending?: boolean; failed?: boolean; clientId?: string };

export function Room({ me }: { me: { id: string; name: string } }) {
  const nav = useNav();
  const kbPad = useKeyboardPad();
  const [rows, setRows] = useState<Row[]>([]);
  const [text, setText] = useState('');
  const [half, setHalf] = useState(false); // 半关：写关门那句
  const [halfLine, setHalfLine] = useState('');
  const [closed, setClosed] = useState<{ line: string } | null>(null);
  const [card, setCard] = useState('');
  const [roomName, setRoomName] = useState('我们的房间');
  const [live, setLive] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const listRef = useRef<FlatList<Row>>(null);

  const merge = useCallback((incoming: Msg[]) => {
    setRows((prev) => {
      const map = new Map<string, Row>();
      for (const r of prev) map.set(String(r.seq), r);
      for (const m of incoming) map.set(String(m.seq), { ...(map.get(String(m.seq)) || {}), ...m });
      return [...map.values()].sort((a, b) => Number(a.seq) - Number(b.seq));
    });
  }, []);

  const refresh = useCallback(async () => {
    try {
      const feed = await api.feed(0);
      if (feed.door === 'closed') return;
      merge(feed.items);
    } catch {}
  }, [merge]);

  useEffect(() => {
    (async () => {
      try {
        const st = await api.state();
        if (st.room) setRoomName(st.room.name);
      } catch {}
      await refresh();
    })();
  }, [refresh]);

  useEffect(() => {
    const close = openStream(
      (ev) => {
        if (ev.type === 'message') merge([ev.message]);
        else if (ev.type === 'door') setClosed(ev.state === 'closed' ? { line: '' } : null);
      },
      (s) => setLive(s === 'open' ? 'open' : 'closed')
    );
    return close;
  }, [merge]);

  async function send() {
    const v = text.trim();
    if (!v) return;
    const clientId = 'c-' + Date.now();
    const temp = -Date.now();
    setText('');
    setRows((p) => [...p, { id: temp, seq: temp, kind: 'text', body: v, senderId: me.id, pending: true, clientId } as Row]);
    try {
      const r = await api.send(v, clientId);
      setRows((p) => p.filter((x) => x.clientId !== clientId).concat([r.message as Row]).sort((a, b) => Number(a.seq) - Number(b.seq)));
    } catch (e) {
      const k = (e as ApiError).code;
      setRows((p) => p.map((x) => (x.clientId === clientId ? { ...x, pending: false, failed: true } : x)));
      if (k === 'door_closed') setClosed({ line: '' });
    }
  }

  async function doClose() {
    const v = halfLine.trim();
    if (!v) return nav.say('说点什么再关');
    try {
      await api.closeDoor(v);
      setHalf(false);
      setHalfLine('');
      setClosed({ line: v });
    } catch {
      nav.say('关门失败');
    }
  }

  async function doKnock() {
    const v = card.trim();
    if (!v) return nav.say('开门要先写一张卡');
    try {
      const r = await api.knock(v);
      setCard('');
      setClosed(null);
      merge([r.message]);
    } catch {
      nav.say('开门失败');
    }
  }

  return (
    <KeyboardAvoidingView style={[st.page, { paddingBottom: kbPad }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={st.topbar}>
        <Text style={st.roomTitle}>{roomName}</Text>
        <Pressable onPress={() => nav.go('room-info')} hitSlop={10}>
          <Text style={st.topRight}>{live === 'open' ? '⋯' : '重连中'}</Text>
        </Pressable>
      </View>

      {closed ? (
        <View style={st.strip}>
          <Text style={st.stripT}>对方关着门</Text>
          {closed.line ? <Text style={st.stripQ}>{closed.line}</Text> : null}
          <Text style={st.stripH}>你的消息会在对方开门时出现</Text>
        </View>
      ) : null}

      <FlatList
        ref={listRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 18, paddingVertical: 10 }}
        data={rows}
        keyExtractor={(r) => String(r.seq)}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
        renderItem={({ item }) => {
          const mine = item.senderId === me.id;
          return (
            <View style={[st.row, mine ? { alignSelf: 'flex-end', alignItems: 'flex-end' } : { alignSelf: 'flex-start' }]}>
              <View style={[st.bubble, mine ? st.bubbleMine : st.bubbleTheirs]}>
                {item.kind === 'card' ? <Text style={st.cardTag}>卡片</Text> : null}
                <Text style={[st.msgTx, mine && { color: C.white }]}>
                  {item.recalledAt ? '已撤回' : item.kind === 'voice' ? '0:12' : item.body}
                </Text>
              </View>
              {item.pending ? <Text style={st.meta}>发送中</Text> : null}
              {item.failed ? <Text style={[st.meta, { color: C.rust }]}>发送失败 · 重发</Text> : null}
            </View>
          );
        }}
      />

      {rows.length === 0 ? (
        <View style={{ paddingHorizontal: 18, paddingBottom: 6 }}>
          <View style={st.aiChip}>
            <Text style={st.aiTag}>AI</Text>
            <Text style={st.aiTx}>这一天快结束了，有什么想跟 TA 说的？</Text>
          </View>
        </View>
      ) : null}

      {closed ? (
        <View style={st.composer}>
          <TextInput
            style={st.input}
            value={card}
            onChangeText={setCard}
            placeholder="写一张卡，门就开了"
            placeholderTextColor={C.ink3}
            maxLength={80}
          />
          <Pressable style={st.sendBtn} onPress={doKnock}>
            <Text style={st.sendTx}>递出去</Text>
          </Pressable>
        </View>
      ) : (
        <View style={st.composer}>
          <TextInput
            style={st.input}
            value={text}
            onChangeText={setText}
            placeholder="说点什么"
            placeholderTextColor={C.ink3}
            multiline
          />
          {text.trim() ? (
            <Pressable style={st.sendBtn} onPress={send}>
              <Text style={st.sendTx}>递出去</Text>
            </Pressable>
          ) : (
            <Pressable style={st.doorBtn} onPress={() => setHalf(true)}>
              <Text style={st.doorTx}>关门</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* 半关：写关门那句 */}
      {half ? (
        <KeyboardAvoidingView style={st.halfLayer} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable style={{ flex: 1 }} onPress={() => setHalf(false)} />
          <View style={st.halfSheet}>
            <TextInput
              style={st.halfInput}
              value={halfLine}
              onChangeText={setHalfLine}
              placeholder="关门之前，说点什么吧"
              placeholderTextColor={C.ink3}
              maxLength={24}
              autoFocus
            />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 16 }}>
              <Pressable onPress={() => setHalf(false)} hitSlop={10}>
                <Text style={st.halfBtn}>算了</Text>
              </Pressable>
              <Pressable onPress={doClose} hitSlop={10}>
                <Text style={[st.halfBtn, { color: C.rust }]}>关</Text>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg, paddingTop: TOP_INSET },
  topbar: { height: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18 },
  roomTitle: { fontSize: 16, fontWeight: '600', color: C.ink },
  topRight: { fontSize: 14, color: C.ink3 },
  strip: {
    marginHorizontal: 18,
    marginTop: 6,
    padding: 14,
    borderRadius: R.md,
    backgroundColor: C.soft,
  },
  stripT: { fontSize: 12, color: C.ink2, letterSpacing: 1 },
  stripQ: { marginTop: 6, fontSize: 15, color: C.ink },
  stripH: { marginTop: 6, fontSize: 11, color: C.ink3 },
  row: { marginVertical: 4, maxWidth: '78%' },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.lg },
  bubbleMine: { backgroundColor: C.dark },
  bubbleTheirs: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  msgTx: { fontSize: 15, lineHeight: 22, color: C.ink },
  cardTag: { fontSize: 10, color: C.rust, marginBottom: 3, letterSpacing: 1 },
  meta: { marginTop: 3, fontSize: 10, color: C.ink3 },
  aiChip: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: R.md,
    backgroundColor: C.soft2,
  },
  aiTag: { fontSize: 10, color: C.rust, marginRight: 8, letterSpacing: 1 },
  aiTx: { flex: 1, fontSize: 12, color: C.ink2 },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: C.line2,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 110,
    borderRadius: R.lg,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 14,
    paddingTop: 11,
    paddingBottom: 11,
    fontSize: 15,
    color: C.ink,
  },
  sendBtn: {
    marginLeft: 8,
    height: 42,
    paddingHorizontal: 16,
    borderRadius: R.pill,
    backgroundColor: C.dark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendTx: { color: C.white, fontSize: 14 },
  doorBtn: {
    marginLeft: 8,
    height: 42,
    paddingHorizontal: 14,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doorTx: { color: C.ink2, fontSize: 14 },
  halfLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(20,17,12,0.35)',
    justifyContent: 'flex-end',
  },
  halfSheet: {
    backgroundColor: C.bg,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 20,
    paddingBottom: 30,
  },
  halfInput: {
    height: 48,
    borderRadius: R.md,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 14,
    fontSize: 15,
    color: C.ink,
    backgroundColor: C.card,
  },
  halfBtn: { fontSize: 15, color: C.ink2 },
});
