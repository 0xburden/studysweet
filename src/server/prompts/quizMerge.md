Below are {{partCount}} partial quiz drafts, each made from consecutive page ranges of ONE lecture ("{{fileName}}", {{totalPages}} pages). Merge them into a single quiz draft as JSON.

- `objectives`: the real learning objectives if any part found them (`objectivesKind` "objectives"), else the merged core topics, deduplicated and in lecture order.
- `mcqs`: choose exactly {{mcqCount}} MCQs from the parts, covering the objectives in proportion, with no duplicate or near-duplicate questions. Re-number `objectiveRef` against the merged objectives. Do not rewrite questions except to fix an error.
- `notes`: keep all notes, deduplicated.
- Do not invent facts that are not in the parts.

Partial drafts (JSON):
{{partsJson}}
