import type { Mcq } from '@/lib/guide-schema';
import { LETTERS } from '@/lib/guide-schema';
import { stripEmphasis } from '@/lib/richtext';
import { RichText } from './RichText';

/** Practice MCQs (CSS columns; each question kept together) with an optional answer key. */
export function McqGrid({
  mcqs,
  heading,
  answerKeyHeading,
  includeAnswerKey,
  breakBefore = true,
}: {
  mcqs: Mcq[];
  heading: string;
  answerKeyHeading: string;
  includeAnswerKey: boolean;
  breakBefore?: boolean;
}) {
  return (
    <section className={breakBefore ? 'g-break' : undefined}>
      <h2>{heading}</h2>
      <div className="g-mcqs">
        {mcqs.map((q, i) => (
          <div className="g-mcq" key={i}>
            <p className="g-mcq-stem">
              <span className="g-mcq-num">{i + 1}.</span> <RichText text={stripEmphasis(q.stem)} />
            </p>
            <ol>
              {q.options.map((o, j) => (
                <li key={j}>
                  <span className="g-mcq-letter">{LETTERS[j]}.</span>
                  <RichText text={stripEmphasis(o)} />
                </li>
              ))}
            </ol>
          </div>
        ))}
        {includeAnswerKey ? <AnswerKey mcqs={mcqs} heading={answerKeyHeading} /> : null}
      </div>
    </section>
  );
}

export function AnswerKey({ mcqs, heading }: { mcqs: Mcq[]; heading: string }) {
  return (
    <div className="g-answer-key">
      <h2>{heading}</h2>
      <div className="g-table-wrap">
        <table className="g-table">
          <tbody>
            {mcqs.map((q, i) => (
              <tr key={i}>
                <td className="g-col-key">
                  {i + 1}. {q.answer}
                </td>
                <td>
                  <RichText text={q.rationale} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
