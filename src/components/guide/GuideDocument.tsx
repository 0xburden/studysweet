import type { RenderConfig } from '@/lib/config';
import type { Guide, LectureSection, Note } from '@/lib/guide-schema';
import { Banner } from './Banner';
import { CalloutBox } from './CalloutBox';
import { DataTable } from './DataTable';
import { McqGrid } from './McqGrid';
import { RichText } from './RichText';
import { objectiveAnchor, objectiveIdsFor } from '@/lib/objectives';

const NOTE_LABEL: Record<Note['type'], string> = {
  correction: 'Corrected',
  discrepancy: 'Discrepancy',
  added: 'Added beyond the slides',
  unreadable: 'Unreadable',
  coverage: 'Coverage',
};

export function allNotes(guide: Guide): Array<Note & { lecture: string | null }> {
  return [
    ...guide.notes.map((n) => ({ ...n, lecture: null })),
    ...guide.lectures.flatMap((l) => l.notes.map((n) => ({ ...n, lecture: l.shortTitle }))),
  ];
}

function LectureBlock({
  lec,
  index,
  single,
  render,
  breakBefore,
}: {
  lec: LectureSection;
  index: number;
  single: boolean;
  render: RenderConfig;
  breakBefore: boolean;
}) {
  const label = single ? lec.shortTitle : `Lecture ${index + 1} (${lec.shortTitle})`;
  return (
    <section className={breakBefore ? 'g-lecture g-break' : 'g-lecture'}>
      {single ? null : <Banner title={`Lecture ${index + 1}: ${lec.title}`} subtitle={lec.lecturer} />}

      <h2>{lec.objectivesKind === 'objectives' ? 'Learning objectives answered' : 'Core topics answered'}</h2>
      {lec.objectivesKind === 'coreTopics' ? (
        <p className="g-caption" style={{ marginTop: 0 }}>
          This deck has no learning-objectives slide; these topics come from the lecture&apos;s sections.
        </p>
      ) : null}
      <DataTable
        columns={[{ label: lec.objectivesKind === 'objectives' ? 'Objective' : 'Topic', className: 'g-col-narrow' }, 'Precise answer']}
        rows={lec.objectives.map((o, i) => [`${i + 1}. ${o.objective}`, o.answer])}
        rowIds={objectiveIdsFor(lec).map(objectiveAnchor)}
      />

      {lec.keyTables.map((t, i) => (
        <div key={i}>
          <h2>{t.title}</h2>
          <DataTable columns={t.columns} rows={t.rows} caption={t.caption} />
        </div>
      ))}

      {lec.cases.length > 0 ? (
        <>
          <h2>{lec.casesTitle || 'Cases from the slides (worked)'}</h2>
          {lec.cases.every((c) => !c.question.trim()) ? (
            <DataTable
              columns={[{ label: 'Case', className: 'g-col-narrow' }, 'Answer']}
              rows={lec.cases.map((c) => [c.case, c.answer])}
            />
          ) : (
            <DataTable
              columns={[{ label: 'Case', className: 'g-col-narrow' }, 'Question', 'Answer']}
              rows={lec.cases.map((c) => [c.case, c.question, c.answer])}
            />
          )}
        </>
      ) : null}

      {lec.pearls.length > 0 ? (
        <>
          <h2>Clinical pearls</h2>
          <DataTable
            columns={[{ label: 'Topic', className: 'g-col-narrow' }, 'Pearl', 'Exam trap']}
            rows={lec.pearls.map((p) => [p.topic, p.pearl, p.trap])}
          />
        </>
      ) : null}

      {lec.supplementBox ? <CalloutBox title={lec.supplementBox.title} bullets={lec.supplementBox.bullets} /> : null}

      {lec.knowForExam.length > 0 ? (
        <CalloutBox title={`Know for the exam: ${lec.shortTitle}`} bullets={lec.knowForExam} />
      ) : null}

      {lec.mcqs.length > 0 ? (
        <McqGrid
          mcqs={lec.mcqs}
          heading={`${label}: ${lec.mcqs.length} practice MCQs`}
          answerKeyHeading={`Answer key: ${lec.shortTitle}`}
          includeAnswerKey={render.includeAnswerKey}
        />
      ) : null}
    </section>
  );
}

