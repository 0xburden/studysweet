Below are {{partCount}} partial study-guide sections, each made from consecutive page ranges of ONE lecture ("{{fileName}}", {{totalPages}} pages). Merge them into a single lecture section as JSON.

- Use the real learning objectives if any part found them (`objectivesKind` "objectives"); answer each one using facts from all parts. Otherwise merge the core topics.
- Merge and deduplicate key tables, cases, pearls, know-for-the-exam bullets (respect the depth limits), rapid-review lines, and notes. Keep all notes.
- Choose exactly {{mcqCount}} MCQs from the parts, covering the objectives in proportion, with no duplicates. Re-number `objectiveRef` against the merged objectives.
- Do not invent facts that are not in the parts.

Partial sections (JSON):
{{partsJson}}
