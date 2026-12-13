import { describe, expect, test } from 'bun:test';

import { ago, authorsText, duration, fileSize, inParens, looksAbsolute, looksDomain, metricValue, pad3, span, stripKind, urlHost } from '../src/lib/format.ts';

describe('format', () => {
  test('실험 번호는 3자리', () => {
    expect(pad3(1)).toBe('001');
    expect(pad3(42)).toBe('042');
    expect(pad3(1234)).toBe('1234');
  });

  test('걸린 시간은 「1분 20초」 꼴', () => {
    expect(duration(400)).toBe('1초 미만');
    expect(duration(45_000)).toBe('45초');
    expect(duration(80_000)).toBe('1분 20초');
    expect(duration(180_000)).toBe('3분');
    expect(duration(3_900_000)).toBe('1시간 5분');
    expect(duration(7_200_000)).toBe('2시간');
    expect(duration(null)).toBe('');
    expect(duration(-5)).toBe('');
  });

  test('시작과 끝 사이, 끝이 없으면 지금까지', () => {
    expect(span(1000, 81_000)).toBe('1분 20초');
    expect(span(0, null, 30_000)).toBe('30초');
    expect(span(null, 5000)).toBe('');
  });

  test('상대 시각', () => {
    const now = new Date(2026, 11, 13, 12, 0, 0).getTime();
    expect(ago(now - 10_000, now)).toBe('방금');
    expect(ago(now - 5 * 60_000, now)).toBe('5분 전');
    expect(ago(now - 3 * 3_600_000, now)).toBe('3시간 전');
    expect(ago(now - 30 * 3_600_000, now)).toBe('어제');
    expect(ago(now - 3 * 86_400_000, now)).toBe('3일 전');
    expect(ago(new Date(2026, 10, 2).getTime(), now)).toBe('11월 2일');
    expect(ago(new Date(2025, 4, 6).getTime(), now)).toBe('2025. 5. 6.');
    expect(ago(null, now)).toBe('');
  });

  test('파일 크기', () => {
    expect(fileSize(812)).toBe('812 B');
    expect(fileSize(12_595)).toBe('12.3 KB');
    expect(fileSize(4.1 * 1024 * 1024)).toBe('4.1 MB');
    expect(fileSize(300 * 1024 * 1024)).toBe('300 MB');
  });

  test('지표 값', () => {
    expect(metricValue(0.912345)).toBe('0.9123');
    expect(metricValue(12.3456)).toBe('12.35');
    expect(metricValue(3)).toBe('3');
    expect(metricValue(12345.67)).toBe('12,345.7');
  });

  test('작업 제목의 종류 라벨 떼기', () => {
    expect(stripKind('논문 분석: attention.pdf', '논문 분석')).toBe('attention.pdf');
    expect(stripKind('그냥 제목', '논문 분석')).toBe('그냥 제목');
  });

  test('저자 줄이기', () => {
    expect(authorsText([])).toBe('');
    expect(authorsText(['A', 'B'])).toBe('A, B');
    expect(authorsText(['A', 'B', 'C', 'D'])).toBe('A, B 외 2명');
  });

  test('절대 경로 모양', () => {
    expect(looksAbsolute('/Users/me/study')).toBe(true);
    expect(looksAbsolute('~/study')).toBe(true);
    expect(looksAbsolute('C:\\study')).toBe(true);
    expect(looksAbsolute('\\\\server\\share')).toBe(true);
    expect(looksAbsolute('study')).toBe(false);
    expect(looksAbsolute('./study')).toBe(false);
  });

  test('주소의 호스트(포트 포함, 소문자), 주소가 아니면 null', () => {
    expect(urlHost('https://arxiv.org/pdf/2401.00001')).toBe('arxiv.org');
    expect(urlHost('https://Files.Example.ORG:8443/a.pdf?q=1')).toBe('files.example.org:8443');
    expect(urlHost('http://127.0.0.1:8780/api/x')).toBe('127.0.0.1:8780');
    expect(urlHost('arxiv.org/pdf/1')).toBeNull();
    expect(urlHost('')).toBeNull();
  });

  test('도메인 모양은 서버 규칙과 같다', () => {
    expect(looksDomain('pypi.org')).toBe(true);
    expect(looksDomain('*.example.com')).toBe(true);
    expect(looksDomain('Files.PythonHosted.org')).toBe(true);
    expect(looksDomain('localhost')).toBe(false);
    expect(looksDomain('http://pypi.org')).toBe(false);
    expect(looksDomain('-bad.org')).toBe(false);
    expect(looksDomain('a.*.org')).toBe(false);
  });

  test('괄호 안에 넣는 이유는 끝 마침표를 뗀다(「(PDF 주소가 없습니다.).」 겹침 방지)', () => {
    expect(inParens('PDF 주소가 없습니다.')).toBe('(PDF 주소가 없습니다)');
    expect(inParens(' 403 Forbidden ')).toBe('(403 Forbidden)');
    expect(inParens('끝이 여러 개...')).toBe('(끝이 여러 개)');
    expect(inParens('  ')).toBe('');
    expect(`링크만 넣었습니다${inParens('PDF 주소가 없습니다.')}.`).toBe('링크만 넣었습니다(PDF 주소가 없습니다).');
  });
});
