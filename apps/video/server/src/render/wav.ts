/**
 * 음성 바이트 다루기: 16비트 PCM WAV 읽기와 쓰기, 표본률 맞추기, 시간표대로 한 줄로 놓기.
 * 음성 엔진은 박자마다 PCM 을 돌려주고, 렌더링은 박자 시작 시각에 그 PCM 을 놓아 소리 한 줄(WAV)을 만든다.
 */

/** 모노 16비트 PCM. */
export interface Pcm {
  readonly sampleRate: number;
  readonly samples: Int16Array;
}

/** 렌더링이 쓰는 표본률. 엔진이 다른 표본률을 주면 맞춘다. */
export const SAMPLE_RATE = 24_000;

export function pcmSeconds(pcm: Pcm): number {
  return pcm.samples.length / pcm.sampleRate;
}

export function silence(seconds: number, sampleRate = SAMPLE_RATE): Pcm {
  return { sampleRate, samples: new Int16Array(Math.max(0, Math.round(seconds * sampleRate))) };
}

/** WAV(RIFF, PCM 16비트) 바이트를 읽는다. 여러 채널이면 첫 채널만 쓴다. */
export function parseWav(bytes: Uint8Array): Pcm {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (bytes.length < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') {
    throw new Error('WAV 파일이 아닙니다.');
  }
  let at = 12;
  let channels = 1;
  let sampleRate = 0;
  let bits = 0;
  while (at + 8 <= bytes.length) {
    const id = tag(at);
    const size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ') {
      const format = view.getUint16(body, true);
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
      if (format !== 1 || bits !== 16) {
        throw new Error(`16비트 PCM WAV 만 읽습니다(형식 ${format}, ${bits}비트).`);
      }
    } else if (id === 'data') {
      if (sampleRate === 0) {
        throw new Error('WAV 의 fmt 덩이가 data 앞에 없습니다.');
      }
      // 스트리밍 응답은 data 크기를 0 이나 최댓값으로 적기도 해서 실제 남은 바이트로 자른다
      const end = Math.min(bytes.length, size === 0 || size === 0xffffffff ? bytes.length : body + size);
      const frames = Math.floor((end - body) / (2 * channels));
      const samples = new Int16Array(frames);
      for (let i = 0; i < frames; i++) {
        samples[i] = view.getInt16(body + i * 2 * channels, true);
      }
      return { sampleRate, samples };
    }
    at = body + size + (size % 2);
  }
  throw new Error('WAV 에 data 덩이가 없습니다.');
}

export function encodeWav(pcm: Pcm): Uint8Array {
  const dataBytes = pcm.samples.length * 2;
  const out = new Uint8Array(44 + dataBytes);
  const view = new DataView(out.buffer);
  const write = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      out[at + i] = s.charCodeAt(i);
    }
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, pcm.sampleRate, true);
  view.setUint32(28, pcm.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < pcm.samples.length; i++) {
    view.setInt16(44 + i * 2, pcm.samples[i]!, true);
  }
  return out;
}

/** 표본률을 바꾼다(선형 보간). 말소리에는 이 정도로 충분하다. */
export function resample(pcm: Pcm, sampleRate: number): Pcm {
  if (pcm.sampleRate === sampleRate) {
    return pcm;
  }
  const ratio = pcm.sampleRate / sampleRate;
  const n = Math.floor(pcm.samples.length / ratio);
  const out = new Int16Array(n);
  for (let i = 0; i < n; i++) {
    const pos = i * ratio;
    const k = Math.floor(pos);
    const a = pcm.samples[k] ?? 0;
    const b = pcm.samples[k + 1] ?? a;
    out[i] = Math.round(a + (b - a) * (pos - k));
  }
  return { sampleRate, samples: out };
}

/** 길이 `seconds` 의 소리 한 줄에 조각들을 시각에 맞춰 놓는다(넘치는 끝은 자른다). */
export function placeClips(seconds: number, clips: readonly { readonly at: number; readonly pcm: Pcm }[]): Pcm {
  const track = silence(seconds);
  for (const clip of clips) {
    const pcm = resample(clip.pcm, SAMPLE_RATE);
    const start = Math.round(clip.at * SAMPLE_RATE);
    track.samples.set(pcm.samples.subarray(0, Math.max(0, track.samples.length - start)), start);
  }
  return track;
}
