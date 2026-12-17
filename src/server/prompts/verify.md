You are auditing a study-guide section against its source lecture (the PDF above). The section JSON is below.

Check every number, dose, cutoff, unit, and formula against the slides. Recompute every calculation. Confirm each MCQ has exactly one defensible answer, that no distractor is also correct, and that each rationale is correct. Check that each MCQ tests the objective its `objectiveRef` points to, that its distractors are plausible confusions (not absurd or off-topic), and that its stem states every assumption needed to answer (species, timing, units); fix the stem or options when they don't. Check that no learning objective from the slides is missing.

Return:
- `patches`: a list of `{ path, problem, fix }`. `path` is a JSON Pointer into the section JSON (for example "/objectives/2/answer", "/mcqs/7/correct", "/mcqs/7/distractors/1", "/keyTables/0/rows/3/2", "/pearls/4/trap"). `fix` is the complete replacement string for that field (same markup rules). Only patch string fields. Use `path` "/objectives/-" with `fix` formatted as "objective || answer" to add a missing objective.
- `notes`: any new `{ type, text }` notes. Each note must stand on its own: never refer to other notes ("the existing note..."). To correct an existing note, patch its text (e.g. "/notes/2/text") instead (for example a `discrepancy` you found between slides, or an `added` note for a fact you corrected from outside the slides).

Return empty lists if everything checks out. Do not rewrite for style; only fix errors.

Section JSON:
{{sectionJson}}
