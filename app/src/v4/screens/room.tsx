import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  StatusBar,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  Vibration,
  View,
} from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { Ionicons } from '@expo/vector-icons';
import { C, R } from '../theme';
import { TOP_INSET, useKeyboardPad } from '../ui';
import { useNav } from '../nav';
import { api, ApiError, Msg, openStream, uploadImage, uploadVoice } from '../api';
import { MediaImage } from '../media';
import { VoiceBubble } from '../audio';
import { clearDraft, loadDraft, saveDraft } from '../draft';

type Row = Msg & { pending?: boolean; failed?: boolean; clientId?: string };
type DoorState = 'open' | 'half' | 'closed';

function quoteDayLabel(day?: string | null) {
  if (!day) return '已收进相册';
  const [, m, d] = day.split('-');
  return `${Number(m)} 月 ${Number(d)} 日 · 已收进相册`;
}

const sameLocalDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** 消息流时间标记：第一条、跨天、或间隔 >= 1 分钟时显示 */
function timeSeparator(item: Row, prev?: Row): string {
  const cur = item.createdAt ? new Date(item.createdAt) : new Date();
  if (Number.isNaN(cur.getTime())) return '';
  if (prev) {
    const prevTime = prev.createdAt ? new Date(prev.createdAt) : null;
    if (prevTime && !Number.isNaN(prevTime.getTime())
      && sameLocalDay(cur, prevTime)
      && cur.getTime() - prevTime.getTime() < 60_000) {
      return '';
    }
  }
  const hm = cur.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
  const now = new Date();
  if (sameLocalDay(cur, now)) return hm;
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (sameLocalDay(cur, y)) return `昨天 ${hm}`;
  return `${cur.getMonth() + 1} 月 ${cur.getDate()} 日 ${hm}`;
}

