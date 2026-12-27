import { Section } from '../../ui/parts.tsx';
import { Asks } from './Asks.tsx';
import { Routines } from './Routines.tsx';
import { Spaces } from './Spaces.tsx';

/** 대화: 작업 공간, 코드 조사, 예약한 조사(루틴) */
export function Talks() {
  return (
    <>
      <Section title="작업 공간">
        <Spaces />
      </Section>
      <Section
        title="조사"
        aside={
          <a className="btn plain" href="#/dev/ask/new">
            새 조사
          </a>
        }
      >
        <Asks />
      </Section>
      <Section title="루틴">
        <Routines />
      </Section>
    </>
  );
}
