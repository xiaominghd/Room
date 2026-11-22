// 设计组件：只放「形状」，不放业务。
// 数值全部来自 demo/styles.css，和网页版一致。
import React, { useEffect, useRef, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TextInputProps,
  View,
  ViewStyle,
  Platform,
  StatusBar,
  Keyboard,
  Dimensions,
} from 'react-native';
import { C, R, S } from './theme';

// 安卓的 SafeAreaView 不躲状态栏，自己算一个；否则顶部返回键被状态栏盖住，点不到
export const TOP_INSET = Platform.OS === 'android' ? StatusBar.currentHeight ?? 24 : 44;

/* ---------------- 页面骨架 ---------------- */

export function Page({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[st.page, { paddingTop: TOP_INSET }, style]}>{children}</View>;
}

export function TopBar({
  title,
  onBack,
  right,
}: {
  title: string;
  onBack?: () => void;
  right?: React.ReactNode;
}) {
  return (
    <View style={st.topbar}>
      <Pressable onPress={onBack} hitSlop={12} style={st.topBtn}>
        {onBack ? <Text style={st.back}>‹</Text> : null}
      </Pressable>
      <Text style={st.topTitle} numberOfLines={1}>
        {title}
      </Text>
      <View style={st.topBtn}>{right}</View>
    </View>
  );
}