export function Room({ me }: { me: { id: string; name: string } }) {
  const nav = useNav();

  const [rows, setRows] = useState<Row[]>([]);
  const [text, setText] = useState('');
  const [draftReady, setDraftReady] = useState(false);
  const [line, setLine] = useState('');
  const [door, setDoor] = useState<DoorState>('open');
  const [halfFrom, setHalfFrom] = useState<'open' | 'closed'>('open');
  const [theirDoor, setTheirDoor] = useState<'open' | 'closed'>('open');
  const [theirLine, setTheirLine] = useState('');
  const [closedLine, setClosedLine] = useState('');
  const [doorCard, setDoorCard] = useState(false);
  const [busyDoor, setBusyDoor] = useState(false);
  const [sendingImg, setSendingImg] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordBusy, setRecordBusy] = useState(false);
  const micHeldRef = useRef(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [opened, setOpened] = useState(false);
  const [roomName, setRoomName] = useState('我们的房间');
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [live, setLive] = useState<'connecting' | 'open' | 'closed'>('connecting');
  const listRef = useRef<FlatList<Row>>(null);
  const [kbOpen, setKbOpen] = useState(false);
  const partnerName = members.find((m) => m.id !== me.id)?.name || '对方';
  const kbPadRaw = useKeyboardPad();
  const kbPad = Platform.OS === 'android' ? kbPadRaw : 0;

  const scrollToBottom = useCallback((animated = false) => {
    requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated }));
  }, []);

  const onInputFocus = useCallback(() => {
    // 第一次点输入框时，键盘/窗口尺寸变化晚于 focus 事件；多补几次，确保历史消息让位
    scrollToBottom();
    const t1 = setTimeout(() => scrollToBottom(), 80);
    const t2 = setTimeout(() => scrollToBottom(), 260);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
    };
  }, [scrollToBottom]);

  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setKbOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKbOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    loadDraft(me.id).then((v) => {
      if (!alive) return;
      if (v) setText(v);
      setDraftReady(true);
    });
    return () => { alive = false; };
  }, [me.id]);

  useEffect(() => {
    if (draftReady) saveDraft(me.id, text);
  }, [text, draftReady, me.id]);

  // 键盘弹起时列表往上浮：让最近的一条消息紧贴输入框上方，而不是被挡住
  useEffect(() => {
    if (!kbOpen) return;
    const timers = [0, 80, 240].map((ms) => setTimeout(() => scrollToBottom(false), ms));
    return () => timers.forEach(clearTimeout);
  }, [kbOpen, scrollToBottom]);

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
      // 翻页到底：服务端一次最多 200 条，超过就按水位继续拉，别静默丢
      let after = 0;
      for (let i = 0; i < 50; i += 1) {
        const feed = await api.feed(after);
        if (feed.door === 'closed') {
          setDoor('closed');
          return;
        }
        merge(feed.items);
        after = feed.maxSeq;
        if (!feed.hasMore) break;
      }
    } catch {}
  }, [merge]);

  useEffect(() => {
    (async () => {
      try {
        const st = await api.state();
        if (st.room) setRoomName(st.room.name);
        setMembers(st.members || []);
        // 门的唯一真源：进房先用服务端状态校准
        for (const d of st.doors || []) {
          if (d.by === me.id) {
            setDoor('closed');
            setClosedLine(d.line || '');
          } else {
            setTheirDoor('closed');
            setTheirLine(d.line || '');
          }
        }
      } catch {}
      await refresh();
    })();
  }, [refresh]);

  // 标记/取消标记/留之后由 nav.bump 触发补拉，更新小点和引用状态
  useEffect(() => {
    if (nav.version > 0) refresh();
  }, [nav.version, refresh]);

  useEffect(() => {
    const close = openStream(
      (ev) => {
        if (ev.type === 'hello') refresh();
        else if (ev.type === 'message') {
          merge([ev.message]);
          if (ev.message.senderId !== me.id) {
            const preview = ev.message.kind === 'image'
              ? '[图片]'
              : ev.message.kind === 'voice'
                ? '[语音]'
                : String(ev.message.body || '').slice(0, 28);
            nav.say(`${partnerName}：${preview}`);
            Vibration.vibrate(120);
          }
        }
        else if (ev.type === 'recall') setRows((p) => p.map((r) => (String(r.id) === String(ev.id) ? { ...r, body: null, recalledAt: 'now' } : r)));
        else if (ev.type === 'door') {
          const mine = ev.by === me.id;
          if (mine) setDoor(ev.state === 'closed' ? 'closed' : 'open');
          else {
            setTheirDoor(ev.state === 'closed' ? 'closed' : 'open');
            setTheirLine(ev.line || '');
          }
        }
      },
      (s) => setLive(s === 'open' ? 'open' : 'closed')
    );
    return close;
  }, [merge, me.id]);

  async function startRecording() {
    if (recordBusy || recording) return;
    setRecordBusy(true);
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        nav.say('需要麦克风权限');
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
      if (!micHeldRef.current) {
        // 点得太快：onPressOut 已经先到，这里立刻收掉，避免一直录
        setRecording(false);
        await recorder.stop();
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      }
    } catch {
      nav.say('录音没起来');
    } finally {
      setRecordBusy(false);
    }
  }

  async function stopRecording() {
    if (!recording) return;
    setRecording(false);
    try {
      const sec = Math.max(1, Math.min(60, Math.round(recorder.currentTime || 0)));
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      const uri = recorder.uri;
      if (!uri) throw new Error('no_uri');
      const clientId = 'v-' + Date.now();
      const temp = -Date.now();
      setRows((p) => [...p, {
        id: temp, seq: temp, kind: 'voice', body: null, voiceSec: sec, senderId: me.id,
        pending: true, clientId,
      } as Row]);
      const media = await uploadVoice(uri, 'audio/mp4', sec);
      setRows((p) => p.map((x) => (x.clientId === clientId ? { ...x, mediaId: media.id } : x)));
      const r = await api.sendVoice(media.id, sec, clientId);
      setRows((p) =>
        p.filter((x) => x.clientId !== clientId).concat([r.message as Row]).sort((a, b) => Number(a.seq) - Number(b.seq))
      );
    } catch (e) {
      const code = (e as ApiError).code;
      setRows((p) => p.map((x) => (x.pending && x.kind === 'voice' ? { ...x, pending: false, failed: true } : x)));
      nav.say('语音发送失败：' + (code || '网络'));
    }
  }

  async function pickImage() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      nav.say('需要相册权限');
      return;
    }
    const res = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
    });
    if (res.canceled || !res.assets?.length) return;
    const asset = res.assets[0];
    const clientId = 'img-' + Date.now();
    const temp = -Date.now();
    setRows((p) => [...p, {
      id: temp, seq: temp, kind: 'image', body: null, senderId: me.id,
      pending: true, clientId,
    } as Row]);
    setSendingImg(true);
    try {
      const name = String(asset.fileName || asset.uri || '').toLowerCase();
      const mime = asset.mimeType
        || (name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
      const media = await uploadImage(asset.uri, mime);
      setRows((p) => p.map((x) => (x.clientId === clientId ? { ...x, mediaId: media.id } : x)));
      const r = await api.sendImage(media.id, clientId);
      setRows((p) =>
        p.filter((x) => x.clientId !== clientId).concat([r.message as Row]).sort((a, b) => Number(a.seq) - Number(b.seq))
      );
    } catch (e) {
      const code = (e as ApiError).code;
      setRows((p) => p.map((x) => (x.clientId === clientId ? { ...x, pending: false, failed: true } : x)));
      if (code === 'door_closed') setDoor('closed');
      nav.say('图片发送失败：' + (code || '网络'));
    } finally {
      setSendingImg(false);
    }
  }

  async function send() {
    const v = text.trim();
    if (!v) return;
    const clientId = 'c-' + Date.now();
    const temp = -Date.now();
    const reply = nav.replyTarget;
    const quoteId = reply ? Number(reply.id) : null;
    setText('');
    setRows((p) => [
      ...p,
      {
        id: temp, seq: temp, kind: 'text', body: v, senderId: me.id,
        pending: true, clientId, quoteId: quoteId || undefined,
        quote: reply ? { state: 'available', day: reply.day || null, kind: reply.kind, body: reply.body } : null,
      } as Row,
    ]);
    try {
      const r = await api.send(v, clientId, quoteId);
      nav.setReplyTarget(null);
      clearDraft(me.id);
      setRows((p) =>
        p.filter((x) => x.clientId !== clientId).concat([r.message as Row]).sort((a, b) => Number(a.seq) - Number(b.seq))
      );
    } catch (e) {
      const code = (e as ApiError).code;
      setRows((p) => p.map((x) => (x.clientId === clientId ? { ...x, pending: false, failed: true } : x)));
      if (code === 'door_closed') setDoor('closed');
    }
  }

  async function retry(row: Row) {
    const clientId = row.clientId;
    if (!clientId || row.pending) return;
    setRows((p) => p.map((x) => (x.clientId === clientId ? { ...x, pending: true, failed: false } : x)));
    try {
      let r;
      if (row.kind === 'image') {
        if (!row.mediaId) {
          setRows((p) => p.map((x) => (x.clientId === clientId ? { ...x, pending: false, failed: true } : x)));
          return nav.say('图片需要重新选择');
        }
        r = await api.sendImage(row.mediaId, clientId, row.quoteId);
      } else if (row.kind === 'voice') {
        if (!row.mediaId) {
          setRows((p) => p.map((x) => (x.clientId === clientId ? { ...x, pending: false, failed: true } : x)));
          return nav.say('语音需要重新录');
        }
        r = await api.sendVoice(row.mediaId, row.voiceSec || 1, clientId, row.quoteId);
      } else {
        r = await api.send(row.body || '', clientId, row.quoteId);
      }
      setRows((p) =>
        p.filter((x) => x.clientId !== clientId).concat([r.message as Row]).sort((a, b) => Number(a.seq) - Number(b.seq))
      );
    } catch (e) {
      const code = (e as ApiError).code;
      setRows((p) => p.map((x) => (x.clientId === clientId ? { ...x, pending: false, failed: true } : x)));
      if (code === 'door_closed') setDoor('closed');
      nav.say('还是没发出去：' + (code || '网络'));
    }
  }

  async function doClose() {
    if (busyDoor) return;
    const v = line.trim();
    if (!v) return nav.say('说点什么再关');
    try {
      setBusyDoor(true);
      await api.closeDoor(v);
      setClosedLine(v);
      setLine('');
      setDoor('closed');
    } catch {
      nav.say('关门失败');
    } finally {
      setBusyDoor(false);
    }
  }

  async function doKnock() {
    if (busyDoor) return;
    const v = line.trim();
    if (!v) return nav.say('先写一句');
    try {
      setBusyDoor(true);
      const r = await api.knock(v);
      setLine('');
      setDoor('open');
      setOpened(false);
      setDoorCard(false);
      merge([r.message]);
      await refresh(); // 对方关门期间排队的话，这时候补回来
      nav.say('递出去了');
    } catch (e) {
      const code = (e as ApiError).code || 'unknown';
      setOpened(true);
      nav.say(code === 'door_not_closed' ? '门已经是开着的' : '开门失败：' + code);
    } finally {
      setBusyDoor(false);
    }
  }

  // 上拉手柄 → 半关（demo 里是 data-act="half"）
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) => g.dy < -60,
      onPanResponderRelease: () => {
        setHalfFrom('open');
        setDoor('half');
      },
    })
  ).current;

  return (
    <View style={{ flex: 1 }}>
    <KeyboardAvoidingView
      style={[st.page, { paddingBottom: kbPad }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <StatusBar barStyle={door === 'closed' ? 'light-content' : 'dark-content'} />
      {/* 顶栏：左「我的」，右「相册」——不是底部 Tab */}
      <View style={st.topbar}>
        <Pressable onPress={() => nav.go('me')} hitSlop={12} style={st.iconBtn} accessibilityLabel="我的">
          <Ionicons name="person-outline" size={21} color={C.ink} />
        </Pressable>
        <Pressable onPress={() => nav.go('room-info')}>
          <Text style={st.roomTitle}>{roomName}</Text>
        </Pressable>
        <Pressable onPress={() => nav.go('album')} hitSlop={12} style={st.iconBtn} accessibilityLabel="相册">
          <Ionicons name="albums-outline" size={21} color={C.ink} />
        </Pressable>
      </View>

      {theirDoor === 'closed' ? (
        <View style={st.strip}>
          <Text style={st.stripT}>{partnerName}关着门</Text>
          {theirLine ? <Text style={st.stripQ}>{theirLine}</Text> : null}
        </View>
      ) : null}

      <FlatList
        ref={listRef}
        style={{ flex: 1 }}
        contentContainerStyle={{ paddingHorizontal: 18, paddingVertical: 10 }}
        data={opened ? [] : rows}
        keyExtractor={(r) => String(r.seq)}
        onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
        onLayout={() => { if (kbOpen) scrollToBottom(false); }}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item, index }) => {
          const mine = item.senderId === me.id;
          const time = timeSeparator(item, rows[index - 1]);
          return (
            <>
              {time ? <Text style={st.timeSep}>{time}</Text> : null}
              <Pressable
                onLongPress={() => nav.open('actions', item)}
                delayLongPress={420}
                style={[st.row, mine ? { alignSelf: 'flex-end', alignItems: 'flex-end' } : { alignSelf: 'flex-start' }]}
              >
              {item.quote ? (
                <View style={st.quoteBlock}>
                  <Text style={st.quoteBlockText} numberOfLines={2}>
                    {item.quote.state === 'recalled'
                      ? '原消息已撤回'
                      : item.quote.state === 'archived'
                        ? `${quoteDayLabel(item.quote.day)}`
                        : item.quote.kind === 'image'
                          ? '图片'
                          : item.quote.kind === 'voice'
                            ? '语音'
                            : item.quote.body || ''}
                  </Text>
                </View>
              ) : null}
              {item.kind === 'image' ? (
                item.mediaId ? (
                  <MediaImage mediaId={item.mediaId} style={st.img} />
                ) : (
                  <View style={[st.img, st.imgPlaceholder]}>
                    <Text style={st.imgFallbackTx}>{item.pending ? '发送中…' : '图片'}</Text>
                  </View>
                )
              ) : item.kind === 'voice' ? (
                <View style={[st.bubble, mine ? st.bubbleMine : st.bubbleTheirs]}>
                  <VoiceBubble mediaId={item.mediaId} voiceSec={item.voiceSec} mine={mine} />
                </View>
              ) : (
                <View style={[st.bubble, mine ? st.bubbleMine : st.bubbleTheirs]}>
                  {item.kind === 'card' ? <Text style={st.cardTag}>卡片</Text> : null}
                  <Text style={[st.msgTx, mine && { color: C.white }]}>
                    {item.recalledAt ? '已撤回' : item.body}
                  </Text>
                </View>
              )}
              {item.pending && item.kind !== 'image' ? <Text style={st.meta}>发送中</Text> : null}
              {item.failed ? (
                <Pressable onPress={() => retry(item)} hitSlop={8}>
                  <Text style={[st.meta, { color: C.rust }]}>发送失败 · 重发</Text>
                </Pressable>
              ) : null}
              {item.marked ? <View style={st.markDot} /> : null}
              </Pressable>
            </>
          );
        }}
      />

      {/* 门开着：上拉手柄 + 图片 + 输入 + 语音 + 发送 */}
      {door === 'open' ? (
        <View style={st.composer}>
          <View style={st.handleWrap} {...pan.panHandlers}>
            <Pressable onPress={() => { setHalfFrom('open'); setDoor('half'); }} hitSlop={16} style={st.handle} />
          </View>
          {nav.replyTarget ? (
            <View style={st.quoteBar}>
              <Text style={st.quoteBarText} numberOfLines={1}>
                {nav.replyTarget.senderId === me.id ? me.name : partnerName}：
                {nav.replyTarget.kind === 'image'
                  ? '图片'
                  : nav.replyTarget.kind === 'voice'
                    ? '语音'
                    : nav.replyTarget.body || ''}
              </Text>
              <Pressable onPress={() => nav.setReplyTarget(null)} hitSlop={10}>
                <Text style={st.quoteBarClose}>×</Text>
              </Pressable>
            </View>
          ) : null}
          <View style={st.composerRow}>
            <Pressable style={st.iconBtnSm} onPress={pickImage} disabled={sendingImg} accessibilityLabel="发图片">
              <Ionicons name="image-outline" size={23} color={sendingImg ? C.line : C.ink3} />
            </Pressable>
            <Pressable
              style={st.iconBtnSm}
              onPressIn={() => { micHeldRef.current = true; startRecording(); }}
              onPressOut={() => { micHeldRef.current = false; stopRecording(); }}
              disabled={recordBusy}
              accessibilityLabel={recording ? '松开发送语音' : '按住录音'}
            >
              <Ionicons name={recording ? 'stop' : 'mic-outline'} size={23} color={recording ? C.rust : recordBusy ? C.line : C.ink3} />
            </Pressable>
            <TextInput
              style={st.input}
              value={text}
              onChangeText={setText}
              onFocus={onInputFocus}
              placeholder="说点什么"
              placeholderTextColor={C.ink3}
              multiline
            />
            <Pressable style={st.sendBtn} onPress={send} accessibilityLabel="发送">
              <Ionicons name="arrow-up" size={19} color={C.bg} />
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* 刚开门：AI 问一句 + 写卡（≤80 字）+ 递出去；这时看不到任何消息 */}
      {opened ? (
        <View style={st.openedLayer}>
          <View style={st.aiChip}>
            <Text style={st.aiTag}>AI</Text>
            <Text style={st.aiTx}>这一天快结束了，有什么想跟{partnerName}说的？</Text>
          </View>
          <TextInput
            style={st.cardInput}
            value={line}
            onChangeText={setLine}
            placeholder="写一句，门就开"
            placeholderTextColor={C.ink3}
            multiline
            maxLength={80}
            autoFocus
          />
          <View style={st.cardBtns}>
            <Pressable onPress={() => { setLine(''); setOpened(false); }} hitSlop={10} style={st.cardBtnGhost}>
              <Text style={st.cardBtnGhostTx}>算了</Text>
            </Pressable>
            <Pressable onPress={doKnock} disabled={busyDoor} style={[st.cardBtnMain, busyDoor && { opacity: 0.5 }]}>
              <Text style={st.cardBtnMainTx}>递出去</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
      {/* 门关着：整屏暗下来，中间是门牌那句。（刚开门时不渲染，否则会盖住写卡界面） */}
      {door === 'closed' && !opened ? (
        <View style={st.closedLayer}>
          <View style={st.closedHandle} />
          <View style={st.closedQuoteWrap}>
            <Text style={st.closedQuote}>{closedLine || '今晚到这儿'}</Text>
            {doorCard ? (
              <Pressable style={st.doorCardLine} onPress={() => { setHalfFrom('closed'); setDoor('half'); }}>
                <Text style={st.doorCardTx}>门口有一张卡片</Text>
              </Pressable>
            ) : null}
          </View>
          <Pressable style={st.closedComposer} onPress={() => setOpened(true)}>
            <Text style={st.closedLine}>说一句，门就开</Text>
          </Pressable>
        </View>
      ) : null}

      {/* 半关层：写关门那句（放在 KAV 外面，用 kbPad 自己定位，键盘不会盖住按钮） */}
    </KeyboardAvoidingView>

      {door === 'half' ? (
        <View style={[st.halfLayer, { paddingBottom: kbPad }]}>
          <Pressable style={{ flex: 1 }} onPress={() => { setLine(''); setDoor(halfFrom); }} />
          <View style={st.halfSheet}>
            <Text style={st.halfTitle}>关门之前</Text>
            <TextInput
              style={st.halfInput}
              value={line}
              onChangeText={setLine}
              placeholder="说一句，门就关"
              placeholderTextColor={C.ink3}
              maxLength={24}
              autoFocus
              returnKeyType="done"
            />
            <View style={st.halfActions}>
              <Pressable
                onPress={() => { setLine(''); setDoor(halfFrom); }}
                hitSlop={10}
                style={st.halfBtnGhost}
              >
                <Text style={st.halfBtn}>算了</Text>
              </Pressable>
              <Pressable onPress={doClose} hitSlop={10} style={st.halfBtnMain}>
                <Text style={st.halfBtnMainTx}>关门</Text>
              </Pressable>
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg, paddingTop: TOP_INSET },
  topbar: { height: 46, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16 },
  iconBtn: { width: 40, alignItems: 'center' },
  icon: { fontSize: 14, color: C.ink2 },
  roomTitle: { fontSize: 16, fontWeight: '600', color: C.ink },
  strip: { marginHorizontal: 16, marginBottom: 6, padding: 14, borderRadius: R.md, backgroundColor: C.soft },
  stripT: { fontSize: 12, color: C.ink2, letterSpacing: 1 },
  stripQ: { marginTop: 6, fontSize: 15, color: C.ink },
  stripH: { marginTop: 6, fontSize: 11, color: C.ink3 },
  row: { marginVertical: 4, maxWidth: '78%' },
  timeSep: { alignSelf: 'center', fontSize: 10.5, color: C.ink3, marginTop: 8, marginBottom: 8 },
  bubble: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.lg },
  bubbleMine: { backgroundColor: C.dark },
  bubbleTheirs: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  img: { width: 180, height: 180, borderRadius: 12, backgroundColor: C.soft },
  imgPlaceholder: {
    width: 180, height: 180, borderRadius: 12,
    backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center',
  },
  imgFallback: { alignItems: 'center', justifyContent: 'center' },
  imgFallbackTx: { fontSize: 12, color: C.ink3 },
  msgTx: { fontSize: 15, lineHeight: 22, color: C.ink },
  cardTag: { fontSize: 10, color: C.rust, marginBottom: 3, letterSpacing: 1 },
  meta: { marginTop: 3, fontSize: 10, color: C.ink3 },
  composer: {
    borderTopWidth: 1,
    borderTopColor: C.line2,
    paddingHorizontal: 12,
    paddingBottom: 20,
    paddingTop: 2,
    backgroundColor: C.bg,
  },
  handleWrap: { alignItems: 'center', paddingVertical: 14 },
  handle: { width: 44, height: 4, borderRadius: 2, backgroundColor: C.line },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  iconBtnSm: { width: 36, height: 42, alignItems: 'center', justifyContent: 'center' },
  iconSm: { fontSize: 13, color: C.ink3 },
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
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.dark, alignItems: 'center', justifyContent: 'center' },
  sendTx: { color: C.white, fontSize: 13 },
  aiChip: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: R.md, backgroundColor: C.soft2 },
  aiTag: { fontSize: 10, color: C.rust, marginRight: 8, letterSpacing: 1 },
  aiTx: { flex: 1, fontSize: 12, color: C.ink2 },
  openedLayer: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: C.bg, justifyContent: 'center', paddingHorizontal: 18 },
  cardBtnGhost: { flex: 1, height: 46, borderRadius: 999, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' },
  cardBtnGhostTx: { fontSize: 15, color: C.ink2 },
  cardBtnMain: { flex: 1, height: 46, borderRadius: 999, backgroundColor: C.dark, alignItems: 'center', justifyContent: 'center' },
  cardBtnMainTx: { fontSize: 15, color: C.bg, fontWeight: '600' },
  cardBtns: { flexDirection: 'row', gap: 10, marginTop: 12 },
  cardInput: {
    marginTop: 14,
    minHeight: 76,
    borderRadius: R.md,
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
    padding: 14,
    fontSize: 15,
    color: C.ink,
    textAlignVertical: 'top',
  },
  closedLayer: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 46,
    bottom: 0,
    backgroundColor: C.dark,
    justifyContent: 'space-between',
  },
  closedHandle: { alignSelf: 'center', marginTop: 62, width: 58, height: 4, borderRadius: 2, backgroundColor: 'rgba(251,248,243,0.42)' },
  closedQuoteWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36 },
  closedQuote: { fontSize: 15, lineHeight: 25, color: C.bg, textAlign: 'center' },
  doorCardLine: { marginTop: 20, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderStyle: 'dashed', borderColor: 'rgba(251,248,243,0.4)' },
  doorCardTx: { fontSize: 11, color: 'rgba(251,248,243,0.8)' },
  closedComposer: {
    marginHorizontal: 16,
    marginBottom: 22,
    paddingVertical: 15,
    alignItems: 'center',
    borderRadius: 16,
    height: 52,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(251,248,243,0.18)',
    backgroundColor: 'rgba(251,248,243,0.10)',
    shadowColor: '#FBF8F3',
    shadowOpacity: 0.18,
    shadowRadius: 18,
    elevation: 4,
  },
  closedLine: { fontSize: 14, color: 'rgba(251,248,243,0.75)' },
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
    paddingHorizontal: 20,
    paddingTop: 18,
    paddingBottom: 16,
    // 和键盘之间再留一点距离，不要贴着
    marginBottom: 16,
  },
  halfTitle: { fontSize: 13, color: C.ink2, letterSpacing: 1, marginBottom: 10 },
  halfHint: { marginTop: 8, fontSize: 11, color: C.ink3 },
  halfActions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  halfBtnGhost: {
    flex: 1, height: 46, borderRadius: 999, borderWidth: 1, borderColor: C.line,
    alignItems: 'center', justifyContent: 'center',
  },
  halfBtnMain: {
    flex: 1, height: 46, borderRadius: 999, backgroundColor: C.dark,
    alignItems: 'center', justifyContent: 'center',
  },
  halfBtnMainTx: { fontSize: 15, color: C.bg, fontWeight: '600' },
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
  quoteBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    marginHorizontal: 16, marginBottom: 6, paddingHorizontal: 10, paddingVertical: 7,
    borderLeftWidth: 2, borderLeftColor: C.rust, backgroundColor: C.soft, borderRadius: 6,
  },
  quoteBarText: { flex: 1, fontSize: 12, color: C.ink2 },
  quoteBarClose: { fontSize: 16, color: C.ink3 },
  quoteBlock: {
    maxWidth: '88%', marginBottom: 4, paddingHorizontal: 9, paddingVertical: 5,
    borderLeftWidth: 2, borderLeftColor: C.rust, backgroundColor: C.soft, borderRadius: 6,
  },
  quoteBlockText: { fontSize: 11.5, lineHeight: 17, color: C.ink2 },
  markDot: {
    width: 6, height: 6, borderRadius: 3, backgroundColor: C.rust, marginTop: 4,
  },
});