import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { afterEach, beforeEach, expect, test } from 'bun:test';

import { detectLibraries } from '../src/skill/libraries.ts';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'libraries-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const put = (path: string, text: string) => {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
};
const found = async () => Object.fromEntries((await detectLibraries(root)).map((l) => [l.name, [l.version, l.docsId]]));

const dependency = (group: string, name: string, version?: string) =>
  `<dependency>\n<groupId>${group}</groupId>\n<artifactId>${name}</artifactId>${version === undefined ? '' : `<version>${version}</version>`}</dependency>`;

test('pom.xml: 부모, 직접 적은 버전, 상위 모듈의 속성, 버전 없는 의존', async () => {
  put(
    'pom.xml',
    `<project><!-- ${dependency('co.elastic.clients', 'elasticsearch-java', '1.0')} --><parent><groupId>org.springframework.boot</groupId>
     <artifactId>spring-boot-starter-parent</artifactId><version>3.5.4</version></parent>
     <properties><mybatis.version>3.5.13</mybatis.version></properties></project>`,
  );
  put(
    'api/pom.xml',
    dependency('org.mybatis', 'mybatis', '${mybatis.version}') + dependency('org.springframework.boot', 'spring-boot-starter'),
  );
  expect(await found()).toEqual({
    'Spring Boot': ['3.5.4', '/spring-projects/spring-boot'],
    MyBatis: ['3.5.13', '/mybatis/mybatis-3'],
  });
});

test('Gradle: 플러그인, 문자열 의존, 변수', async () => {
  put(
    'build.gradle',
    `buildscript { ext { esVersion = '8.15.0' } }
plugins {
  id 'org.springframework.boot' version '2.7.18'
}
dependencies {
  // implementation 'org.mybatis:mybatis:1.0'
  implementation "co.elastic.clients:elasticsearch-java:\${esVersion}"
  implementation 'org.mybatis.spring.boot:mybatis-spring-boot-starter:2.3.1'
}`,
  );
  expect(await found()).toEqual({
    'Spring Boot': ['2.7.18', '/spring-projects/spring-boot'],
    'Elasticsearch Java client': ['8.15.0', '/elastic/elasticsearch-java'],
    'MyBatis Spring Boot Starter': ['2.3.1', null],
  });
});

test('Gradle 버전 목록과 Kotlin DSL', async () => {
  put(
    'gradle/libs.versions.toml',
    `[versions]\nspring-boot = "4.0.1"\n[libraries]\nmybatis = { module = "org.mybatis:mybatis", version = "3.5.19" }\n[plugins]\nboot = { id = "org.springframework.boot", version.ref = "spring-boot" }\n`,
  );
  expect(await found()).toEqual({
    'Spring Boot': ['4.0.1', '/spring-projects/spring-boot'],
    MyBatis: ['3.5.19', '/mybatis/mybatis-3'],
  });
  rmSync(join(root, 'gradle'), { recursive: true });
  put('build.gradle.kts', 'plugins {\n  id("org.springframework.boot") version "3.4.0"\n}\n');
  expect(await found()).toEqual({ 'Spring Boot': ['3.4.0', '/spring-projects/spring-boot'] });
});

test('폴더마다 버전이 다르면 버전마다 적힌 파일을 함께 돌려준다', async () => {
  put('admin/package.json', '{"dependencies":{"vue":"2.7.16","axios":"1.7.0"}}');
  put('admin2/package.json', '{"dependencies":{"vue":"2.7.16","axios":"latest"}}');
  put('shop/package.json', '{"dependencies":{"vue":"^3.5.0"}}');
  const places = Object.fromEntries((await detectLibraries(root)).map((l) => [l.name, l.places]));
  expect(places).toEqual({
    Vue: [
      { version: '2.7.16', file: 'admin/package.json' },
      { version: '3.5.0', file: 'shop/package.json' },
    ],
    axios: [{ version: '1.7.0', file: 'admin/package.json' }],
  });
});

test('package.json: Vue 2와 Vue 3를 구분하고, 버전이 아닌 값은 비운다', async () => {
  put(
    'web/package.json',
    '{"dependencies":{"vue":"^2.7.16","axios":"latest","left-pad":"1.0.0"},"devDependencies":{"typescript":"~5.9.2"}}',
  );
  expect(await found()).toEqual({ Vue: ['2.7.16', '/vuejs/v2.vuejs.org'], axios: [null, null], TypeScript: ['5.9.2', null] });
  put('web/package.json', '{"dependencies":{"vue":"^3.5.0"}}');
  expect(await found()).toEqual({ Vue: ['3.5.0', null] });
  put('web/package.json', '{ 깨진 JSON');
  expect(await found()).toEqual({});
});
