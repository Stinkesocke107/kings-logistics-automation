# Kings Statistics original recovery review (read-only)
The actual main history on 2 December 2026 has 81 dated records, with November 1–18 present and November 19–30 absent. Latest statistics-file commit on main: 816ca6fb6ed1e1960a05ce29cfca2558e5ecefc8, 18 November 2026. Monthly report run 46832068379 correctly failed incomplete UTC coverage. No missing day is reconstructed or represented as zero.
 
Run from a trusted checkout:
```sh
node kings-statistics-recovery-review.js 2026-11 data/statistics.json
node kings-statistics-recovery-review.js 2026-11 data/statistics.json /protected/recovered/statistics.json
```
Only use independently verified original backup candidates recovered in an isolated directory; do not pass unrelated private files. Existing source validation is reused. Identical candidate day records are deduplicated; conflicting versions (including conflicts with current history) require human review. Result prints dates and counts only, never raw samples or file paths. Exit 0 = existing date coverage, 2 = missing/conflicting/candidate-only evidence, 1 = invalid input. Even exit 0 does not certify publication or authentic source provenance. The tool writes nothing and must not be used to bypass existing Monthly verifier. Candidate evidence cannot be auto-promoted, no changes to historical state, no invented observations.
 
The GitHub repository history does not contain later statistics-file changes; separately retained protected backups or external original data could still contain evidence. Their contents were not independently inspected by this change.
