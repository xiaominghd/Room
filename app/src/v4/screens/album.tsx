import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Btn, CardList, GroupLabel, Note, Pad, Page, Sub, Title, TopBar } from '../ui';
import { C, R } from '../theme';
import { useNav } from '../nav';
import { DAYS, Day, ME, THEM } from '../data';

/* ---------------- 相册 ---------------- */

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

// 2025 年 10 月：1 号是周三 → 前面空 2 格
const DAY_NUMS = Array.from({ length: 35 }, (_, i) => i - 1);

export function Album() {
  const nav = useNav();
  const [month] = useState('2025 年 10 月');
  const byNum: Record<number, Day> = { 17: DAYS[0], 16: DAYS[1], 15: DAYS[2] };

  return (
    <Page>
      <TopBar title="相册" onBack={nav.back} />
      <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
        <View style={st.head}>
          <Text style={st.monthNav}>‹</Text>
          <Text style={st.month}>{month}</Text>
          <Text style={st.monthNav}>›</Text>
        </View>
        <View style={st.week}>
          {WEEK.map((w) => (
            <Text key={w} style={st.weekTx}>
              {w}
            </Text>
          ))}
        </View>
        <View style={st.grid}>
          {DAY_NUMS.map((n, i) => {
            const d = byNum[n];
            const show = n >= 1 && n <= 31;
            return (
              <Pressable
                key={i}
                style={st.cell}
                disabled={!d}
                onPress={() => d && nav.go(d.age === 0 ? 'day-originals' : 'day-card')}
              >
                {show ? (
                  <>
                    <Text style={[st.num, d && { color: C.ink }]}>{n}</Text>
                    {d ? <View style={[st.dot, d.kept && st.dotKept]} /> : null}
                  </>
                ) : null}
              </Pressable>
            );
          })}
        </View>
        <Pad>
          <Note>实心点是留过的日子；空心点是记着、没有留。</Note>
        </Pad>
      </ScrollView>
    </Page>
  );
}

/* ---------------- 一天的日记 ---------------- */

export function DayCard() {
  const nav = useNav();
  const day = DAYS.find((d) => d.age > 0) || DAYS[1];
  return (
    <Page>
      <TopBar title={day.date} onBack={nav.back} />
      <ScrollView contentContainerStyle={{ padding: 18, paddingBottom: 40 }}>
        <Title>{day.date}</Title>
        <Sub>第 {day.age} 天{day.kept ? ' · 留过' : ''}</Sub>

        <View style={st.card}>
          <Text style={st.cardWho}>你</Text>
          <Text style={st.cardTx}>{day.card?.my}</Text>
        </View>
        <View style={[st.card, { backgroundColor: C.soft }]}>
          <Text style={st.cardWho}>{THEM.name}</Text>
          <Text style={st.cardTx}>{day.card?.theirs}</Text>
        </View>

        {day.moment ? (
          <View style={{ marginTop: 18 }}>
            <GroupLabel>那一刻</GroupLabel>
            <CardList>
              {day.moment.me ? <View style={st.momentRow}><Text style={st.who}>你</Text><Text style={st.momentTx}>{day.moment.me}</Text></View> : null}
              {day.moment.them ? <View style={st.momentRow}><Text style={st.who}>{THEM.name}</Text><Text style={st.momentTx}>{day.moment.them}</Text></View> : null}
            </CardList>
          </View>
        ) : null}

        <View style={{ marginTop: 20, flexDirection: 'row', gap: 10 }}>
          <Btn label="看那天的原文" kind="ghost" onPress={() => nav.go('day-originals')} />
          <Btn
            label={day.kept ? '取消留这一天' : '留这一天'}
            onPress={() => nav.open(day.kept ? 'unkeep-day' : 'keep-day')}
          />
        </View>
      </ScrollView>
    </Page>
  );
}

/* ---------------- 某天的原文 ---------------- */

export function DayOriginals() {
  const nav = useNav();
  const day = DAYS[1];
  return (
    <Page>
      <TopBar title={day.date} onBack={nav.back} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
        {(day.originals || []).map((m) => {
          const mine = m.from === 'me';
          return (
            <View key={m.id} style={{ marginVertical: 5, alignItems: mine ? 'flex-end' : 'flex-start' }}>
              <View style={[st.bubble, mine ? { backgroundColor: C.dark } : { backgroundColor: C.card, borderWidth: 1, borderColor: C.line }]}>
                <Text style={{ fontSize: 15, lineHeight: 22, color: mine ? C.white : C.ink }}>
                  {m.kind === 'voice' ? m.dur : m.body}
                </Text>
              </View>
              <Text style={st.meta}>{m.time}</Text>
            </View>
          );
        })}
        <Note>第 21 天之后，这里就没有了。</Note>
      </ScrollView>
    </Page>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 24, paddingVertical: 12 },
  month: { fontSize: 15, color: C.ink },
  monthNav: { fontSize: 18, color: C.ink3 },
  week: { flexDirection: 'row', paddingHorizontal: 16, marginTop: 4 },
  weekTx: { flex: 1, textAlign: 'center', fontSize: 11, color: C.ink3 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, marginTop: 6 },
  cell: { width: `${100 / 7}%`, height: 46, alignItems: 'center', justifyContent: 'center' },
  num: { fontSize: 14, color: C.ink3 },
  dot: { width: 5, height: 5, borderRadius: 3, borderWidth: 1, borderColor: C.ink3, marginTop: 4 },
  dotKept: { backgroundColor: C.rust, borderColor: C.rust },
  card: { marginTop: 14, padding: 16, borderRadius: R.md, backgroundColor: C.card, borderWidth: 1, borderColor: C.line2 },
  cardWho: { fontSize: 11, color: C.rust, letterSpacing: 1, marginBottom: 8 },
  cardTx: { fontSize: 15, lineHeight: 24, color: C.ink },
  momentRow: { flexDirection: 'row', paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  who: { width: 36, fontSize: 12, color: C.ink3 },
  momentTx: { flex: 1, fontSize: 14, color: C.ink },
  bubble: { maxWidth: '78%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: R.lg },
  meta: { marginTop: 3, fontSize: 10, color: C.ink3 },
});
