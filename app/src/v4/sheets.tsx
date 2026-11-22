// 九个弹层，一次写全。内容、按钮、顺序都和 demo 一致。
import React from 'react';
import { Modal, Pressable, Text, TextInput, View } from 'react-native';
import { Btn, BtnRow, Sheet, SheetTitle, SheetTx } from './ui';
import { C, R } from './theme';
import { useNav } from './nav';
import { DAYS } from './data';
import { api } from './api';

export function Sheets({ onLogout }: { onLogout: () => void }) {
  const nav = useNav();
  const s = nav.sheet;

  return (
    <>
      <Sheet visible={s === 'keep-day'} onClose={nav.close}>
        <SheetTitle>留这一天</SheetTitle>
        <BtnRow>
          <Btn label="再想想" kind="ghost" onPress={nav.close} />
          <Btn
            label="留"
            kind="rust"
            onPress={() => {
              const key = nav.day || '2025-10-16';
              nav.close();
              api.keep(key).then(() => {
                const d = DAYS.find((x) => x.key === key);
                if (d) d.keeps.me = true;
              }).catch(() => {});
              nav.say('留住了');
            }}
          />
        </BtnRow>
      </Sheet>

      <Sheet visible={s === 'unkeep-day'} onClose={nav.close}>
        <SheetTitle>取消留这一天</SheetTitle>
        <BtnRow>
          <Btn label="再想想" kind="ghost" onPress={nav.close} />
          <Btn
            label="取消留"
            kind="rust"
            onPress={() => {
              const key = nav.day || '2025-10-16';
              nav.close();
              const d = DAYS.find((x) => x.key === key);
              api.unkeep(key).then(() => { if (d) d.keeps.me = false; }).catch(() => {});
              nav.say(d && d.keeps.them ? '你取消了，对方还留着' : '取消了');
            }}
          />
        </BtnRow>
      </Sheet>

      <Sheet visible={s === 'delete-mark'} onClose={nav.close}>
        <SheetTitle>删掉这句？</SheetTitle>
        <SheetTx>只删你自己标的这条。</SheetTx>
        <BtnRow>
          <Btn label="取消" kind="ghost" onPress={nav.close} />
          <Btn
            label="删除"
            kind="rust"
            onPress={() => {
              nav.close();
              nav.say('删了');
            }}
          />
        </BtnRow>
      </Sheet>

      <Sheet visible={s === 'rename'} onClose={nav.close}>
        <SheetTitle>改名</SheetTitle>
        <TextInput
          defaultValue="小满"
          placeholder="1–12 字"
          placeholderTextColor={C.ink3}
          maxLength={12}
          style={{
            height: 48,
            borderWidth: 1,
            borderColor: C.line,
            borderRadius: R.md,
            paddingHorizontal: 14,
            fontSize: 16,
            color: C.ink,
            marginTop: 6,
            backgroundColor: C.card,
          }}
        />
        <BtnRow>
          <Btn label="取消" kind="ghost" onPress={nav.close} />
          <Btn
            label="保存"
            onPress={() => {
              nav.close();
              nav.say('保存了');
            }}
          />
        </BtnRow>
      </Sheet>

      <Sheet visible={s === 'logout-confirm'} onClose={nav.close}>
        <SheetTitle>退出登录</SheetTitle>
        <SheetTx>重新登录会回到这间房。</SheetTx>
        <BtnRow>
          <Btn label="取消" kind="ghost" onPress={nav.close} />
          <Btn
            label="退出"
            kind="dark"
            onPress={() => {
              nav.close();
              onLogout();
            }}
          />
        </BtnRow>
      </Sheet>

      <Sheet visible={s === 'notify-ask'} onClose={nav.close}>
        <SheetTitle>开通知？</SheetTitle>
        <SheetTx>有人说话时，告诉你。别的不会推。</SheetTx>
        <BtnRow>
          <Btn label="先不用" kind="ghost" onPress={nav.close} />
          <Btn
            label="允许"
            kind="dark"
            onPress={() => {
              nav.close();
              nav.say('已开');
            }}
          />
        </BtnRow>
      </Sheet>

      <Sheet visible={s === 'actions'} onClose={nav.close}>
        {['引用并回复', '特别记忆'].map((t) => (
          <Pressable
            key={t}
            onPress={() => {
              nav.close();
              nav.say('这一版还没接');
            }}
            style={{ paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: C.line2 }}
          >
            <Text style={{ fontSize: 16, color: C.ink }}>{t}</Text>
          </Pressable>
        ))}
        <Pressable onPress={nav.close} style={{ paddingVertical: 16, alignItems: 'center' }}>
          <Text style={{ fontSize: 16, color: C.ink2 }}>取消</Text>
        </Pressable>
      </Sheet>

      <Modal visible={s === 'image-viewer'} transparent animationType="fade" onRequestClose={nav.close}>
        <View style={{ flex: 1, backgroundColor: 'rgba(21,17,13,0.82)', alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ width: '88%', height: '62%', borderRadius: 16, backgroundColor: C.soft }} />
          <Text style={{ marginTop: 16, fontSize: 12, color: 'rgba(251,248,243,0.75)' }}>10 月 16 日 · 6 张照片</Text>
          <Pressable
            onPress={() => nav.say('留住了')}
            style={{ marginTop: 18, paddingHorizontal: 20, paddingVertical: 9, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(251,248,243,0.5)' }}
          >
            <Text style={{ color: C.bg, fontSize: 14 }}>留</Text>
          </Pressable>
          <Pressable onPress={nav.close} style={{ position: 'absolute', top: 54, right: 22 }} hitSlop={12}>
            <Text style={{ color: C.bg, fontSize: 30, lineHeight: 32 }}>×</Text>
          </Pressable>
        </View>
      </Modal>

      <Sheet visible={s === 'leave-room'} onClose={nav.close}>
        <SheetTitle>离开</SheetTitle>
        <SheetTx>功能待开发</SheetTx>
        <BtnRow>
          <Btn label="返回" kind="ghost" onPress={nav.close} />
        </BtnRow>
      </Sheet>
    </>
  );
}
