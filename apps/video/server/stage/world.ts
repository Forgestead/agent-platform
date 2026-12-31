import type * as T from 'three';

import type { StageScene } from './data.ts';
import type { Pose } from './kit.ts';

/** 장면에서 일이 일어난 뒤 흐른 시간. 아직이거나 이 장면에 없으면 음수(`NEVER`). */
export interface Clock {
  readonly t: number;
  since(event: string): number;
  /** 그 일이 일어나는 시각. 없으면 null. */
  at(event: string): number | null;
}

export const NEVER = -1e6;

/** 카메라 자리와 그 시각(박자 시작부터 초). `end` 는 박자 끝. */
export type Move = readonly (readonly [number | 'end', Pose])[];

export interface World {
  readonly scene: T.Scene;
  /** 장면이 시작할 때의 자리. 첫 박자의 샷에 맞춘다. */
  intro(shot: string): Pose;
  move(shot: string, target: number | null): Move;
  /** 시각 t 의 모습을 만든다. 카메라는 이미 놓여 있다. 번짐의 세기를 돌려준다. */
  frame(clock: Clock, camera: T.PerspectiveCamera): number;
}

export type MakeWorld = (scene: StageScene) => World;
