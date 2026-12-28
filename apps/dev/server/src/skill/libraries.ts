import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { listFiles } from '../checks/files.ts';
import { OTHER_LIBRARY_FILE, otherLibraries } from './other-libraries.ts';

/** 저장소가 쓰는 주요 라이브러리와 버전. 빌드 파일의 글만 읽고 명령을 돌리지 않는다. */
export interface Library {
  readonly name: string;
  /** 빌드 파일에 적힌 버전(범위 기호는 뗀다). 찾지 못하면 null. */
  readonly version: string | null;
  /** 볼 문서를 미리 정해 둔 라이브러리의 Context7 ID. */
  readonly docsId: string | null;
  /** 서로 다른 버전과 그것이 적힌 첫 빌드 파일. 한 저장소에 Vue 2 와 Vue 3 이 함께 있을 수 있다. */
  readonly places: readonly { readonly version: string; readonly file: string }[];
}

const DEPTH = 3;
const MAX_READ = 40;
const BUILD_FILE = /(^|\/)(pom\.xml|build\.gradle(\.kts)?|settings\.gradle(\.kts)?|gradle\.properties|libs\.versions\.toml|package\.json)$/;

const BOOT = 'org.springframework.boot';

interface JvmLibrary {
  readonly name: string;
  readonly docsId: string | null;
  /** `그룹:이름`. Gradle 플러그인은 `그룹:` 만 쓴다. */
  readonly artifacts: readonly string[];
}

const JVM: readonly JvmLibrary[] = [
  {
    name: 'Spring Boot',
    docsId: '/spring-projects/spring-boot',
    artifacts: [`${BOOT}:spring-boot-starter-parent`, `${BOOT}:spring-boot-dependencies`, `${BOOT}:`, `${BOOT}:spring-boot-starter`],
  },
  { name: 'Spring Framework', docsId: null, artifacts: ['org.springframework:spring-webmvc', 'org.springframework:spring-context'] },
  { name: 'MyBatis', docsId: '/mybatis/mybatis-3', artifacts: ['org.mybatis:mybatis'] },
  { name: 'MyBatis Spring Boot Starter', docsId: null, artifacts: ['org.mybatis.spring.boot:mybatis-spring-boot-starter'] },
  { name: 'Elasticsearch Java client', docsId: '/elastic/elasticsearch-java', artifacts: ['co.elastic.clients:elasticsearch-java'] },
  {
    name: 'Elasticsearch High Level REST client',
    docsId: null,
    artifacts: ['org.elasticsearch.client:elasticsearch-rest-high-level-client'],
  },
];

const NODE: Readonly<Record<string, string>> = {
  vue: 'Vue',
  'vue-router': 'Vue Router',
  vuex: 'Vuex',
  pinia: 'Pinia',
  vuetify: 'Vuetify',
  'element-ui': 'Element UI',
  nuxt: 'Nuxt',
  react: 'React',
  next: 'Next.js',
  axios: 'axios',
  typescript: 'TypeScript',
};

/** Vue 는 이름으로 찾으면 소스 저장소가 나와 주의점 설명이 빠진다. Vue 2 는 안내서를 정해 둔다. */
const nodeDocs = (pkg: string, version: string | null): string | null =>
  pkg === 'vue' && version?.startsWith('2') === true ? '/vuejs/v2.vuejs.org' : null;

const VERSION = /^v?\d[\w.+-]*$/;

export async function detectLibraries(root: string): Promise<Library[]> {
  const files = (await listFiles(root, DEPTH, (p) => BUILD_FILE.test(p))).slice(0, MAX_READ);
  const texts = await Promise.all(files.map(async (f) => ({ file: f, text: await readFile(join(root, f), 'utf8').catch(() => '') })));
  const found = new Map<string, Library>();
  const add = (name: string, version: string | null, docsId: string | null, file: string) => {
    const before = found.get(name);
    if (version === null) {
      if (before === undefined) {
        found.set(name, { name, version, docsId, places: [] });
      }
    } else if (before === undefined || before.version === null) {
      found.set(name, { name, version, docsId, places: [{ version, file }] });
    } else if (!before.places.some((p) => p.version === version)) {
      found.set(name, { ...before, places: [...before.places, { version, file }] });
    }
  };
  const jvm = texts.filter((t) => !t.file.endsWith('package.json')).map((t) => ({ ...t, text: withoutComments(t.file, t.text) }));
  const values = variables(jvm);
  for (const lib of JVM) {
    for (const artifact of lib.artifacts) {
      for (const { file, text } of jvm) {
        const raw = file.endsWith('pom.xml') ? inPom(text, artifact) : inGradle(text, artifact);
        if (raw !== undefined) {
          add(lib.name, resolved(raw, values), lib.docsId, file);
        }
      }
    }
  }
  for (const { file, text } of texts.filter((t) => t.file.endsWith('package.json'))) {
    for (const [pkg, range] of Object.entries(dependencies(text))) {
      const name = Object.hasOwn(NODE, pkg) ? NODE[pkg]! : null;
      if (name !== null) {
        const version = /\d[\w.+-]*/.exec(range)?.[0] ?? null;
        add(name, version, nodeDocs(pkg, version), file);
      }
    }
  }
  for (const { name, version, file } of await otherLibraries(root, await listFiles(root, DEPTH, (p) => OTHER_LIBRARY_FILE.test(p)))) {
    add(name, version, null, file);
  }
  return [...found.values()];
}

