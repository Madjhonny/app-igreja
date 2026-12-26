import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';

export default function DownloadAndroid() {
  const [apk, setApk] = useState('');

  useEffect(() => {
    if (/iPhone|iPad|iPod/i.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return;
    const controller = new AbortController();
    void fetch('/downloads/android.json', {
      credentials: 'omit', cache: 'no-store', signal: controller.signal,
    }).then(async res => {
      if (!res.ok) return;
      const { version } = await res.json();
      if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version)) {
        setApk(`https://github.com/Madjhonny/app-igreja/releases/download/v${version}/agenda-adp.apk`);
      }
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  if (!apk) return null;
  return (
    <a href={apk} download="agenda-adp.apk" style={{
      display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
      minHeight: 48, marginTop: 12, color: '#2A4B4C', fontWeight: 600,
      fontSize: 15, fontFamily: 'system-ui, sans-serif', textUnderlineOffset: 3,
    }}>
      <Ionicons name="download-outline" size={20} color="#2A4B4C" />
      Baixar o app para Android
    </a>
  );
}
