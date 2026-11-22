import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Btn, CardList, Note, Page, TopBar } from '../ui';
import { C, R } from '../theme';
import { useNav } from '../nav';
import { DAYS, Day, THEM } from '../data';

/* ---------------- 相册 ---------------- */

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
const MONTHS = [
  { label: '2025 年 10 月', first: 3, days: 31 }, // 10-01 是周三
  { label: '2025 年 9 月', first: 1, days: 30 },
];

const dayOf = (key: string): Day | undefined => DAYS.find((d) => d.key === key);

export function Album() {
  const nav = useNav();
  const [mi, setMi] = useState(0);
  const m = MONTHS[mi];

  const cells: (number | null)[] = [];
  for (let i = 0; i < m.first - 1; i += 1) cells.push(null);
  for (let d = 1; d <= m.days; d += 1) cells.push(d);

  const keyOf = (n: number) => {
    const mm = mi === 0 ? '10' : '09';
    return `2025-${mm}-${String(n).padStart(2, '0')}`;
  };

  return (
    <Page>
      <TopBar title="相册" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
        <View style={st.head}>
          <Pressable onPress={() => setMi(Math.max(0, mi - 1))} hitSlop={10}>
            <Text style={st.monthNav}>‹</Text>
          </Pressable>
          <Text style={st.month}>{m.label}</Text>
          <Pressable onPress={() => setMi(Math.min(MONTHS.length - 1, mi + 1))} hitSlop={10}>
            <Text style={st.monthNav}>›</Text>
          </Pressable>
        </View>

        <View style={st.week}>
          {WEEK.map((w) => (
            <Text key={w} style={st.weekTx}>
              {w}
            </Text>
          ))}
        </View>

        <View style={st.grid}>
          {cells.map((n, i) => {
            if (n === null) return <View key={i} style={st.cell} />;
            const d = dayOf(keyOf(n));
            const kept = !!d && (d.keeps.me || d.keeps.them);
            return (
              <Pressable
                key={i}
                style={[st.cell, d ? (kept ? st.cellKept : st.cellHas) : null]}
                disabled={!d}
                onPress={() => d && nav.go('day-card', d.key)}
              >
                <Text style={[st.num, d && kept && { color: C.bg }]}>{n}</Text>
                {d && kept ? <View style={st.dot} /> : null}
                {d && !kept ? <View style={st.dotPlain} /> : null}
              </Pressable>
            );
          })}
        </View>

        {DAYS.length === 0 ? <Note center>这个月还没有</Note> : null}
      </ScrollView>
    </Page>
  );
}

/* ---------------- 某一天 ---------------- */

