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
import { C, R, S } from './theme';
import { api, ApiError, Msg, openStream } from './api';

type Props = {
  me: { id: string; name: string };
  onLogout: () => void;
};

type Row = Msg & { pending?: boolean; failed?: boolean; clientId?: string };

export default function Chat({ me, onLogout }: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [text, setText] = useState('');
  const [line, setLine] = useState('');
  const [door, setDoor] = useState<'open' | 'closed'>('open');
  const [doorLine, setDoorLine] = useState('');
  const [live, setLive] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const [room, setRoom] = useState<{ name: string; joinCode: string | null } | null>(null);
  const [tip, setTip] = useState('');
  const listRef = useRef<FlatList<Row>>(null);

  const merge = useCallback((incoming: Msg[]) => {
    setRows((prev) => {
      const map = new Map<string, Row>();
      for (const r of prev) map.set(String(r.seq), r);
      for (const m of incoming) {
        // 用 seq 对齐；本地那条 pending 用 clientId 认领
        const key = String(m.seq);
        const existing = map.get(key);
        map.set(key, { ...(existing || {}), ...m, pending: false, failed: false });
      }
      return [...map.values()].sort((a, b) => Number(a.seq) - Number(b.seq));
    });
  }, []);

  const refresh = useCallback(async () => {
    try {
      const feed = await api.feed(0);
      if (feed.door === 'closed') {
        setDoor('closed');
        return;
      }
      setDoor('open');
      merge(feed.items);
    } catch (e) {
      setTip((e as ApiError).code === 'network' ? '连不上服务器' : '');
    }
  }, [merge]);

  // 进来先补拉 + 对齐房间
  useEffect(() => {
    (async () => {
      try {
        const st = await api.state();
        if (st.room) setRoom({ name: st.room.name, joinCode: st.room.joinCode });
      } catch {}
      await refresh();
    })();
  }, [refresh]);

  // 实时推送：断了就退回每 3 秒补拉
  useEffect(() => {
    let close: (() => void) | null = null;
    let poll: any = null;

    const start = () => {
      close = openStream(
        (ev) => {
          if (ev.type === 'message') merge([ev.message]);
          else if (ev.type === 'recall') {
            setRows((prev) =>
              prev.map((r) => (String(r.id) === String(ev.id) ? { ...r, body: null, recalledAt: 'now' } : r))
            );
          } else if (ev.type === 'door') {
            setDoor(ev.state === 'closed' ? 'closed' : 'open');
          }
        },
        (s) => {
          setLive(s === 'open' ? 'open' : 'closed');
          if (s === 'closed' && !poll) {
            // 兜底：没有实时就轮询
            poll = setInterval(refresh, 3000);
          }
        }
      );
    };

    start();
    return () => {
      if (close) close();
      if (poll) clearInterval(poll);
    };
  }, [merge, refresh]);

  async function send() {
    const body = text.trim();
    if (!body) return;
    const clientId = 'c-' + Date.now();
    const tempSeq = -Date.now();
    setText('');
    setRows((prev) => [
      ...prev,
      { id: tempSeq, seq: tempSeq, kind: 'text', body, senderId: me.id, pending: true, clientId } as Row,
    ]);
    try {
      const r = await api.send(body, clientId);
      setRows((prev) =>
        prev
          .filter((x) => x.clientId !== clientId)
          .concat([{ ...(r.message as Row), pending: false }])
          .sort((a, b) => Number(a.seq) - Number(b.seq))
      );
    } catch (e) {
      const k = (e as ApiError).code;
      setRows((prev) =>
        prev.map((x) => (x.clientId === clientId ? { ...x, pending: false, failed: true } : x))
      );
      setTip(k === 'door_closed' ? '你关着门，先开门再说话' : '发送失败');
    }
  }

  async function closeDoor() {
    const v = line.trim();
    if (!v) return setTip('关门之前，说点什么吧');
    try {
      await api.closeDoor(v);
      setLine('');
      setDoor('closed');
      setDoorLine(v);
      setTip('');
    } catch {
      setTip('关门失败');
    }
  }

  async function knock() {
    const v = line.trim();
    if (!v) return setTip('开门要先写一张卡');
    try {
      const r = await api.knock(v);
      setLine('');
      setDoor('open');
      merge([r.message]);
      setTip('');
    } catch {
      setTip('开门失败');
    }
  }

  return (
    <KeyboardAvoidingView style={st.page} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={st.header}>
        <View>
          <Text style={st.title}>{room ? room.name : '房间'}</Text>
          <Text style={st.sub}>
            {live === 'open' ? '实时' : live === 'closed' ? '重连中…' : '连接中…'}
            {room && room.joinCode ? ' · 码 ' + room.joinCode : ''}
          </Text>
        </View>
        <Pressable onPress={onLogout} hitSlop={10}>
          <Text style={st.logout}>退出</Text>
        </Pressable>
      </View>

      {door === 'closed' ? (
        <View style={st.closedBar}>
          <Text style={st.closedTx}>
            {doorLine ? `门关着 · ${doorLine}` : '门关着'}
          </Text>
        </View>
      ) : null}

      <FlatList
        ref={listRef}
        style={st.list}
        contentContainerStyle={st.listBody}
        data={rows}
        keyExtractor={(r) => String(r.seq)}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
        ListEmptyComponent={
          <Text style={st.empty}>{door === 'closed' ? '' : '　'}</Text>
        }
        renderItem={({ item }) => {
          const mine = item.senderId === me.id;
          const recalled = !!item.recalledAt;
          return (
            <View style={[st.row, mine ? st.rowMine : st.rowTheirs]}>
              <View style={[st.bubble, mine ? st.bubbleMine : st.bubbleTheirs]}>
                {item.kind === 'card' ? <Text style={st.cardTag}>卡片</Text> : null}
                <Text style={[st.msg, mine && st.msgMine, recalled && st.recalled]}>
                  {recalled ? '已撤回' : item.body}
                </Text>
              </View>
              {item.pending ? <Text style={st.meta}>发送中</Text> : null}
              {item.failed ? (
                <Text style={st.metaFail} onPress={refresh}>
                  发送失败 · 重发
                </Text>
              ) : null}
            </View>
          );
        }}
      />

      {tip ? <Text style={st.tip}>{tip}</Text> : null}

      {door === 'closed' ? (
        <View style={st.composer}>
          <TextInput
            style={st.input}
            value={line}
            onChangeText={setLine}
            placeholder="写一张卡，门就开了"
            placeholderTextColor={C.ink3}
            maxLength={80}
          />
          <Pressable style={st.sendBtn} onPress={knock}>
            <Text style={st.sendTx}>开门</Text>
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
              <Text style={st.sendTx}>发送</Text>
            </Pressable>
          ) : (
            <Pressable style={st.doorBtn} onPress={() => setDoor('closed')}>
              <Text style={st.doorTx}>关门</Text>
            </Pressable>
          )}
        </View>
      )}

      {door === 'closed' && !line ? (
        <View style={st.closeRow}>
          <TextInput
            style={st.closeInput}
            value={line}
            onChangeText={setLine}
            placeholder="关门之前，说点什么吧"
            placeholderTextColor={C.ink3}
            maxLength={24}
          />
          <Pressable onPress={closeDoor} hitSlop={8}>
            <Text style={st.closeTx}>关</Text>
          </Pressable>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  header: {
    paddingTop: 54,
    paddingHorizontal: S.page,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },
  title: { fontSize: 19, fontWeight: '600', color: C.ink },
  sub: { marginTop: 3, fontSize: 11, color: C.ink3 },
  logout: { fontSize: 13, color: C.ink2 },
  closedBar: { paddingHorizontal: S.page, paddingVertical: 6 },
  closedTx: { fontSize: 12, color: C.ink2 },
  list: { flex: 1 },
  listBody: { paddingHorizontal: S.page, paddingVertical: 8 },
  empty: { height: 1 },
  row: { marginVertical: 4, maxWidth: '78%' },
  rowMine: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  rowTheirs: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.lg },
  bubbleMine: { backgroundColor: C.dark },
  bubbleTheirs: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  msg: { fontSize: 15, lineHeight: 22, color: C.ink },
  msgMine: { color: C.white },
  recalled: { fontStyle: 'italic', opacity: 0.6 },
  cardTag: { fontSize: 10, color: C.rust, marginBottom: 3, letterSpacing: 1 },
  meta: { marginTop: 3, fontSize: 10, color: C.ink3 },
  metaFail: { marginTop: 3, fontSize: 10, color: C.rust },
  tip: { paddingHorizontal: S.page, paddingBottom: 6, fontSize: 12, color: C.rust },
  composer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: S.page,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: C.line2,
    backgroundColor: C.bg,
  },
  input: {
    flex: 1,
    minHeight: 42,
    maxHeight: 120,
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
    marginLeft: 10,
    height: 42,
    paddingHorizontal: 18,
    borderRadius: R.pill,
    backgroundColor: C.dark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendTx: { color: C.white, fontSize: 14 },
  doorBtn: {
    marginLeft: 10,
    height: 42,
    paddingHorizontal: 16,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  doorTx: { color: C.ink2, fontSize: 14 },
  closeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: S.page,
    paddingBottom: 14,
    backgroundColor: C.bg,
  },
  closeInput: {
    flex: 1,
    height: 40,
    borderRadius: R.md,
    borderWidth: 1,
    borderColor: C.line,
    paddingHorizontal: 12,
    fontSize: 14,
    color: C.ink,
    backgroundColor: C.card,
  },
  closeTx: { marginLeft: 12, color: C.rust, fontSize: 15 },
});