/**
 * The whole study guide. Server-safe (no hooks): used by the viewer tab and
 * by /print/[id], so the preview and the PDF match.
 */
export function GuideDocument({ guide, render }: { guide: Guide; render: RenderConfig }) {
  if (guide.config.output === 'quiz') return <QuizDocument guide={guide} render={render} />;
  const single = guide.lectures.length === 1;
  const reviewRows = guide.lectures.flatMap((l) => l.rapidReview.map((r) => ({ lecture: l.shortTitle, ...r })));
  const notes = allNotes(guide);

  return (
    <article
      className="g-doc"
      data-theme={render.theme}
      data-density={render.density}
      data-mcq-cols={render.mcqColumns}
    >
      <section className="g-cover">
        <Banner title={guide.title} subtitle={guide.subtitle} />
        {guide.cover ? (
          <>
            <h2>{guide.cover.heading}</h2>
            <DataTable
              columns={guide.cover.table.columns.map((c, i) => (i === 0 ? { label: c, className: 'g-col-narrow' } : c))}
              rows={guide.cover.table.rows}
              caption={guide.cover.table.caption}
            />
          </>
        ) : null}
      </section>

      {guide.lectures.map((lec, i) => (
        <LectureBlock
          key={i}
          lec={lec}
          index={i}
          single={single}
          render={render}
          breakBefore={!single || i > 0}
        />
      ))}

      {reviewRows.length > 0 ? (
        <section className="g-break">
          <Banner title="Things to Remember: Night-Before Rapid Review" subtitle="One line per must-know fact, in lecture order" />
          {single ? (
            <DataTable
              columns={[{ label: 'Topic', className: 'g-col-narrow' }, 'Remember this']}
              rows={reviewRows.map((r) => [r.topic, r.fact])}
            />
          ) : (
            <DataTable
              columns={[{ label: 'Lecture', className: 'g-col-narrow' }, { label: 'Topic', className: 'g-col-narrow' }, 'Remember this']}
              rows={reviewRows.map((r) => [r.lecture, r.topic, r.fact])}
            />
          )}
          <SourceNotes notes={notes} />
        </section>
      ) : (
        <SourceNotes notes={notes} />
      )}
    </article>
  );
}

/** Quiz-only output: title banner, then each lecture's questions + answer key, then notes. */
function QuizDocument({ guide, render }: { guide: Guide; render: RenderConfig }) {
  const single = guide.lectures.length === 1;
  return (
    <article className="g-doc" data-theme={render.theme} data-density={render.density} data-mcq-cols={render.mcqColumns}>
      <Banner title={guide.title} subtitle={guide.subtitle} />
      {guide.lectures.map((lec, i) =>
        lec.mcqs.length > 0 ? (
          <McqGrid
            key={i}
            mcqs={lec.mcqs}
            breakBefore={i > 0}
            heading={single ? `${lec.mcqs.length} practice questions` : `Lecture ${i + 1}: ${lec.title} (${lec.mcqs.length} questions)`}
            answerKeyHeading={`Answer key${single ? '' : `: ${lec.shortTitle}`}`}
            includeAnswerKey={render.includeAnswerKey}
          />
        ) : null,
      )}
      <SourceNotes notes={allNotes(guide)} />
    </article>
  );
}

function SourceNotes({ notes }: { notes: Array<Note & { lecture: string | null }> }) {
  if (notes.length === 0) return null;
  return (
    <footer className="g-notes">
      <p>
        <span className="g-note-type">Source notes.</span> Corrections, flags, additions beyond the slides, and unreadable
        material:
      </p>
      {notes.map((n, i) => (
        <p key={i}>
          <span className="g-note-type">
            {NOTE_LABEL[n.type]}
            {n.lecture ? ` (${n.lecture})` : ''}:
          </span>{' '}
          <RichText text={n.text} />
        </p>
      ))}
    </footer>
  );
}