function withoutComments(file: string, text: string): string {
  return file.endsWith('pom.xml') ? text.replace(/<!--[\s\S]*?-->/g, '') : text.replace(/^\s*(\/\/|#).*$/gm, '');
}

/** 버전을 담은 이름: pom 의 `<properties>`, Gradle 의 `이름 = '값'`, `gradle.properties`, 버전 목록의 `[versions]`. */
function variables(files: readonly { readonly file: string; readonly text: string }[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const { file, text } of files) {
    const pattern = file.endsWith('pom.xml')
      ? /<([\w.-]+)>\s*([^<>\s]+)\s*<\/\1>/g
      : /(?:^|[\s,([{])["']?([\w.-]+)["']?\s*[=:]\s*["']?(\d[\w.+-]*)["']?/gm;
    for (const m of text.matchAll(pattern)) {
      if (VERSION.test(m[2]!) && !out.has(m[1]!)) {
        out.set(m[1]!, m[2]!);
      }
    }
  }
  return out;
}

/** `undefined` 는 쓰지 않는다는 뜻, 빈 글은 쓰지만 버전이 적혀 있지 않다는 뜻이다. */
function inPom(text: string, artifact: string): string | undefined {
  const [group, name] = artifact.split(':') as [string, string];
  if (name === '') {
    return undefined;
  }
  for (const m of text.matchAll(/<(parent|dependency)>([\s\S]*?)<\/\1>/g)) {
    const body = m[2]!;
    if (tag(body, 'groupId') === group && tag(body, 'artifactId') === name) {
      return tag(body, 'version') ?? '';
    }
  }
  return undefined;
}

const tag = (xml: string, name: string): string | null => new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(xml)?.[1] ?? null;

function inGradle(text: string, artifact: string): string | undefined {
  const [group, name] = artifact.split(':') as [string, string];
  const g = escape(group);
  // 플러그인: `id 'org.springframework.boot' version '3.5.1'`, 버전 목록의 `{ id = "…", version.ref = "…" }`
  const at =
    name === '' ? new RegExp(`\\bid\\s*[(=]?\\s*["']${g}["']\\)?([^\\n]*)`) : new RegExp(`["']${g}:${escape(name)}(?=[:"'])([^\\n]*)`);
  const rest = at.exec(text)?.[1];
  if (rest === undefined) {
    return undefined;
  }
  const direct = /^:([^"'\s]+)["']/.exec(rest)?.[1];
  const ref = /version\.ref\s*=\s*["']([\w.-]+)["']/.exec(rest)?.[1];
  return direct ?? (ref === undefined ? /version\s*[=(]?\s*["']?([^"'\s)]+)/.exec(rest)?.[1] : `\${${ref}}`) ?? '';
}

function resolved(raw: string, values: ReadonlyMap<string, string>): string | null {
  const name = /^\$\{?([\w.-]+)\}?$/.exec(raw)?.[1];
  // `${rootProject.ext.bootVersion}` 처럼 앞이 붙은 이름은 마지막 조각으로도 찾는다
  const value = name === undefined ? (values.get(raw) ?? raw) : (values.get(name) ?? values.get(name.split('.').at(-1)!) ?? '');
  return VERSION.test(value) ? value.replace(/^v/, '') : null;
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function dependencies(text: string): Record<string, string> {
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const all = ['devDependencies', 'dependencies'].flatMap((k) => Object.entries(Object(json[k]) as Record<string, unknown>));
    return Object.fromEntries(all.filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}
