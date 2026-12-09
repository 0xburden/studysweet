Here is one lecture PDF. Produce one lecture section as JSON.

1. Find the learning objectives slide and answer every objective, in order, in `objectives` (Objective | Precise answer), with `objectivesKind` = "objectives". If the deck has no objectives slide, use the lecture's section headings as core topics instead, set `objectivesKind` = "coreTopics", and add a note saying the deck has no objectives slide.
2. `title` is the lecture title from the title slide. `shortTitle` is a 1 to 2 word label for it (for example "CKD", "Proteinuria"). `lecturer` is the lecturer's name and credentials as shown, or null.
3. Answer any cases or practice questions in the deck in `cases` (put the patient/case facts in `case`, the question asked in `question`, and the worked answer in `answer`). Set `casesTitle` to a short heading such as "IRIS practice cases from the slides (worked)", or null if there are no cases.
4. Write exactly {{mcqCount}} MCQs.{{mcqZeroNote}}
5. `rapidReview`: one line per must-know fact for the night before the exam (`topic` is 1 to 3 words, `fact` is one short line).
6. Every table row must have exactly as many cells as the table has columns. Use "" for an empty cell.
{{pageRangeNote}}
# Style examples (match this tone and compactness)

Objective row:
- objective: "Apply IRIS staging and substaging"
- answer: "Only stage **chronic, stable, renal** disease (not pre-renal azotemia, not AKI). **Stage** by creatinine + SDMA (higher stage wins). **Substage** by UPC (renal proteinuria confirmed) and SBP (repeatable: separate days or ≥2 h apart)."

Clinical pearl row:
- topic: "Creatinine"
- pearl: "From muscle; ↑ in Greyhounds/Birmans, ↓ with cachexia."
- trap: "Late CKD creatinine underestimates stage: use SDMA."

Key table (comparison style):
- title: "IRIS stage by creatinine / SDMA"
- columns: ["Stage", "Dog creat (mg/dL) / SDMA", "Cat creat (mg/dL) / SDMA", "Notes"]
- rows: [["I", "<1.4 / <18", "<1.6 / <18", "Non-azotemic + other evidence of kidney disease"], ...]

Know-for-the-exam bullet: "Hypokalemia → K citrate; acidosis with normal/high K → NaHCO_{3}."

MCQ:
- stem: "A 14-year-old cat has creatinine 2.0 mg/dL and SDMA 30 µg/dL with USG 1.014. IRIS stage?"
- correct: "Stage III"
- distractors: ["Stage I", "Stage IV", "Stage II"]
- rationale: "Creatinine says II, SDMA (26–38) says III: assign the higher stage."

Rapid review line: topic "IRIS staging", fact "Stage only chronic, stable, renal disease; creatinine + SDMA, higher stage wins."