// 键盘遮挡：安卓有的机型是 adjustResize（窗口自己变矮），有的是 adjustPan（不变矮）。
// 这里只补「窗口没变矮」的那部分，两种情况都不会多推一截。
export function useKeyboardPad() {
  const [pad, setPad] = useState(0);
  const base = useRef(Dimensions.get('window').height);
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', (e) => {
      const kb = e.endCoordinates.height;
      const win = Dimensions.get('window').height;
      // 窗口被压缩了多少（resize 模式会压缩，pan 模式不变）
      const shrunk = Math.max(0, base.current - win);
      // 压缩够了就不用补；没压缩才自己补一个键盘高度
      setPad(shrunk > kb * 0.6 ? 0 : kb);
    });
    const hide = Keyboard.addListener('keyboardDidHide', () => setPad(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return pad;
}

export function Pad({ children, gap = 0, style }: { children: React.ReactNode; gap?: number; style?: ViewStyle }) {
  return <View style={[{ paddingHorizontal: S.page, paddingTop: 8, gap }, style]}>{children}</View>;
}

/* ---------------- 文字 ---------------- */

export const Title = ({ children }: { children: React.ReactNode }) => <Text style={st.title}>{children}</Text>;
export const Sub = ({ children }: { children: React.ReactNode }) => <Text style={st.sub}>{children}</Text>;
export const Note = ({ children, center }: { children: React.ReactNode; center?: boolean }) => (
  <Text style={[st.note, center && { textAlign: 'center' }]}>{children}</Text>
);
export const GroupLabel = ({ children }: { children: React.ReactNode }) => (
  <Text style={st.group}>{children}</Text>
);
export const Muted = ({ children }: { children: React.ReactNode }) => <Text style={st.muted}>{children}</Text>;

/* ---------------- 按钮 ---------------- */

type BtnKind = 'primary' | 'ghost' | 'dark' | 'rust' | 'link';

export function Btn({
  label,
  onPress,
  kind = 'primary',
  wide,
  disabled,
}: {
  label: string;
  onPress?: () => void;
  kind?: BtnKind;
  wide?: boolean;
  disabled?: boolean;
}) {
  if (kind === 'link') {
    return (
      <Pressable onPress={onPress} hitSlop={8}>
        <Text style={st.link}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[
        st.btn,
        kind === 'primary' && { backgroundColor: C.dark },
        kind === 'ghost' && { backgroundColor: 'transparent', borderWidth: 1, borderColor: C.line },
        kind === 'dark' && { backgroundColor: C.dark },
        kind === 'rust' && { backgroundColor: C.rust },
        wide && { alignSelf: 'stretch' },
        disabled && { opacity: 0.5 },
      ]}
    >
      <Text style={[st.btnTx, kind === 'ghost' && { color: C.ink }]}>{label}</Text>
    </Pressable>
  );
}

export function BtnRow({ children }: { children: React.ReactNode }) {
  return <View style={st.btnRow}>{children}</View>;
}

/* ---------------- 输入 ---------------- */

export function Field(props: TextInputProps) {
  return (
    <TextInput
      placeholderTextColor={C.ink3}
      {...props}
      style={[st.field, props.multiline && { minHeight: 76, paddingTop: 12 }, props.style]}
    />
  );
}

/* ---------------- 列表 ---------------- */

export function CardList({ children }: { children: React.ReactNode }) {
  return <View style={st.cardList}>{children}</View>;
}

export function Row({
  label,
  value,
  onPress,
  danger,
  last,
}: {
  label: string;
  value?: string;
  onPress?: () => void;
  danger?: boolean;
  last?: boolean;
}) {
  return (
    <Pressable onPress={onPress} disabled={!onPress} style={[st.row, !last && st.rowLine]}>
      <Text style={[st.rowLabel, danger && { color: C.rust }]}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {value ? <Text style={st.rowVal}>{value}</Text> : null}
        {onPress ? <Text style={st.chev}>›</Text> : null}
      </View>
    </Pressable>
  );
}

export function Chip({ label, on, onPress }: { label: string; on?: boolean; onPress?: () => void }) {
  return (
    <Pressable onPress={onPress} style={[st.chip, on && st.chipOn]}>
      <Text style={[st.chipTx, on && st.chipTxOn]}>{label}</Text>
    </Pressable>
  );
}

/* ---------------- 弹层 ---------------- */

export function Sheet({
  visible,
  onClose,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={st.backdrop} onPress={onClose}>
        <Pressable style={st.sheet} onPress={() => {}}>
          <ScrollView bounces={false} contentContainerStyle={{ gap: 0 }}>
            {children}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function SheetTitle({ children }: { children: React.ReactNode }) {
  return <Text style={st.sheetTitle}>{children}</Text>;
}

export function SheetTx({ children }: { children: React.ReactNode }) {
  return <Text style={st.sheetTx}>{children}</Text>;
}

/* ---------------- 跑马灯提示 ---------------- */

export function Toast({ text }: { text: string }) {
  if (!text) return null;
  return (
    <View style={st.toast} pointerEvents="none">
      <Text style={st.toastTx}>{text}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  page: { flex: 1, backgroundColor: C.bg },
  topbar: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  topBtn: { width: 44, alignItems: 'center', justifyContent: 'center' },
  back: { fontSize: 30, lineHeight: 32, color: C.ink, marginTop: -4 },
  topTitle: { flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '600', color: C.ink },
  title: { fontSize: 26, fontWeight: '600', color: C.ink, letterSpacing: 0.5 },
  sub: { marginTop: 6, fontSize: 14, color: C.ink2 },
  note: { fontSize: 11.5, lineHeight: 20, color: C.ink3, marginTop: 14 },
  group: { marginTop: 22, marginBottom: 8, fontSize: 10.5, color: C.ink3, letterSpacing: 1.05 },
  muted: { marginTop: 18, fontSize: 12, color: C.ink3 },
  btn: {
    height: 48,
    borderRadius: R.pill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
    flexGrow: 1,
  },
  btnTx: { color: C.bg, fontSize: 15, fontWeight: '600' },
  btnRow: { flexDirection: 'row', gap: 10 },
  link: { color: C.ink2, fontSize: 14 },
  field: {
    height: 50,
    borderRadius: R.md,
    backgroundColor: C.soft,
    paddingHorizontal: 14,
    fontSize: 16,
    color: C.ink,
    marginTop: 10,
    textAlignVertical: 'top',
  },
  cardList: {
    backgroundColor: C.card,
    borderRadius: R.lg,
    borderWidth: 1,
    borderColor: C.line2,
    overflow: 'hidden',
  },
  row: {
    minHeight: 52,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  rowLine: { borderBottomWidth: 1, borderBottomColor: C.line2 },
  rowLabel: { fontSize: 14.5, color: C.ink },
  rowVal: { fontSize: 13, color: C.ink2, marginRight: 4 },
  chev: { fontSize: 18, color: C.ink3, marginLeft: 2 },
  chip: {
    paddingHorizontal: 14,
    height: 32,
    borderRadius: R.pill,
    borderWidth: 1,
    borderColor: C.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: C.ink, borderColor: C.ink },
  chipTx: { fontSize: 13, color: C.ink2 },
  chipTxOn: { color: C.white },
  backdrop: { flex: 1, backgroundColor: 'rgba(21,17,13,0.42)', justifyContent: 'center', alignItems: 'center' },
  sheet: {
    width: '84%',
    backgroundColor: C.card,
    borderRadius: 22,
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 18,
    shadowColor: '#000',
    shadowOpacity: 0.16,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
    elevation: 8,
  },
  sheetTitle: { fontSize: 17, fontWeight: '600', color: C.ink, marginBottom: 14 },
  sheetTx: { fontSize: 14, lineHeight: 21, color: C.ink, marginBottom: 18 },
  toast: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: 96,
    backgroundColor: 'rgba(46,41,33,0.92)',
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  toastTx: { color: C.white, fontSize: 13, textAlign: 'center' },
});
