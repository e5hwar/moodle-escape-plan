# Certifications › CSV Upload: sample files

Drop each file into Create Certification › CSV Upload. Each one lands on the screen named below.

| File | Screen | What it shows |
|---|---|---|
| 01-success-template.csv | Add 8 Tasks | The downloadable template, byte for byte. 2 Courses & 2 Lessons; 3 new Tasks, 5 reused; every name has Spanish |
| 02-success-missing-spanish.csv | Add 5 Tasks | Translations warning: 1 Course and 2 Lessons have no Spanish name |
| 03-success-all-new.csv | Add 4 Tasks | No library matches: "4 new Tasks will be created", no "New:" list |
| 04-success-all-library.csv | Add 6 Tasks | Every Task reused, no Lessons. Loose spellings still match: case, extra spaces, "-" for "–", type aliases (hands on, xAPI Module, file, SCORM) |
| 05-success-single-task.csv | Add 1 Task | Singular copy: "All 1 Row Passed" |
| 06-success-reordered-columns.csv | Add 4 Tasks | Columns shuffled plus an unknown "Notes" column; Course/Lesson details on one row only |
| 07-errors-every-rule.csv | 10 Errors to Fix | One row per rule, in check order, with 3 passing rows between them |
| 08-errors-single.csv | 1 Error to Fix | Singular title |
| 09-errors-over-50.csv | 65 Errors to Fix | Footer: "Showing the first 50 of 65 rows with errors · 10 rows pass" |
| 10-fatal-empty.csv | Can't Read This File | "This file is empty." |
| 11-fatal-header-only.csv | Can't Read This File | Header but no Task rows |
| 12-fatal-wrong-header.csv | Can't Read This File | Header doesn't match the template |
| 13-fatal-not-a-csv.txt | Can't Read This File | Wrong file type (the template's content saved as .txt) |

07 row by row: 3 Course (EN) blank · 4 Missing Task Name · 5 Missing Task Type · 6 Invalid Task Type ("Video") · 7 Invalid Task Type ("ID Upload" can't be imported) · 8 Lesson (EN) blank while other Lesson columns are filled · 10 duplicate of row 9 · 11 type contradicts the library (OSHA 10 is xAPI) · 12 Course Description differs from row 2 · 13 Lesson (ES) differs from row 9.
