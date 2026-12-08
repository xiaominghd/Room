import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Ionicons } from '@expo/vector-icons';
import * as FS from 'expo-file-system/legacy';
import { C } from './theme';
import { getBase, getToken } from './api';

/** 聊天里的语音条：先按 token 下载到缓存，再播放 */
export function VoiceBubble({
  mediaId,
  voiceSec,
  mine,
}: {
  mediaId?: string | null;
  voiceSec?: number | null;
  mine?: boolean;
}) {
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const [loading, setLoading] = useState(false);
  const uriRef = useRef<string | null>(null);
  const sec = voiceSec || 0;

  useEffect(() => {
    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    return () => {
      try { player.pause(); } catch {}
    };
  }, [player]);

  const toggle = async () => {
    if (!mediaId || loading) return;
    try {
      if (!uriRef.current) {
        setLoading(true);
        const dest = `${FS.cacheDirectory}room-voice-${mediaId}.m4a`;
        const info = await FS.getInfoAsync(dest);
        if (!info.exists) {
          await FS.downloadAsync(`${getBase()}/v1/media/${mediaId}`, dest, {
            headers: getToken() ? { authorization: `Bearer ${getToken()}` } : {},
          });
        }
        uriRef.current = dest;
        player.replace({ uri: dest });
      }
      if (status.didJustFinish) {
        await player.seekTo(0);
        player.play();
      } else if (status.playing) {
        player.pause();
      } else {
        player.play();
      }
    } catch {
      // 下载/播放失败就保持原样
    } finally {
      setLoading(false);
    }
  };

  return (
    <Pressable onPress={toggle} style={st.row} accessibilityLabel="播放语音">
      <View style={[st.play, mine ? st.playMine : st.playTheirs]}>
        <Ionicons name={status.playing ? 'pause' : 'play'} size={15} color={mine ? C.dark : C.bg} />
      </View>
      <View style={[st.wave, { backgroundColor: mine ? C.dark : C.soft }]}>
        <Text style={[st.sec, { color: mine ? C.bg : C.ink2 }]}>
          {loading ? '…' : sec ? `${sec}s` : '语音'}
        </Text>
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minWidth: 110 },
  play: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  playMine: { backgroundColor: C.bg },
  playTheirs: { backgroundColor: C.dark },
  wave: { flex: 1, minWidth: 70, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  sec: { fontSize: 11, fontWeight: '600' },
});
