/** 시리즈(프로젝트)마다 고르는 색과 배경 음악. 화면도 읽으므로 아무것도 가져오지 않는다. */
export const LOOKS = [
  { name: 'ocean', label: '바다', colors: ['#0f172a', '#60a5fa', '#2dd4bf'] },
  { name: 'neon', label: '네온', colors: ['#1b0b2e', '#e879f9', '#22d3ee'] },
  { name: 'ember', label: '노을', colors: ['#2a0f12', '#fb7185', '#fbbf24'] },
  { name: 'forest', label: '숲', colors: ['#071f18', '#34d399', '#bef264'] },
  { name: 'gold', label: '황금', colors: ['#17130a', '#facc15', '#f5d9a8'] },
] as const;
export type LookName = (typeof LOOKS)[number]['name'];

export const MUSICS = [
  { name: 'pulse', label: '고동', note: '낮고 긴장된 박동' },
  { name: 'drive', label: '질주', note: '빠르고 힘찬 비트' },
  { name: 'night', label: '밤', note: '느리고 신비롭게' },
  { name: 'quest', label: '모험', note: '밝고 벅차게' },
  { name: 'circuit', label: '회로', note: '잘게 쪼갠 전자음' },
] as const;
export type MusicName = (typeof MUSICS)[number]['name'];

/** 고르지 않은 옛 프로젝트의 것(0.41.0 앞의 영상과 같다). */
export const FIRST_LOOK: LookName = 'ocean';
export const FIRST_MUSIC: MusicName = 'pulse';

export function isLook(value: string): value is LookName {
  return LOOKS.some((l) => l.name === value);
}
export function isMusic(value: string): value is MusicName {
  return MUSICS.some((m) => m.name === value);
}

/** 새 프로젝트의 것: 가장 덜 쓴 것 가운데 목록의 앞. `used` 는 다른 프로젝트들이 쓰는 이름(null 은 처음 것). */
export function leastUsed<T extends string>(names: readonly T[], used: readonly (T | null)[], first: T): T {
  const count = (name: T) => used.filter((u) => (u ?? first) === name).length;
  return names.reduce((best, name) => (count(name) < count(best) ? name : best));
}
