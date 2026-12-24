import React, { useEffect, useRef, useState } from 'react';
import { EyeOff, LayoutDashboard, Lock, Search, Trash2 } from 'lucide-react';
import type { AccentColor, PetSkin, SystemSnapshot, ThemeMode } from '../types/electron';
import { formatBytes } from '../utils/format';

type PetMood = 'calm' | 'busy' | 'alert';

function getMood(ramPct: number, cpuPct: number, diskPct: number): PetMood {
  if (ramPct >= 82 || diskPct >= 90 || cpuPct >= 85) return 'alert';
  if (ramPct >= 62 || cpuPct >= 45 || diskPct >= 75) return 'busy';
  return 'calm';
}

const ACCENT_CALM: Record<
  AccentColor,
  { ring: string; gradFrom: string; gradTo: string; glow: string; stripe: string }
> = {
  ocean: {
    ring: '#0ea5e9',
    gradFrom: '#0284c7',
    gradTo: '#06b6d4',
    glow: 'rgba(14, 165, 233, 0.34)',
    stripe: '#7dd3fc',
  },
  emerald: {
    ring: '#10b981',
    gradFrom: '#059669',
    gradTo: '#14b8a6',
    glow: 'rgba(16, 185, 129, 0.34)',
    stripe: '#6ee7b7',
  },
  amber: {
    ring: '#f59e0b',
    gradFrom: '#d97706',
    gradTo: '#fb923c',
    glow: 'rgba(245, 158, 11, 0.34)',
    stripe: '#fcd34d',
  },
  graphite: {
    ring: '#64748b',
    gradFrom: '#334155',
    gradTo: '#64748b',
    glow: 'rgba(100, 116, 139, 0.32)',
    stripe: '#cbd5e1',
  },
};

function getMoodPalette(mood: PetMood, accent: AccentColor) {
  if (mood === 'alert') {
    return {
      ring: '#f43f5e',
      gradFrom: '#f43f5e',
      gradTo: '#e11d48',
      glow: 'rgba(244, 63, 94, 0.36)',
      stripe: '#fda4af',
      label: '负载偏高',
    };
  }
  if (mood === 'busy') {
    return {
      ring: '#f59e0b',
      gradFrom: '#f59e0b',
      gradTo: '#ea580c',
      glow: 'rgba(245, 158, 11, 0.32)',
      stripe: '#fcd34d',
      label: '忙碌中',
    };
  }
  return { ...ACCENT_CALM[accent], label: '轻盈流畅' };
}

