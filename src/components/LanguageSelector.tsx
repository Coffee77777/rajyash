'use client';
import { useLang } from '../contexts/LanguageContext';
import type { Lang } from '../lib/translations';

const LANGS: { code: Lang; label: string }[] = [
  { code: 'en', label: 'EN' },
  { code: 'gu', label: 'ગુ' },
  { code: 'hi', label: 'हि' },
];

export default function LanguageSelector({ light = false }: { light?: boolean }) {
  const { lang, setLang } = useLang();
  return (
    <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
      {LANGS.map(l => (
        <button
          key={l.code}
          onClick={() => setLang(l.code)}
          style={{
            padding: '4px 10px',
            borderRadius: 20,
            border: `1.5px solid ${lang === l.code
              ? (light ? '#fff' : '#0F3D1F')
              : (light ? 'rgba(255,255,255,0.3)' : '#e2e8f0')}`,
            background: lang === l.code
              ? (light ? 'rgba(255,255,255,0.2)' : '#f0fdf4')
              : 'transparent',
            color: lang === l.code
              ? (light ? '#fff' : '#0F3D1F')
              : (light ? 'rgba(255,255,255,0.7)' : '#94a3b8'),
            fontSize: 12,
            fontWeight: lang === l.code ? 700 : 400,
            cursor: 'pointer',
            transition: 'all 0.15s',
            fontFamily: 'inherit',
          }}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}
