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

test('Python: 잠금 파일의 버전이 먼저고, 위가 열린 범위는 버전을 비운다', async () => {
  put(
    'api/pyproject.toml',
    '[project]\nrequires-python = ">=3.11"\ndependencies = ["fastapi[standard]>=0.110", "pydantic>=1.10", "SQLAlchemy~=2.0.30"]\n',
  );
  put('api/uv.lock', '[[package]]\nname = "pydantic"\nversion = "2.9.2"\n\n[[package]]\nname = "pydantic-core"\nversion = "2.23.4"\n');
  put('web/requirements.txt', '# django==1.0\ndjango>=5.0,<6\ndjango-stubs==5.1\npytest==8.3.3  # 시험\n');
  put(
    'old/pyproject.toml',
    '[tool.poetry.dependencies]\npython = "^3.9"\nflask = "^2.3"\ncelery = {version = "~5.4", extras = ["redis"]}\n',
  );
  expect(await found()).toEqual({
    Pydantic: ['2.9.2', null],
    FastAPI: [null, null],
    SQLAlchemy: ['2.0.30', null],
    'Python(최저 버전)': ['3.11', null],
    Django: ['5.0', null],
    pytest: ['8.3.3', null],
    Flask: ['2.3', null],
    Celery: ['5.4', null],
  });
});

test('Go, Rust, Ruby, PHP, .NET', async () => {
  put('go/go.mod', 'module x\n\ngo 1.22\n\nrequire (\n\tgithub.com/labstack/echo/v4 v4.12.0\n\tgorm.io/gorm v1.25.0 // indirect\n)\n');
  put('rs/Cargo.toml', '[package]\nrust-version = "1.75"\n[dependencies]\naxum = "0.7"\ntokio = { version = "1", features = ["full"] }\n');
  put('rs/Cargo.lock', '[[package]]\nname = "tokio"\nversion = "1.40.0"\n');
  put('rb/Gemfile.lock', 'GEM\n  specs:\n    rails (7.1.3)\n      rack (>= 2)\n\nRUBY VERSION\n   ruby 3.3.6p108\n');
  put('php/composer.json', '{"require":{"php":"^8.2","laravel/framework":"^11.0"}}');
  put('php/composer.lock', '{"packages":[{"name":"laravel/framework","version":"v11.9.0"}]}');
  put('cs/A.csproj', '<Project><TargetFramework>net8.0</TargetFramework><PackageReference Include="xunit" Version="2.9.2" /></Project>');
  expect(Object.fromEntries(Object.entries(await found()).map(([k, v]) => [k, v[0]]))).toEqual({
    Tokio: '1.40.0',
    Laravel: '11.9.0',
    Go: '1.22',
    Echo: '4.12.0',
    Rust: '1.75',
    axum: '0.7',
    'Ruby on Rails': '7.1.3',
    Ruby: '3.3.6',
    PHP: '8.2',
    '.NET': '8.0',
    xUnit: '2.9.2',
  });
});