export function DayCard() {
  const nav = useNav();
  const day = dayOf(nav.day || '2025-10-16') || DAYS[0];
  const kept = day.keeps.me || day.keeps.them;
  const canKeep = day.age >= 1 && day.age < 21;
  const canUnkeep = canKeep && day.keeps.me;

  return (
    <Page>
      <TopBar title={day.date} onBack={nav.back} />
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}>
        <Text style={st.aiTag}>AI 整理</Text>
        <Text style={st.dayText}>{day.card?.my}</Text>

        {day.photos ? (
          <View style={st.photos}>
            {Array.from({ length: day.photos }).map((_, i) => (
              <View key={i} style={st.photo} onTouchEnd={() => nav.open('image-viewer')} />
            ))}
          </View>
        ) : null}

        <View style={st.divider} />

        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Text style={st.secTitle}>此刻</Text>
          <Pressable onPress={() => nav.say('写一句还没接')} hitSlop={8}>
            <Text style={st.smallLink}>写一句</Text>
          </Pressable>
        </View>
        {day.moment?.me ? <Text style={st.momentTx}>小满：{day.moment.me}</Text> : null}
        {day.moment?.them ? <Text style={st.momentTx}>{THEM.name}：{day.moment.them}</Text> : null}

        {day.marks && day.marks.length ? (
          <>
            <View style={st.divider} />
            <Text style={st.secTitle}>特别记忆</Text>
            {day.marks.map((mk, i) => (
              <View key={i} style={st.mark}>
                <Text style={st.markTx}>{mk}</Text>
                <Pressable onPress={() => nav.open('delete-mark')} hitSlop={8}>
                  <Text style={st.smallLink}>删</Text>
                </Pressable>
              </View>
            ))}
          </>
        ) : null}

        <View style={[st.divider, { marginTop: 24 }]} />
        <View style={st.actions}>
          {kept ? <Text style={st.keptTag}>留过</Text> : null}
          {!canKeep ? (
            <Text style={st.locked}>{day.age >= 21 ? '已经定型，不能留了' : '第 1 天起才能留'}</Text>
          ) : canUnkeep ? (
            <Pressable onPress={() => nav.open('unkeep-day')} hitSlop={8}>
              <Text style={st.actLink}>取消留这一天</Text>
            </Pressable>
          ) : (
            <Pressable onPress={() => nav.open('keep-day')} hitSlop={8}>
              <Text style={st.actLink}>留这一天</Text>
            </Pressable>
          )}
          {kept ? (
            <Pressable onPress={() => nav.go('day-originals', day.key)} hitSlop={8}>
              <Text style={st.actLink}>看那天的原文</Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </Page>
  );
}

/* ---------------- 那天的原文 ---------------- */

export function DayOriginals() {
  const nav = useNav();
  const day = dayOf(nav.day || '2025-10-16') || DAYS[0];
  const items = day.originals || [];

  return (
    <Page>
      <TopBar title={day.date} onBack={nav.back} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {items.length === 0 ? (
          <Text style={st.emptyTx}>这一天的原文只在这里</Text>
        ) : (
          items.map((m) => {
            const mine = m.from === 'me';
            return (
              <View key={m.id} style={{ marginVertical: 5, alignItems: mine ? 'flex-end' : 'flex-start' }}>
                <View
                  style={[
                    st.bubble,
                    mine ? st.bubbleMine : st.bubbleTheirs,
                    mine ? { borderBottomRightRadius: 6 } : { borderBottomLeftRadius: 6 },
                  ]}
                >
                  {m.kind === 'voice' ? (
                    <Text style={[st.bubbleTx, mine && { color: C.bg }]}>▶ {m.dur}</Text>
                  ) : m.kind === 'image' ? (
                    <View style={st.imgBox}>
                      <Text style={st.imgPlace}>{m.place || ''}</Text>
                    </View>
                  ) : (
                    <Text style={[st.bubbleTx, mine && { color: C.bg }]}>{m.body}</Text>
                  )}
                </View>
                <Text style={st.time}>{m.time}</Text>
              </View>
            );
          })
        )}
      </ScrollView>
    </Page>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18, paddingTop: 2, paddingBottom: 14 },
  month: { fontSize: 15, fontWeight: '600', color: C.ink },
  monthNav: { fontSize: 18, color: C.ink3 },
  week: { flexDirection: 'row', paddingHorizontal: 16, paddingBottom: 6 },
  weekTx: { flex: 1, textAlign: 'center', fontSize: 10.5, color: C.ink3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 14, gap: 4 },
  cell: {
    width: `${(100 - 0) / 7}%`,
    aspectRatio: 1,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  cellHas: { backgroundColor: C.soft2 },
  cellKept: { backgroundColor: C.soft },
  num: { fontSize: 10, color: C.ink3, position: 'absolute', left: 5, top: 3 },
  dot: {
    position: 'absolute',
    right: 4,
    bottom: 4,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: C.rust,
    borderWidth: 2,
    borderColor: C.bg,
  },
  dotPlain: { width: 6, height: 6, borderRadius: 3, backgroundColor: C.ink3 },
  aiTag: {
    alignSelf: 'flex-start',
    marginTop: 6,
    marginBottom: 10,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: C.rustSoft,
    color: C.rust,
    fontSize: 10,
  },
  dayText: { fontSize: 15, lineHeight: 28, color: C.ink },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 14 },
  photo: { width: '31.5%', aspectRatio: 1, borderRadius: 12, backgroundColor: C.soft },
  divider: { height: 1, backgroundColor: C.line2, marginVertical: 18 },
  secTitle: { fontSize: 12, fontWeight: '600', color: C.ink2, marginBottom: 8 },
  smallLink: { fontSize: 11, color: C.ink3 },
  momentTx: { fontSize: 14, lineHeight: 26, color: C.ink },
  mark: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.card,
    borderWidth: 1,
    borderColor: C.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  markTx: { fontSize: 13, color: C.ink, flex: 1, marginRight: 10 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingTop: 16 },
  keptTag: { fontSize: 12, fontWeight: '600', color: C.rust },
  actLink: { fontSize: 12.5, color: C.ink2 },
  locked: { fontSize: 12.5, color: C.ink3 },
  emptyTx: { textAlign: 'center', marginTop: 60, fontSize: 13, color: C.ink3 },
  bubble: { maxWidth: '80%', paddingHorizontal: 14, paddingVertical: 11, borderRadius: 18 },
  bubbleMine: { backgroundColor: C.dark },
  bubbleTheirs: { backgroundColor: C.card, borderWidth: 1, borderColor: C.line },
  bubbleTx: { fontSize: 14.5, lineHeight: 23, color: C.ink },
  imgBox: { width: 196, height: 146, borderRadius: 10, backgroundColor: C.soft, justifyContent: 'flex-end' },
  imgPlace: { padding: 8, fontSize: 10, color: C.ink2 },
  time: { marginTop: 4, paddingHorizontal: 4, fontSize: 10.5, color: C.ink3 },
});