export const PetWidget: React.FC = () => {
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [hovered, setHovered] = useState(false);
  const [poked, setPoked] = useState(false);
  const [speech, setSpeech] = useState<string | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>('light');
  const [accentColor, setAccentColor] = useState<AccentColor>('ocean');
  const [osDark, setOsDark] = useState<boolean>(() => {
    try {
      return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false;
    } catch {
      return false;
    }
  });
  const [skin, setSkin] = useState<PetSkin>('cat');
  const [locked, setLocked] = useState(false);
  const [petOpacity, setPetOpacity] = useState(1);

  const isDevTheme = themeMode === 'dev';
  const dark = themeMode === 'system' ? osDark : themeMode === 'dark' || isDevTheme;

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return;
    const handleChange = (e: MediaQueryListEvent) => setOsDark(e.matches);
    setOsDark(mq.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const pointerDownRef = useRef(false);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startScreenX: number;
    startScreenY: number;
    winStartX: number;
    winStartY: number;
  }>({
    active: false,
    moved: false,
    startScreenX: 0,
    startScreenY: 0,
    winStartX: 0,
    winStartY: 0,
  });

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const st = dragRef.current;
      if (!st.active) return;
      const dx = e.screenX - st.startScreenX;
      const dy = e.screenY - st.startScreenY;
      if (!st.moved && Math.hypot(dx, dy) > 4) {
        st.moved = true;
      }
      if (st.moved) {
        void window.tidyApi.setPetPosition(st.winStartX + dx, st.winStartY + dy);
      }
    };

    const endDrag = () => {
      pointerDownRef.current = false;
      const wasMoved = dragRef.current.active && dragRef.current.moved;
      dragRef.current.active = false;
      if (wasMoved) {
        void window.tidyApi.snapPetToEdge();
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    };
  }, []);

  const handleDragStart = async (e: React.PointerEvent) => {
    if (e.button !== 0 || locked) return;
    if ((e.target as HTMLElement).closest('button')) return;

    pointerDownRef.current = true;
    const startScreenX = e.screenX;
    const startScreenY = e.screenY;
    const pos = await window.tidyApi.getPetPosition();
    if (!pointerDownRef.current || !pos) return;
    dragRef.current = {
      active: true,
      moved: false,
      startScreenX,
      startScreenY,
      winStartX: pos.x,
      winStartY: pos.y,
    };
  };

  useEffect(() => {
    let mounted = true;

    void window.tidyApi
      .getSystemSnapshot()
      .then((snap) => {
        if (mounted) setSnapshot(snap);
      })
      .catch(() => {
        // Ignore transient errors
      });

    const unsubSnapshot = window.tidyApi.onSystemSnapshot((snap) => {
      if (mounted) setSnapshot(snap);
    });

    void window.tidyApi.getSettings().then((s) => {
      if (!mounted) return;
      setThemeMode(s.theme || 'light');
      setAccentColor(s.accentColor || 'ocean');
      setSkin(s.petSkin || 'cat');
      setLocked(Boolean(s.petLocked));
      setPetOpacity(typeof s.petOpacity === 'number' ? s.petOpacity : 1);
    });
    const unsub = window.tidyApi.onSettingsChanged((s) => {
      setThemeMode(s.theme || 'light');
      setAccentColor(s.accentColor || 'ocean');
      setSkin(s.petSkin || 'cat');
      setLocked(Boolean(s.petLocked));
      setPetOpacity(typeof s.petOpacity === 'number' ? s.petOpacity : 1);
    });

    return () => {
      mounted = false;
      unsubSnapshot();
      unsub();
    };
  }, []);

  const ramPct = Math.max(0, Math.min(100, snapshot?.memory.usagePercent ?? 0));
  const cpuPct = Math.max(0, Math.min(100, snapshot?.cpu.usagePercent ?? 0));
  const primaryDisk = snapshot?.disks[0];
  const diskPct = primaryDisk?.usagePercent ?? 0;
  const diskFreeText = primaryDisk ? formatBytes(primaryDisk.free, 0) : '--';

  const effectiveAccent: AccentColor = isDevTheme ? 'emerald' : accentColor;
  const mood = getMood(ramPct, cpuPct, diskPct);
  const palette = getMoodPalette(mood, effectiveAccent);
  const accentBtnPalette = ACCENT_CALM[effectiveAccent];

  // Liquid Orb geometry
  const orbRadius = 35;
  const orbCircumference = 2 * Math.PI * orbRadius;
  const orbDashOffset = orbCircumference - (ramPct / 100) * orbCircumference;
  // Liquid water surface Y inside orb (circle center y=44, r=29 => top 15, bottom 73)
  const liquidY = 73 - (ramPct / 100) * 56;

  const handlePoke = () => {
    if (dragRef.current.moved) {
      dragRef.current.moved = false;
      return;
    }
    setPoked(true);
    setTimeout(() => setPoked(false), 420);

    const lines =
      mood === 'alert'
        ? ['内存有点满，快去清理吧~', '呼呼… 电脑有点热啦!']
        : mood === 'busy'
        ? [`CPU ${cpuPct.toFixed(0)}%，认真搬砖中~`, `主盘还剩 ${diskFreeText}`]
        : [
            `状态超清爽! 盘余 ${diskFreeText}`,
            '双击打开面板，右键可换皮肤~',
            '喵~ 今天也要保持磁盘整洁!',
          ];

    const next = lines[Math.floor(Math.random() * lines.length)];
    setSpeech(next);
    setTimeout(() => setSpeech(null), 2600);
  };

  const effectiveOpacity = hovered && petOpacity < 0.88 ? 0.96 : petOpacity;

  return (
    <div
      className={`pet-root skin-${skin} ${dark ? 'pet-dark' : ''} ${isDevTheme ? 'pet-dev' : ''}`}
      style={
        {
          opacity: effectiveOpacity,
          '--pet-accent': accentBtnPalette.gradFrom,
          '--pet-accent-soft': accentBtnPalette.glow.replace(/[\d.]+\)$/, '0.13)'),
          '--pet-accent-soft-hover': accentBtnPalette.glow.replace(/[\d.]+\)$/, '0.22)'),
          '--pet-accent-border': accentBtnPalette.glow.replace(/[\d.]+\)$/, '0.22)'),
          '--pet-grad-from': palette.gradFrom,
          '--pet-grad-to': palette.gradTo,
        } as React.CSSProperties
      }
      onPointerDown={(e) => void handleDragStart(e)}
      onPointerUp={() => {
        pointerDownRef.current = false;
      }}
      onPointerCancel={() => {
        pointerDownRef.current = false;
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onContextMenu={(e) => {
        e.preventDefault();
        void window.tidyApi.showPetContextMenu();
      }}
    >
      {/* Floating Speech Cloud */}
      <div className={`pet-bubble ${speech || mood === 'alert' ? 'visible' : ''}`}>
        {speech || (mood === 'alert' ? '内存偏高，点我清理!' : '')}
      </div>

      {/* Avatar Stage (hidden in minimal pill skin) */}
      {skin !== 'pill' && (
        <div
          className={`pet-stage pet-stage-${skin} ${poked ? 'pet-bounce' : ''} mood-${mood}`}
          style={{ cursor: locked ? 'default' : 'grab' }}
          onClick={handlePoke}
          onDoubleClick={() => void window.tidyApi.openMainWindow('dashboard')}
          title={
            locked
              ? '位置已锁定 · 双击打开主界面 · 右键解锁或切换皮肤'
              : '按住拖动位置 · 双击打开主界面 · 右键切换皮肤'
          }
        >
          {skin === 'cat' ? (
            /* Sculpted Kawaii Mochi Cloud Cat perched directly on the frosted capsule */
            <svg
              width="116"
              height="92"
              viewBox="0 0 116 92"
              style={{ overflow: 'visible', display: 'block' }}
            >
              <defs>
                {/* Soft 3D pearl-cream fur gradient */}
                <radialGradient id="mochiBody" cx="38%" cy="28%" r="72%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="58%" stopColor={dark ? '#eef4fb' : '#f7faff'} />
                  <stop offset="100%" stopColor={dark ? '#d5e2f2' : '#e2ecf8'} />
                </radialGradient>
                {/* Soft ear gradient */}
                <linearGradient id="mochiEarInner" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#fecdd3" />
                  <stop offset="100%" stopColor="#fda4af" />
                </linearGradient>
                {/* Delicate mood collar/scarf accent */}
                <linearGradient id="petAccentGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={palette.gradFrom} />
                  <stop offset="100%" stopColor={palette.gradTo} />
                </linearGradient>
                {/* Soft rosy cheek radial */}
                <radialGradient id="cheekBlush" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stopColor="#fb7185" stopOpacity="0.48" />
                  <stop offset="100%" stopColor="#fb7185" stopOpacity="0" />
                </radialGradient>
                {/* Ambient shadow + gentle mood glow (generous bounds prevent edge clipping) */}
                <filter
                  id="catDropShadow"
                  filterUnits="userSpaceOnUse"
                  x="-16"
                  y="-16"
                  width="148"
                  height="128"
                >
                  <feDropShadow
                    dx="0"
                    dy="4"
                    stdDeviation="4.5"
                    floodColor={dark ? 'rgba(0,0,0,0.44)' : 'rgba(15,23,42,0.14)'}
                  />
                </filter>
              </defs>

              {/* Soft ambient aura behind cat */}
              <ellipse
                cx="58"
                cy="58"
                rx="34"
                ry="22"
                fill={palette.glow}
                opacity={dark ? 0.34 : 0.22}
                style={{ filter: 'blur(8px)' }}
              />

              {/* Swishing curled tail on right side */}
              <g className="pet-tail">
                <path
                  d="M88 70 C99 67, 106 58, 102 47 C100 42, 95 42, 95 47"
                  fill="none"
                  stroke="url(#mochiBody)"
                  strokeWidth="7.5"
                  strokeLinecap="round"
                />
                <path
                  d="M88 70 C99 67, 106 58, 102 47 C100 42, 95 42, 95 47"
                  fill="none"
                  stroke={dark ? 'rgba(255,255,255,0.45)' : 'rgba(148,163,184,0.32)'}
                  strokeWidth="1.2"
                  strokeLinecap="round"
                />
              </g>

              {/* Main Mochi Body + Curved Ears */}
              <g filter="url(#catDropShadow)">
                {/* Left rounded ear */}
                <path
                  d="M28 43 C23 23, 27 12, 38 17 C44 20, 47 26, 48 31 Z"
                  fill="url(#mochiBody)"
                  stroke={dark ? 'rgba(255,255,255,0.55)' : 'rgba(148,163,184,0.35)'}
                  strokeWidth="1.3"
                  strokeLinejoin="round"
                />
                {/* Right rounded ear */}
                <path
                  d="M88 43 C93 23, 89 12, 78 17 C72 20, 69 26, 68 31 Z"
                  fill="url(#mochiBody)"
                  stroke={dark ? 'rgba(255,255,255,0.55)' : 'rgba(148,163,184,0.35)'}
                  strokeWidth="1.3"
                  strokeLinejoin="round"
                />
                {/* Soft peach inner ears */}
                <path
                  d="M31 37 C28.5 25, 31 19, 37.5 22 C41 23.8, 43 27.5, 43.5 31 Z"
                  fill="url(#mochiEarInner)"
                  opacity="0.72"
                />
                <path
                  d="M85 37 C87.5 25, 85 19, 78.5 22 C75 23.8, 73 27.5, 72.5 31 Z"
                  fill="url(#mochiEarInner)"
                  opacity="0.72"
                />

                {/* Plump Mochi Silhouette */}
                <path
                  d="M21 63 C20 38, 34 24, 58 24 C82 24, 96 38, 95 63 C94 78, 81 84, 58 84 C35 84, 22 78, 21 63 Z"
                  fill="url(#mochiBody)"
                  stroke={dark ? 'rgba(255,255,255,0.62)' : 'rgba(148,163,184,0.34)'}
                  strokeWidth="1.4"
                />
              </g>

              {/* Subtle 3D forehead gloss */}
              <ellipse cx="47" cy="33" rx="13" ry="5.5" fill="#ffffff" opacity="0.75" />

              {/* Cute subtle forehead tabby marks (tinted by mood/accent) */}
              <g opacity="0.58" stroke={palette.stripe} strokeWidth="2.2" strokeLinecap="round">
                <line x1="58" y1="27" x2="58" y2="33" />
                <line x1="51.5" y1="28.5" x2="53" y2="33.5" />
                <line x1="64.5" y1="28.5" x2="63" y2="33.5" />
              </g>

              {/* Soft rosy blush cheeks */}
              <ellipse cx="34" cy="58" rx="8" ry="5" fill="url(#cheekBlush)" />
              <ellipse cx="82" cy="58" rx="8" ry="5" fill="url(#cheekBlush)" />

              {/* Fine whiskers */}
              <g stroke="#94a3b8" strokeWidth="1.15" strokeLinecap="round" opacity="0.55">
                <path d="M27 54 L18 52.5" />
                <path d="M27.5 58.5 L18.5 59.5" />
                <path d="M89 54 L98 52.5" />
                <path d="M88.5 58.5 L97.5 59.5" />
              </g>

              {/* Expressive Face by Mood */}
              {mood === 'calm' && (
                <g>
                  <g className="pet-eyes">
                    {/* Left glossy eye */}
                    <ellipse cx="43.5" cy="51.5" rx="5.1" ry="5.6" fill="#1e293b" />
                    <circle cx="41.7" cy="49.4" r="2.0" fill="#ffffff" />
                    <circle cx="45.4" cy="53.6" r="0.95" fill="#ffffff" opacity="0.88" />
                    <path
                      d="M40.5 54.8 Q43.5 56.8 46.5 54.8"
                      fill="none"
                      stroke={palette.stripe}
                      strokeWidth="1.2"
                      strokeLinecap="round"
                      opacity="0.75"
                    />
                    {/* Right glossy eye */}
                    <ellipse cx="72.5" cy="51.5" rx="5.1" ry="5.6" fill="#1e293b" />
                    <circle cx="70.7" cy="49.4" r="2.0" fill="#ffffff" />
                    <circle cx="74.4" cy="53.6" r="0.95" fill="#ffffff" opacity="0.88" />
                    <path
                      d="M69.5 54.8 Q72.5 56.8 75.5 54.8"
                      fill="none"
                      stroke={palette.stripe}
                      strokeWidth="1.2"
                      strokeLinecap="round"
                      opacity="0.75"
                    />
                  </g>
                  {/* Tiny pink nose & cute omega smile */}
                  <path d="M56 56.8 L60 56.8 L58 59.2 Z" fill="#fb7185" />
                  <path
                    d="M51.5 61.2 Q54.8 64.6 58 61.2 Q61.2 64.6 64.5 61.2"
                    fill="none"
                    stroke="#334155"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </g>
              )}

              {mood === 'busy' && (
                <g>
                  {/* Happy determined squinting eyes */}
                  <path
                    d="M38 52 Q43.5 46.8 49 52"
                    fill="none"
                    stroke="#1e293b"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  <path
                    d="M67 52 Q72.5 46.8 78 52"
                    fill="none"
                    stroke="#1e293b"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                  {/* Tiny pink nose & cute focused 'o' mouth */}
                  <path d="M56 56.8 L60 56.8 L58 59.1 Z" fill="#fb7185" />
                  <ellipse
                    cx="58"
                    cy="62.6"
                    rx="2.6"
                    ry="2.3"
                    fill="#fda4af"
                    stroke="#334155"
                    strokeWidth="1.4"
                  />
                </g>
              )}

              {mood === 'alert' && (
                <g>
                  {/* Squeezed > < stressed eyes */}
                  <path
                    d="M39 48.5 L47 52 L39 55.5"
                    fill="none"
                    stroke="#1e293b"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M77 48.5 L69 52 L77 55.5"
                    fill="none"
                    stroke="#1e293b"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path d="M56 56.8 L60 56.8 L58 59.1 Z" fill="#fb7185" />
                  <path
                    d="M52.5 63 Q55.2 60.5 58 63 Q60.8 65.5 63.5 63"
                    fill="none"
                    stroke="#334155"
                    strokeWidth="1.9"
                    strokeLinecap="round"
                  />
                  {/* Animated blue sweat drop */}
                  <path
                    className="pet-sweat"
                    d="M84 32 C84 32 88.5 38 88.5 40.8 A4.5 4.5 0 0 1 79.5 40.8 C79.5 38 84 32 84 32 Z"
                    fill="#38bdf8"
                    stroke="#ffffff"
                    strokeWidth="1"
                  />
                </g>
              )}

              {/* Cute subtle collar ribbon & tiny bell right above paws */}
              <path
                d="M36 78 Q58 84 80 78"
                fill="none"
                stroke="url(#petAccentGrad)"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
              <circle
                cx="58"
                cy="81.5"
                r="3.4"
                fill="#fbbf24"
                stroke="#ffffff"
                strokeWidth="1"
              />

              {/* Two chubby little paws resting right on top of the glass capsule */}
              <g>
                <ellipse
                  cx="39"
                  cy="83.5"
                  rx="8.2"
                  ry="5.4"
                  fill="#ffffff"
                  stroke={dark ? 'rgba(255,255,255,0.65)' : 'rgba(148,163,184,0.38)'}
                  strokeWidth="1.2"
                />
                <ellipse cx="39" cy="84.4" rx="3.2" ry="1.8" fill="#fecdd3" opacity="0.85" />

                <ellipse
                  cx="77"
                  cy="83.5"
                  rx="8.2"
                  ry="5.4"
                  fill="#ffffff"
                  stroke={dark ? 'rgba(255,255,255,0.65)' : 'rgba(148,163,184,0.38)'}
                  strokeWidth="1.2"
                />
                <ellipse cx="77" cy="84.4" rx="3.2" ry="1.8" fill="#fecdd3" opacity="0.85" />
              </g>
            </svg>
          ) : (
            /* Liquid Glass Crystal Core Orb (visionOS / watchOS style) */
            <svg
              width="88"
              height="88"
              viewBox="0 0 88 88"
              style={{ overflow: 'visible', display: 'block' }}
            >
              <defs>
                <linearGradient id="orbRingGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor={palette.gradFrom} />
                  <stop offset="100%" stopColor={palette.gradTo} />
                </linearGradient>
                <radialGradient id="orbGlassBg" cx="35%" cy="25%" r="75%">
                  <stop
                    offset="0%"
                    stopColor={dark ? 'rgba(40,54,78,0.86)' : 'rgba(255,255,255,0.92)'}
                  />
                  <stop
                    offset="100%"
                    stopColor={dark ? 'rgba(14,20,34,0.92)' : 'rgba(226,238,252,0.88)'}
                  />
                </radialGradient>
                <linearGradient id="orbLiquid" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor={palette.gradTo} stopOpacity="0.88" />
                  <stop offset="100%" stopColor={palette.gradFrom} stopOpacity="0.96" />
                </linearGradient>
                <clipPath id="orbInnerClip">
                  <circle cx="44" cy="44" r="28" />
                </clipPath>
                <filter id="orbShadow" x="-30%" y="-30%" width="160%" height="160%">
                  <feDropShadow dx="0" dy="6" stdDeviation="6" floodColor={palette.glow} />
                </filter>
              </defs>

              {/* Outer precision track & glowing progress arc */}
              <circle
                cx="44"
                cy="44"
                r={orbRadius}
                fill="none"
                stroke={dark ? 'rgba(255,255,255,0.14)' : 'rgba(15,23,42,0.1)'}
                strokeWidth="3.5"
              />
              <circle
                cx="44"
                cy="44"
                r={orbRadius}
                fill="none"
                stroke="url(#orbRingGrad)"
                strokeWidth="3.5"
                strokeLinecap="round"
                strokeDasharray={orbCircumference}
                strokeDashoffset={orbDashOffset}
                transform="rotate(-90 44 44)"
                style={{ transition: 'stroke-dashoffset 0.5s ease' }}
              />

              {/* Glass sphere shell */}
              <circle
                cx="44"
                cy="44"
                r="29"
                fill="url(#orbGlassBg)"
                filter="url(#orbShadow)"
                stroke={dark ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.9)'}
                strokeWidth="1.6"
              />

              {/* Rising liquid level inside sphere */}
              <g clipPath="url(#orbInnerClip)">
                <path
                  d={`M 10 ${liquidY.toFixed(1)} Q 27 ${(liquidY - 4).toFixed(1)} 44 ${liquidY.toFixed(1)} T 78 ${liquidY.toFixed(1)} L 78 80 L 10 80 Z`}
                  fill="url(#orbLiquid)"
                  style={{ transition: 'd 0.55s ease' }}
                />
                {/* Soft specular glass dome reflection */}
                <ellipse
                  cx="36"
                  cy="26"
                  rx="15"
                  ry="8"
                  fill="#ffffff"
                  opacity={dark ? 0.24 : 0.6}
                />
              </g>

              {/* Center numeric readout */}
              <text
                x="44"
                y="47"
                textAnchor="middle"
                fill={ramPct > 48 || dark ? '#ffffff' : '#0f172a'}
                fontSize="16"
                fontWeight="800"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {Math.round(ramPct)}%
              </text>
              <text
                x="44"
                y="58.5"
                textAnchor="middle"
                fill={ramPct > 35 || dark ? 'rgba(255,255,255,0.88)' : '#475569'}
                fontSize="8.5"
                fontWeight="700"
                letterSpacing="0.06em"
              >
                RAM
              </text>
            </svg>
          )}
        </div>
      )}

      {/* Sleek Frosted Dynamic-Island Telemetry Capsule (data always visible; actions expand smoothly on hover) */}
      <div
        className={`pet-pill ${skin === 'cat' ? 'pet-pill-perched' : ''} ${
          hovered ? 'is-expanded' : ''
        }`}
        style={{ cursor: locked ? 'default' : 'grab' }}
        onDoubleClick={() => void window.tidyApi.openMainWindow('dashboard')}
      >
        <div className="pet-stats">
          <div className="pet-stat-row">
            <span className="pet-dot" style={{ background: palette.ring }} />
            <span className="pet-metric-label">RAM</span>
            <strong>{Math.round(ramPct)}%</strong>
            <span className="pet-sep">·</span>
            <span className="pet-metric-label">CPU</span>
            <strong>{Math.round(cpuPct)}%</strong>
            {locked && <Lock size={10} style={{ opacity: 0.65, marginLeft: 2 }} />}
          </div>
          <div className="pet-mini-bar" aria-hidden="true">
            <div
              className="pet-mini-bar-fill"
              style={{
                width: `${ramPct}%`,
                background: `linear-gradient(90deg, ${palette.gradFrom}, ${palette.gradTo})`,
              }}
            />
          </div>
          <div className="pet-disk-sub">主盘可用 {diskFreeText}</div>
        </div>

        <div className={`pet-actions-drawer ${hovered ? 'open' : ''}`} aria-hidden={!hovered}>
          <div className="pet-actions">
            <button
              type="button"
              className="pet-btn"
              title="打开主界面"
              tabIndex={hovered ? 0 : -1}
              onClick={() => void window.tidyApi.openMainWindow('dashboard')}
            >
              <LayoutDashboard size={12} />
              <span>面板</span>
            </button>
            <button
              type="button"
              className="pet-btn pet-btn-icon"
              title="快速查找文件"
              aria-label="快速查找文件"
              tabIndex={hovered ? 0 : -1}
              onClick={() => void window.tidyApi.openMainWindow('search')}
            >
              <Search size={12} />
            </button>
            <button
              type="button"
              className="pet-btn"
              title="扫描清理"
              tabIndex={hovered ? 0 : -1}
              onClick={() => void window.tidyApi.openMainWindow('cleaner')}
            >
              <Trash2 size={12} />
              <span>清理</span>
            </button>
            <button
              type="button"
              className="pet-btn pet-btn-icon pet-btn-muted"
              title="暂时隐藏桌宠"
              aria-label="暂时隐藏桌宠"
              tabIndex={hovered ? 0 : -1}
              onClick={() => void window.tidyApi.toggleDesktopPet(false)}
            >
              <EyeOff size={12} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
