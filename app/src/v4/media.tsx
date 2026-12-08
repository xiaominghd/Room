import React, { useEffect, useState } from 'react';
import { Image, Platform, StyleProp, StyleSheet, Text, View } from 'react-native';
import * as FS from 'expo-file-system/legacy';
import { C } from './theme';
import { getBase, getToken } from './api';

/**
 * 带 token 的媒体图。直接给 Image 加 headers 在部分安卓机上会静默 401，
 * 所以先下载到本地缓存再渲染。
 */
export function MediaImage({
  mediaId,
  style,
  fallbackText = '图片加载失败',
  full = false,
}: {
  mediaId: string;
  style?: StyleProp<any>;
  fallbackText?: string;
  full?: boolean;
}) {
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let alive = true;
    setUri(null);
    setFailed(false);
    const dest = `${FS.cacheDirectory}room-media-${mediaId}${full ? '-full' : '-thumb'}.jpg`;
    (async () => {
      try {
        const info = await FS.getInfoAsync(dest);
        if (!info.exists) {
          await FS.downloadAsync(`${getBase()}/v1/media/${mediaId}${full ? '' : '?thumb=1'}`, dest, {
            headers: getToken() ? { authorization: `Bearer ${getToken()}` } : {},
          });
        }
        if (alive) setUri(dest);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [mediaId, full]);

  if (Platform.OS === 'web') {
    const query = `${full ? '' : 'thumb=1&'}token=${encodeURIComponent(getToken())}`;
    return <Image source={{ uri: `${getBase()}/v1/media/${mediaId}?${query}` }} style={style} />;
  }

  if (failed) {
    return (
      <View style={[style, st.fallback]}>
        <Text style={st.fallbackTx}>{fallbackText}</Text>
      </View>
    );
  }
  if (!uri) {
    return (
      <View style={[style, st.fallback]}>
        <Text style={st.fallbackTx}>图片加载中…</Text>
      </View>
    );
  }
  return <Image source={{ uri }} style={style} />;
}

const st = StyleSheet.create({
  fallback: { backgroundColor: C.soft, alignItems: 'center', justifyContent: 'center' },
  fallbackTx: { fontSize: 11, color: C.ink3 },
});
