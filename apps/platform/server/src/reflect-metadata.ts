/**
 * `main.ts` 가 가장 먼저 가져온다. 실행 파일로 묶으면 Bun(1.3.14 실측)이 CommonJS 인 reflect-metadata 를 ES 모듈들보다 나중에 돌려,
 * `@simplewebauthn/server` 안의 tsyringe 가 멈춘다. ES 모듈인 이 파일을 거치면 적은 순서대로 돈다.
 */
import 'reflect-metadata';
