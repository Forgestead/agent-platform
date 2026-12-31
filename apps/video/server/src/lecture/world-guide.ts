import { FUNCTIONS } from '../../stage/expr.ts';
import { MODEL_FINISHES, MODEL_FLOORS, MODEL_SHAPES, SHOT_FEELS, WORLD_SHOTS } from '../api/visual.ts';
import { COUNT_MAX, LINE_COUNT_MAX, LINES_MAX, PARTS_MAX } from '../render/model-schema.ts';

/** 3D 장면 안내. 샷의 이름은 `WORLD_SHOTS`, 검사는 `world-check.ts` 와 같아야 한다. */
export const WORLD_GUIDE: readonly string[] = [
  '## 3D 장면(world)',
  '',
  '장면에 world 를 주면 화면을 꽉 채우는 3D 가 되고 카메라가 그 속을 난다. elements 는 비우고, 박자마다 shot(카메라와 벌어지는 일)과 overlay(얹는 글 하나)를 정한다.',
  `- kind 마다 쓸 수 있는 shot: ${Object.entries(WORLD_SHOTS)
    .filter(([, shots]) => shots.length > 0)
    .map(([kind, shots]) => `${kind}(${shots.join(', ')})`)
    .join(', ')}. N 은 items 의 번호(1부터, 예: fail:2)`,
  '- memory: 기판 위의 메모리. fly 메모리 사이로 날아든다, sticks 칩을 가까이, off 전원이 꺼져 비트가 쏟아진다, storage 옆의 저장장치로 간다, enter 저장장치 속으로',
  '- disk: 하드디스크 속. top 원판이 드러난다, spin 세게 돈다, track 트랙과 섹터가 보이고 팔이 온다, read 섹터 하나를 읽는다, enter 원판 속으로',
  '- chip: 낸드 플래시 칩. fly 칩 위의 도시, dive 칩 속으로 뛰어든다, cell 전자를 가두는 칸, fill 전자가 칸에 들어간다, off 전원이 꺼져도 남는다, many 수많은 칸',
  '- nodes: 어떤 주제에나 쓰는 장치들. items(label, sub, shape: box, disk, chip, server, tone, blocks: 위에 쌓는 데이터 이름)와 links, layout(row, ring, stack 은 위에서 아래로 계층, grid).',
  '  wide 전체, item:N 하나로 다가간다, fill 블록이 장치에 번갈아 날아든다, flow 이은 선으로 데이터가 흐른다, fail:N 고장 나 블록이 사라진다, rebuild:N 나머지가 되살린다(앞에 fail:N 이 있어야 한다), top 위에서',
  '- bars: 값의 크기를 견주는 기둥. items 의 value 는 높이(같은 단위로), display 는 적는 값이다. 노트에 있는 값만 display 에 적고, 크기의 느낌만 보여 줄 때는 비운다. wide 하나씩 솟는다, item:N, top',
  '- stream: 데이터의 물결 속을 나는 추상 장면. 물음, 숫자, 마무리에 쓴다. rush 빠르게, slow 느리게, burst 빛이 터진다',
  '- memory, disk, chip 은 그 부품 이야기일 때만 쓴다. 다른 주제는 custom 으로 새로 짓거나 nodes, bars, stream 으로 그린다.',
  '- overlay: number(from, to, unit, caption: 숫자가 돌아간다), label(title, sub: 왼쪽 아래 이름표), punch(text, sub: 크게 때리는 짧은 말). 말한 것을 그대로 적지 않는다.',
  '- 일이 벌어지는 샷(off, fail, rebuild, read, fill)은 그 일을 말하는 박자에 둔다. 한 장면 안에서 벌어진 일은 다음 박자에도 남는다.',
];

export const EXAMPLE_WORLD = {
  id: 'hook',
  heading: null,
  world: { kind: 'memory', tone: 'green' },
  elements: [],
  beats: [
    {
      say: '지금, 컴퓨터 전원을 끄면?',
      shot: 'fly',
      overlay: { kind: 'number', from: 0, to: 34359738368, caption: '32GB RAM 에 담긴 바이트', tone: 'teal' },
      hold: 0.6,
    },
    { say: '전부 날아갑니다!', shot: 'off', overlay: { kind: 'punch', text: '전원 OFF', tone: 'red' }, hold: 1 },
    { say: '그런데 저장장치는, 멀쩡합니다.', shot: 'storage', overlay: { kind: 'label', title: '저장장치', sub: '전원이 꺼져도 그대로' } },
  ],
};

