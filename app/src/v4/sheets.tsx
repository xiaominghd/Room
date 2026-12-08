// 九个弹层，一次写全。内容、按钮、顺序都和 demo 一致。
import React, { useEffect, useRef, useState } from 'react';
import { Dimensions, Modal, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Btn, BtnRow, Sheet, SheetTitle, SheetTx } from './ui';
import { C, R } from './theme';
import { useNav } from './nav';
import { api } from './api';
import { MediaImage } from './media';

export function Sheets({ onLogout, me }: { onLogout: () => void; me: { id: string; name: string } | null }) {
  const nav = useNav();
  const s = nav.sheet;
  const [renameValue, setRenameValue] = useState('');
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameErr, setRenameErr] = useState('');
  const viewerRef = useRef<any>(null);
  const viewerWidth = Dimensions.get('window').width;

  useEffect(() => {
    if (s !== 'image-viewer') return;
    const t = setTimeout(() => {
      viewerRef.current?.scrollTo({ x: nav.viewerIndex * viewerWidth, animated: false });
    }, 0);
    return () => clearTimeout(t);
  }, [s, nav.viewerIndex, nav.viewerMediaIds, viewerWidth]);

  const action = nav.actionMessage;
  const canRecall = !!(
    action && me
    && String(action.senderId) === String(me.id)
    && action.kind !== 'card'
    && !action.recalledAt
    && action.createdAt
    && Number(action.id) > 0
    && Date.now() - new Date(action.createdAt).getTime() <= 120000
  );

  useEffect(() => {
    if (s !== 'rename') return;
    setRenameErr('');
    api.state().then((st) => setRenameValue(st.me.name)).catch(() => {});
  }, [s]);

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
              const key = nav.day || '';
              nav.close();
              if (!key) return;
              api.keep(key)
                .then(() => { nav.bump(); nav.say('留住了'); })
                .catch((e) => nav.say('没留住：' + (e && e.code ? e.code : '网络')));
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
              const key = nav.day || '';
              nav.close();
              if (!key) return;
              api.unkeep(key)
                .then(() => { nav.bump(); nav.say('取消了'); })
                .catch((e) => nav.say('取消失败：' + (e && e.code ? e.code : '网络')));
            }}
          />
        </BtnRow>
      </Sheet>

      <Sheet visible={s === 'delete-mark'} onClose={nav.close}>
        <SheetTitle>删掉这句？</SheetTitle>
        <BtnRow>
          <Btn label="取消" kind="ghost" onPress={nav.close} />
          <Btn
            label="删除"
            kind="rust"
            onPress={() => {
              const m = nav.actionMessage;
              nav.close();
              if (!m || !m.markId || !m.day) return nav.say('这条删不了');
              api.deleteMark(m.day, m.markId)
                .then(() => { nav.bump(); nav.say('删了'); })
                .catch((e) => nav.say('删除失败：' + (e && e.code ? e.code : '网络')));
            }}
          />
        </BtnRow>
      </Sheet>

      <Sheet visible={s === 'rename'} onClose={nav.close}>
        <SheetTitle>改名</SheetTitle>
        <TextInput
          value={renameValue}
          onChangeText={setRenameValue}
          placeholder="1–5 字"
          placeholderTextColor={C.ink3}
          maxLength={5}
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
        {renameErr ? <SheetTx>{renameErr}</SheetTx> : null}
        <BtnRow>
          <Btn label="取消" kind="ghost" onPress={nav.close} />
          <Btn
            label={renameBusy ? '保存中…' : '保存'}
            disabled={renameBusy}
            onPress={async () => {
              const v = renameValue.trim();
              if (!v) return setRenameErr('名字不能为空');
              setRenameBusy(true);
              setRenameErr('');
              try {
                await api.renameMe(v);
                nav.close();
                nav.bump();
                nav.say('名字改了');
              } catch (e: any) {
                setRenameErr(e?.code === 'bad_name' ? '名字 1–5 字' : '保存失败');
              } finally {
                setRenameBusy(false);
              }
            }}
          />
        </BtnRow>
      </Sheet>

      <Sheet visible={s === 'logout-confirm'} onClose={nav.close}>
        <SheetTitle>退出登录</SheetTitle>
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
        {action ? (
          <>
            {canRecall ? (
              <Pressable
                onPress={async () => {
                  nav.close();
                  try {
                    await api.recall(action.id);
                    nav.bump();
                    nav.say('撤回了');
                  } catch (e: any) {
                    nav.say(e?.code === 'cannot_recall' ? '超过 2 分钟，撤不回了' : '撤回失败');
                  }
                }}
                style={{ paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: C.line2 }}
              >
                <Text style={{ fontSize: 16, color: C.rust }}>撤回</Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={() => {
                nav.close();
                nav.setReplyTarget(action);
              }}
              style={{ paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: C.line2 }}
            >
              <Text style={{ fontSize: 16, color: C.ink }}>引用并回复</Text>
            </Pressable>
            <Pressable
              onPress={async () => {
                nav.close();
                if (!action.day) return nav.say('这条还不能标');
                try {
                  if (action.marked && action.markId) {
                    await api.deleteMark(action.day, action.markId);
                    nav.say('取消了特别记忆');
                  } else {
                    await api.addMark(action.day, action.id);
                    nav.say('记下了');
                  }
                  nav.bump();
                } catch (e: any) {
                  nav.say('没标上：' + (e && e.code ? e.code : '网络'));
                }
              }}
              style={{ paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: C.line2 }}
            >
              <Text style={{ fontSize: 16, color: C.ink }}>{action.marked ? '取消特别记忆' : '特别记忆'}</Text>
            </Pressable>
          </>
        ) : null}
        <Pressable onPress={nav.close} style={{ paddingVertical: 16, alignItems: 'center' }}>
          <Text style={{ fontSize: 16, color: C.ink2 }}>取消</Text>
        </Pressable>
      </Sheet>

      <Modal visible={s === 'image-viewer'} transparent animationType="fade" onRequestClose={nav.close}>
        <View style={{ flex: 1, backgroundColor: 'rgba(21,17,13,0.82)', alignItems: 'center', justifyContent: 'center' }}>
          {nav.viewerMediaIds.length ? (
            <ScrollView
              ref={viewerRef}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              style={{ width: viewerWidth, flexGrow: 0 }}
              contentOffset={{ x: nav.viewerIndex * viewerWidth, y: 0 }}
              onMomentumScrollEnd={(e) => {
                const next = Math.round(e.nativeEvent.contentOffset.x / viewerWidth);
                if (next !== nav.viewerIndex) nav.setViewerIndex(next);
              }}
            >
              {nav.viewerMediaIds.map((id) => (
                <View key={id} style={{ width: viewerWidth, height: '70%', alignItems: 'center', justifyContent: 'center' }}>
                  <MediaImage mediaId={id} full style={{ width: '88%', height: '100%', borderRadius: 16 }} />
                </View>
              ))}
            </ScrollView>
          ) : (
            <View style={{ width: '88%', height: '62%', borderRadius: 16, backgroundColor: C.soft }} />
          )}
          <Text style={{ marginTop: 16, fontSize: 12, color: 'rgba(251,248,243,0.75)' }}>
            {nav.viewerIndex + 1} / {nav.viewerMediaIds.length || 0}
          </Text>
          <Pressable
            onPress={() => {
              const d = nav.day;
              nav.close();
              if (!d) return nav.say('没有选中日期');
              api.keep(d)
                .then(() => { nav.bump(); nav.say('留住了'); })
                .catch((e) => nav.say('没留住：' + (e && e.code ? e.code : '网络')));
            }}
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
        <BtnRow>
          <Btn label="返回" kind="ghost" onPress={nav.close} />
        </BtnRow>
      </Sheet>
    </>
  );
}
