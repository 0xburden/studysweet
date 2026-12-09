Below are {{lectureCount}} study-guide sections (JSON), one per lecture, in the order the student arranged them. Produce the guide-level fields as JSON:

- `title`: "<topic>: Exam Study Guide" (for example "CKD, Proteinuria and Hypertension: Exam Study Guide").
- `shortTitle`: the topic part only (used in the page footer).
- `subtitle`: one line such as "{{courseLabelHint}}{{lectureCount}} lectures: CKD → Proteinuria → Hypertension | {{mcqTotal}} MCQs".
- `sourceCredit`: who the slides are by, for a footer that reads "Based on <sourceCredit> lecture slides" (for example "Drs. Rayhel and Acierno").
- `cover`: {{coverRule}}
- `notes`: cross-lecture discrepancies only (for example two lectures recommending different first-line drugs). Say which to use on the exam. Empty list if none.

Every table row must have exactly as many cells as the table has columns.

Sections:
{{sectionsJson}}