/** 새로 짓는 3D 안내. 모양은 `model-schema.ts`, 식은 `stage/expr.ts`, 검사는 `model-check.ts` 와 같아야 한다. */
export const MODEL_GUIDE: readonly string[] = [
  '## 새로 짓는 3D 장면(kind: custom, model)',
  '',
  '이 주제에 딱 맞는 그림을 부품과 움직임 식으로 직접 짓는다. 개념을 눈에 보이는 사물이나 사건에 빗댄다(예: 트랜잭션 충돌은 한 선로로 달려오는 두 열차, 해시는 구슬을 칸에 나누는 분류기).',
  '- 자리: x 오른쪽, y 위, z 카메라 쪽. 바닥은 y 0. 주인공은 원점 둘레 20 안에 두고 카메라는 8~25 떨어뜨린다.',
  `- parts(${PARTS_MAX}묶음까지): 같은 모양을 count 개(${COUNT_MAX}까지) 그린다. shape(${MODEL_SHAPES.join(', ')}), finish(${MODEL_FINISHES.join(', ')}), at, size, turn(도), tone, blendTone 과 blend, light, show, labels.`,
  '  ring 은 납작한 고리(구멍이 위), tube 는 속이 빈 원통, gem 은 팔면체다. size 는 [너비, 높이, 깊이].',
  '  glow 는 스스로 빛난다. 주인공과 배경은 metal, matte 로 두고 glow 는 작은 것, 가장자리, 움직이는 것에 쓴다. 모두 glow 면 납작해 보인다.',
  `- lines(${LINES_MAX}묶음까지, 묶음마다 ${LINE_COUNT_MAX}개까지): 두 점을 잇는 빛줄기. bend 로 휘고, flow 를 주면 빛이 흐르고, show 를 0에서 1로 올리면 그어진다.`,
  `- floor(${MODEL_FLOORS.join(', ')}), dust(떠다니는 먼지).`,
  `- shots: 카메라. 박자의 shot 에 name 을 적는다(번호는 붙이지 않는다). start 자리에 약 1초 만에 닿고 박자 끝까지 end 로 움직인다. start 와 end 를 다르게 해 늘 움직이게 한다. from 은 카메라, to 는 보는 곳.`,
  `  feel(${SHOT_FEELS.join(', ')})이 소리와 충격을 정한다. rush 휙 날아든다, hit 쾅 하고 화면이 흔들린다(0.7초 뒤), off 꺼지며 음악이 멎는다(0.25초 뒤), fill 또르르 채워진다.`,
  '',
  '### 식',
  '',
  `수 대신 셈 식(글)을 쓸 수 있다. 값: t(장면 시작부터 초), i(묶음에서 몇 번째, 0부터), n(count), pi. 함수: ${FUNCTIONS.join(', ')}. 셈: + - * / %, < > <= >=(맞으면 1), 괄호.`,
  '- go(샷, 초, 늦춤): 그 샷의 일이 일어난 뒤 0에서 1로 부드럽게 간다. 앞에서는 0, 뒤에서는 1 로 남는다. 벌어지는 일은 모두 이것으로 만든다. 예: mix(16, 2.6, go(crash, 0.7))',
  '- since(샷): 그 샷의 일이 일어난 뒤 흐른 초(앞이면 음수). rnd(x): x 마다 정해진 0~1. smooth(a, b, x): x 가 a 에서 b 로 갈 때 0에서 1. mix(a, b, k), clamp(x, 작은 값, 큰 값), if(조건, a, b).',
  '- 줄 세우기: at ["(i%8)*1.2-4.2", "floor(i/8)*1.2", 0]. 둥글게: ["cos(i/n*2*pi)*5", 1, "sin(i/n*2*pi)*5"]. 흩뿌리기: ["(rnd(i)-0.5)*20", "rnd(i*3)*8", "(rnd(i*7)-0.5)*20"]. 차례로 나타나기: show "go(fill, 0.4, i*0.05)".',
  '- sin, cos 은 라디안, turn 은 도다.',
  '',
  '### 멋있게 짓는 법',
  '',
  '- 부품을 5~12묶음으로 겹겹이 짓는다: 주인공(크고 재질이 또렷), 주인공의 속이나 가장자리의 빛, 작은 것 100~600개의 떼, 배경의 흐름. 상자 몇 개만 놓지 않는다.',
  '- 색은 둘이나 셋만 쓴다. 바탕 색 하나와, 사건이 벌어질 때 튀는 색 하나.',
  '- 박자마다 눈에 띄는 일이 하나 벌어지게 한다(부딪힘, 쏟아짐, 쌓임, 갈라짐, 켜짐). 가만히 있는 것도 t 로 조금씩 움직인다.',
  '- 화면의 아래 3분의 1은 얹는 글의 자리다. 주인공이 그 위에 오도록 to 의 y 를 주인공의 한가운데보다 조금 낮게 잡는다.',
  '- labels 는 꼭 필요한 것에만 붙이고, 왼쪽 아래(이름표의 자리)와 다른 부품에 겹치지 않게 labelAt 을 준다. 멀면 labelSize 를 키운다.',
  '- idea 에 무엇을 무엇에 빗댔는지 한 줄로 적는다. 비유는 노트의 뜻과 어긋나지 않아야 한다.',
  '- custom 장면을 지으면 저장하기 전에 preview_scene 으로 정지 화면을 찍어 Read 로 본다. 비었거나, 가려졌거나, 어둡거나, 밋밋하면 고쳐 다시 찍는다. 장면마다 한두 번이면 넉넉하다.',
];

