Here is one lecture PDF. This is QUIZ-ONLY mode: produce practice questions, not a study guide. Return JSON with:

1. `title` (the lecture title from the title slide), `shortTitle` (a 1 to 2 word label, e.g. "CKD"), and `lecturer` (name and credentials as shown, or null).
2. `objectives`: the lecture's learning objectives, in order, each as one short line (no answers). If the deck has no objectives slide, list its main section topics instead and set `objectivesKind` to "coreTopics" (else "objectives"). These are used to spread the questions across the lecture; they are not shown to the student.
3. `mcqs`: exactly {{mcqCount}} MCQs that cover every objective roughly in proportion, following the MCQ rules. Mix recall with short clinical vignettes and applied questions. Include any case or practice questions from the deck as vignettes. Set `objectiveRef` to the 0-based index of the objective each question tests.
4. `notes`: every slide discrepancy, typo you corrected, fact you added beyond the slides, or unreadable slide that affects what the correct answer is (same rules as always: flag, don't silently fix).
{{pageRangeNote}}
Each question should test a different fact or skill: no two questions may hinge on the same fact (vary what is asked, not just the wording). Write the questions so each one stands alone (a student sees one at a time, without the slides). Do not test trivia such as slide numbers or the lecturer's name.
