import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Btn, Note, Page, TopBar } from '../ui';
import { C, R } from '../theme';
import { useNav } from '../nav';
import { MediaImage } from '../media';
import { api, AlbumDay, DayData, Msg } from '../api';

/* ---------------- 日期工具 ---------------- */

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

function monthLabel(month: string) {
  const [y, m] = month.split('-');
  return `${y} 年 ${Number(m)} 月`;
}

function daysInMonth(month: string) {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function firstWeekday(month: string) {
  const [y, m] = month.split('-').map(Number);
  return (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // 周一 = 0
}

function addMonth(month: string, delta: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function dayLabel(day: string) {
  const [, m, d] = day.split('-');
  return `${Number(m)} 月 ${Number(d)} 日`;
}

/* ---------------- 相册 ---------------- */

export function Album() {
  const nav = useNav();
  const [month, setMonth] = useState('');
  const [days, setDays] = useState<AlbumDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    (async () => {
      try {
        const st = await api.state();
        setMonth(st.today.slice(0, 7));
      } catch {
        const now = new Date();
        setMonth(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`);
      }
    })();
  }, []);

  useEffect(() => {
    if (!month) return;
    let alive = true;
    setLoading(true);
    setError('');
    api.album(month)
      .then((r) => { if (alive) setDays(r.days || []); })
      .catch((e) => { if (alive) setError(e && e.message ? e.message : '加载失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [month, nav.version]);

  const byDate = useMemo(() => new Map(days.map((d) => [d.date, d])), [days]);
  const cells = useMemo(() => {
    if (!month) return [];
    const out: (string | null)[] = [];
    for (let i = 0; i < firstWeekday(month); i += 1) out.push(null);
    for (let d = 1; d <= daysInMonth(month); d += 1) out.push(`${month}-${String(d).padStart(2, '0')}`);
    return out;
  }, [month]);

  return (
    <Page>
      <TopBar title="相册" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
        <View style={st.head}>
          <Pressable onPress={() => month && setMonth(addMonth(month, -1))} hitSlop={10}>
            <Text style={st.monthNav}>‹</Text>
          </Pressable>
          <Text style={st.month}>{month ? monthLabel(month) : ' '}</Text>
          <Pressable onPress={() => month && setMonth(addMonth(month, 1))} hitSlop={10}>
            <Text style={st.monthNav}>›</Text>
          </Pressable>
        </View>

        <View style={st.week}>
          {WEEK.map((w) => <Text key={w} style={st.weekTx}>{w}</Text>)}
        </View>

        {loading ? (
          <ActivityIndicator color={C.ink2} style={{ marginTop: 32 }} />
        ) : error ? (
          <Pressable onPress={() => nav.bump()} style={{ marginTop: 28 }}>
            <Note center>{error} · 点一下重试</Note>
          </Pressable>
        ) : (
          <View style={st.grid}>
            {cells.map((date, i) => {
              if (!date) return <View key={`e${i}`} style={st.cell} />;
              const d = byDate.get(date);
              const hasPhoto = !!(d && d.coverMediaId);
              return (
                <Pressable
                  key={date}
                  style={[
                    st.cell,
                    d ? (d.kept ? st.cellKept : st.cellHas) : null,
                  ]}
                  disabled={!d}
                  onPress={() => d && nav.go('day-card', date)}
                >
                  {hasPhoto ? <MediaImage mediaId={d!.coverMediaId!} style={st.cover} /> : null}
                  <Text style={[st.num, d && d.kept ? { color: C.bg } : null]}>
                    {Number(date.slice(8))}
                  </Text>
                  {d && d.kept ? <View style={st.dot} /> : d && d.hasCard ? <View style={st.dotPlain} /> : null}
                </Pressable>
              );
            })}
          </View>
        )}

        {!loading && !error && days.length === 0 && month ? <Note center>这个月还没有</Note> : null}
      </ScrollView>
    </Page>
  );
}

/* ---------------- 某一天 ---------------- */

type Me = { id: string; name: string };

export function DayCard() {
  const nav = useNav();
  const date = nav.day || '';
  const [day, setDay] = useState<DayData | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const load = useCallback(async () => {
    if (!date) return;
    setLoading(true);
    setError('');
    try {
      const [d, st] = await Promise.all([api.day(date), api.state()]);
      setDay(d);
      setMe(st.me);
      setMembers(st.members || []);
    } catch (e: any) {
      setError(e && e.code === 'no_day' ? '这一天还没有内容' : '加载失败');
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => { load(); }, [load, nav.version]);

  const myMoment = day?.moments?.find((m) => m.userId === me?.id)?.text || '';
  const otherMoment = day?.moments?.find((m) => m.userId !== me?.id)?.text || '';
  const otherName = members.find((m) => m.id !== me?.id)?.name || '对方';
  const photos = day?.card?.photos || [];
  const hasMarks = !!(day?.marks && day.marks.length);

  const saveMoment = async () => {
    if (!date) return;
    try {
      await api.putMoment(date, draft.trim());
      setEditing(false);
      nav.bump();
    } catch (e: any) {
      nav.say('没保存：' + (e && e.code ? e.code : '网络'));
    }
  };

  if (!date) {
    return <Page><TopBar title="一天" onBack={nav.back} /><Note center>没有选中日期</Note></Page>;
  }

  return (
    <Page>
      <TopBar title={day ? dayLabel(day.date) : dayLabel(date)} onBack={nav.back} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}>
        {loading ? <ActivityIndicator color={C.ink2} style={{ marginTop: 32 }} /> : null}
        {error ? <Note center>{error}</Note> : null}

        {!loading && !error && day ? (
          <>
            <Text style={st.aiTag}>AI 整理</Text>
            <Text style={st.dayText}>
              {day.card?.text || (day.age === 0 ? '第 1 天才有卡' : '这一天还没有卡')}
            </Text>

            {photos.length ? (
              <View style={st.photos}>
                {photos.map((p, i) => (
                  <Pressable key={p.mediaId || i} style={st.photo} onPress={() => nav.openViewer(photos.map((x) => x.mediaId), i)}>
                    <MediaImage mediaId={p.mediaId} style={st.photoImg} />
                  </Pressable>
                ))}
              </View>
            ) : null}

            {!!(myMoment || otherMoment || editing) ? (
              <View style={st.momentBox}>
                {editing ? (
                  <>
                    <TextInput
                      value={draft}
                      onChangeText={setDraft}
                      placeholder="写一句此刻"
                      placeholderTextColor={C.ink3}
                      style={st.momentInput}
                      maxLength={80}
                    />
                    <View style={st.momentActions}>
                      <Pressable onPress={() => { setEditing(false); setDraft(myMoment); }}>
                        <Text style={st.actLink}>取消</Text>
                      </Pressable>
                      <Pressable onPress={saveMoment}><Text style={st.actLink}>保存</Text></Pressable>
                    </View>
                  </>
                ) : (
                  <>
                    {myMoment ? (
                      <Pressable onPress={() => { setDraft(myMoment); setEditing(true); }}>
                        <Text style={st.momentTx}>{me?.name || '我'}：{myMoment}</Text>
                      </Pressable>
                    ) : (
                      <Pressable onPress={() => { setDraft(''); setEditing(true); }}>
                        <Text style={st.actLink}>写一句此刻</Text>
                      </Pressable>
                    )}
                    {otherMoment ? <Text style={st.momentTx}>{otherName}：{otherMoment}</Text> : null}
                  </>
                )}
              </View>
            ) : (
              <Pressable onPress={() => { setDraft(''); setEditing(true); }}>
                <Text style={st.actLink}>写一句此刻</Text>
              </Pressable>
            )}

            <View style={st.actions}>
              {day.kept ? (
                <>
                  <Text style={st.keptTag}>留过</Text>
                  {day.canUnkeep ? (
                    <Pressable onPress={() => nav.open('unkeep-day')}><Text style={st.actLink}>取消留这一天</Text></Pressable>
                  ) : day.canKeep ? (
                    <Pressable onPress={() => nav.open('keep-day')}><Text style={st.actLink}>我也留这一天</Text></Pressable>
                  ) : null}
                </>
              ) : day.canKeep ? (
                <Pressable onPress={() => nav.open('keep-day')}><Text style={st.actLink}>留这一天</Text></Pressable>
              ) : (
                <Text style={st.locked}>{day.age === 0 ? '明天才能留' : '已经不能再留'}</Text>
              )}
              {day.kept || hasMarks ? (
                <Pressable onPress={() => nav.go('day-originals', date)}>
                  <Text style={st.actLink}>{day.kept ? '看那天的原文' : '看特别记忆'}</Text>
                </Pressable>
              ) : null}
            </View>
          </>
        ) : null}
      </ScrollView>
    </Page>
  );
}

/* ---------------- 那天的原文 ---------------- */

export function DayOriginals() {
  const nav = useNav();
  const date = nav.day || '';
  const [items, setItems] = useState<Msg[]>([]);
  const [marks, setMarks] = useState<Record<string, string>>({});
  const [markRows, setMarkRows] = useState<{ id: string; messageId: number | null; mediaId: string | null; text: string | null }[]>([]);
  const [scope, setScope] = useState<'kept' | 'marks' | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [meName, setMeName] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!date) return;
    let alive = true;
    setLoading(true);
    setError('');
    Promise.all([
      api.originals(date),
      api.day(date).catch(() => null),
      api.state(),
    ])
      .then(([r, d, st]) => {
        if (!alive) return;
        setItems(r.items || []);
        const map: Record<string, string> = {};
        for (const m of d?.marks || []) if (m.messageId) map[String(m.messageId)] = m.id;
        setMarks(map);
        setMarkRows(d?.marks || []);
        setScope(r.scope || (d?.kept ? 'kept' : 'marks'));
        const who: Record<string, string> = {};
        for (const m of st.members || []) who[m.id] = m.name;
        who[st.me.id] = st.me.name;
        setNames(who);
        setMeName(st.me.name);
      })
      .catch((e: any) => { if (alive) setError(e && e.code === 'not_kept' ? '这一天没有留过，也没有特别记忆' : '加载失败'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [date, nav.version]);

  const orphanMarks = markRows.filter((m) => !m.messageId || !items.some((x) => String(x.id) === String(m.messageId)));

  return (
    <Page>
      <TopBar title={date ? dayLabel(date) : '原文'} onBack={nav.back} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}>
        {loading ? <ActivityIndicator color={C.ink2} style={{ marginTop: 32 }} /> : null}
        {error ? <Note center>{error}</Note> : null}
        {!loading && !error && items.length === 0 && orphanMarks.length === 0 ? <Note center>这一天没有原文</Note> : null}
        {items.map((m) => (
          <View key={String(m.id)} style={st.originRow}>
            <View style={st.originHead}>
              <Text style={st.originWho}>{names[m.senderId] || '对方'}</Text>
              <Text style={st.originTime}>
                {m.createdAt ? new Date(m.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''}
              </Text>
              {marks[String(m.id)] ? (
                <Pressable
                  onPress={() => nav.open('delete-mark', { ...m, day: date, markId: marks[String(m.id)] })}
                  hitSlop={8}
                >
                  <View style={st.markBadge}><Text style={st.markBadgeTx}>特别记忆</Text></View>
                </Pressable>
              ) : null}
            </View>
            {m.recalledAt ? (
              <Text style={st.originText}>已撤回</Text>
            ) : m.kind === 'image' && m.mediaId ? (
              <Pressable
                onPress={() => nav.openViewer([m.mediaId!])}
                style={st.originImageWrap}
              >
                <MediaImage mediaId={m.mediaId} style={st.originImage} />
              </Pressable>
            ) : m.kind === 'voice' ? (
              <Text style={st.originText}>[语音 {m.voiceSec || ''} 秒]</Text>
            ) : (
              <Text style={st.originText}>{m.body || (m.kind === 'image' ? '[图片]' : '')}</Text>
            )}
          </View>
        ))}
        {orphanMarks.map((m) => (
          <View key={`mark-${m.id}`} style={st.originRow}>
            <View style={st.markBadge}><Text style={st.markBadgeTx}>特别记忆</Text></View>
            {m.mediaId ? (
              <Pressable
                onPress={() => nav.openViewer([m.mediaId!])}
                style={st.originImageWrap}
              >
                <MediaImage mediaId={m.mediaId} style={st.originImage} />
              </Pressable>
            ) : (
              <Text style={st.originText}>{m.text || ''}</Text>
            )}
          </View>
        ))}
      </ScrollView>
    </Page>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 8 },
  monthNav: { fontSize: 26, color: C.ink2, paddingHorizontal: 10 },
  month: { fontSize: 18, fontWeight: '700', color: C.ink },
  week: { flexDirection: 'row', paddingHorizontal: 12, marginTop: 14 },
  weekTx: { width: '14.2857%', textAlign: 'center', fontSize: 11, color: C.ink3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, marginTop: 4 },
  cell: {
    width: '14.2857%', aspectRatio: 1, padding: 3, position: 'relative',
    alignItems: 'center', justifyContent: 'center',
  },
  cellHas: { backgroundColor: C.soft, borderRadius: 8 },
  cellKept: { backgroundColor: C.dark, borderRadius: 8 },
  cover: { position: 'absolute', left: 3, right: 3, top: 3, bottom: 3, borderRadius: 6 },
  num: { fontSize: 11, color: C.ink2, zIndex: 2 },
  dot: { position: 'absolute', right: 6, bottom: 6, width: 5, height: 5, borderRadius: 3, backgroundColor: C.rust },
  dotPlain: { position: 'absolute', right: 6, bottom: 6, width: 4, height: 4, borderRadius: 2, backgroundColor: C.ink3 },
  aiTag: { fontSize: 11, color: C.ink3, marginTop: 16 },
  dayText: { fontSize: 15, lineHeight: 24, color: C.ink, marginTop: 8 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 16 },
  photo: { width: '31.5%', aspectRatio: 1, borderRadius: 8, overflow: 'hidden', backgroundColor: C.soft },
  photoImg: { width: '100%', height: '100%' },
  momentBox: { marginTop: 18, padding: 12, borderRadius: R.md, backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  momentTx: { fontSize: 13, lineHeight: 20, color: C.ink2, marginBottom: 4 },
  momentInput: { height: 42, borderBottomWidth: 1, borderBottomColor: C.line, fontSize: 14, color: C.ink },
  momentActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 18, paddingTop: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingTop: 22 },
  keptTag: { fontSize: 12, fontWeight: '600', color: C.rust },
  actLink: { fontSize: 12.5, color: C.ink2 },
  locked: { fontSize: 12.5, color: C.ink3 },
  originRow: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: C.line2 },
  originHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  originWho: { fontSize: 12, color: C.ink2, flex: 1 },
  originTime: { fontSize: 10.5, color: C.ink3 },
  originText: { fontSize: 14, lineHeight: 22, color: C.ink, marginTop: 5 },
  originImageWrap: { marginTop: 8, width: 180, height: 135, borderRadius: 10, overflow: 'hidden' },
  originImage: { width: '100%', height: '100%' },
  markBadge: {
    alignSelf: 'flex-start', marginTop: 2,
    paddingHorizontal: 6, paddingVertical: 2, borderRadius: 999, backgroundColor: C.rust,
  },
  markBadgeTx: { fontSize: 10, color: C.bg },
});