export const EXAMPLE_MODEL = {
  id: 'race',
  heading: null,
  world: {
    kind: 'custom',
    tone: 'purple',
    model: {
      idea: '트랜잭션 충돌을 한 외나무다리로 달려오는 두 열차로 빗댄다',
      floor: 'grid',
      dust: true,
      parts: [
        { id: 'rail', shape: 'box', finish: 'glow', count: 2, at: [0, 0.1, 'i*1.6-0.8'], size: [60, 0.08, 0.08], tone: 'gray', light: 0.7 },
        { id: 'tie', shape: 'box', finish: 'matte', count: 40, at: ['i*1.5-29', 0.05, 0], size: [0.4, 0.1, 2.6], tone: 'gray', light: 0.4 },
        {
          id: 'train',
          shape: 'capsule',
          finish: 'metal',
          count: 2,
          at: ['(i*2-1)*mix(16,2.6,go(crash,0.7))', 1.3, 0],
          size: [2, 5, 2],
          turn: [0, 0, 90],
          tone: 'blue',
          blendTone: 'orange',
          blend: 'i',
          labels: ['거래 A', '거래 B'],
          labelAt: [0, 2.2, 0],
          labelSize: 0.8,
        },
        {
          id: 'lamp',
          shape: 'sphere',
          finish: 'glow',
          count: 2,
          at: ['(i*2-1)*(mix(16,2.6,go(crash,0.7))-2.5)', 1.3, 0],
          size: [0.6, 0.6, 0.6],
          tone: 'teal',
          light: 3,
        },
        {
          id: 'shard',
          shape: 'gem',
          finish: 'glow',
          count: 160,
          at: [
            'cos(i*2.4)*(0.3+go(crash,2.5,0.6)*9*rnd(i))',
            '1.3+sin(i*1.7)*go(crash,2.5,0.6)*5*rnd(i*3)+go(crash,1,0.6)',
            'sin(i*2.4)*go(crash,2.5,0.6)*7*rnd(i*7)',
          ],
          size: [0.25, 0.25, 0.25],
          turn: ['t*200*rnd(i)', 't*160', 0],
          tone: 'red',
          light: 2.4,
          show: 'go(crash,0.1,0.6)',
        },
      ],
      lines: [{ count: 12, from: ['i*4-22', 0.1, -6], to: ['i*4-22', 0.1, -14], bend: 5, tone: 'purple', flow: 0.6 }],
      shots: [
        {
          name: 'wide',
          feel: 'rush',
          start: { from: [-6, 4, 17], to: [0, 1.5, 0], fov: 66 },
          end: { from: [5, 3.4, 16], to: [0, 1.5, 0], fov: 66 },
        },
        {
          name: 'crash',
          feel: 'hit',
          start: { from: [-3, 2.6, 11], to: [0, 1.6, 0], fov: 58, roll: -0.06 },
          end: { from: [4, 4, 12], to: [0, 1.6, 0], fov: 54 },
        },
      ],
    },
  },
  beats: [
    { say: '두 거래가, 같은 데이터를 향해 달립니다.', shot: 'wide' },
    { say: '동시에 고치면? 부딪힙니다!', shot: 'crash', overlay: { kind: 'punch', text: '충돌', tone: 'red' }, hold: 1 },
  ],
};
