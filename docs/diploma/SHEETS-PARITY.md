# Sheets parity checklist

One line per habit teachers have from the college's Google Sheets journal (ROADMAP §4.5, Appendix A). The lane
that delivers an item writes `web/e2e/parity/<spec>` (projects `desktop` and `phone-390`; until lane 0b-6b adds
`phone-390`, use `mobile`). Integration runs `npx playwright test e2e/parity` every wave and ticks the item when its
spec is green on the merged branch. Lane 5-2 adds the cross-role journeys on top.

Status: `[ ]` not yet proven, `[x]` spec green after Integration of the named wave. Add a habit as a new `SP-NN`
line (never renumber); an item that moves to another lane keeps its id.

| Id | Sheets habit | Delivered by | Spec | Status |
|---|---|---|---|---|
| SP-01 | Open the group/discipline sheet in two clicks | phase 1a | `parity/open-gradebook.spec.ts` (0b-6b writes it against phase 1a) | [x] 0b |
| SP-02 | Type grades with keyboard, Tab/Enter moves | phase 1a | `parity/keyboard-entry.spec.ts` (0b-6b) | [x] 0b |
| SP-03 | Paste a range from Excel/Sheets, fill down, undo | phase 1a | `parity/paste-fill-undo.spec.ts` (0b-6b) | [x] 0b |
| SP-04 | «н» marks and own column kinds (КР, МКР) | phase 1a | `parity/marks-columns.spec.ts` (0b-6b) | [x] 0b |
| SP-05 | Cell colours / labels as legend | phase 1a | `parity/labels.spec.ts` (0b-6b) | [x] 0b |
| SP-06 | Frozen names and header | phase 1a | `parity/frozen.spec.ts` (0b-6b) | [x] 0b |
| SP-07 | Change history of a cell | phase 1a | `parity/history.spec.ts` (0b-6b) | [x] 0b |
| SP-08 | Print the sheet | phase 1a | `parity/print.spec.ts` (0b-6b) | [x] 0b |
| SP-09 | КП average formula | 1-1b | `parity/kp-average.spec.ts` | [ ] |
| SP-10 | Several teachers see changes live | 1-1b | `parity/live-refresh.spec.ts` | [ ] |
| SP-11 | Attendance from the phone | 1-2b | `parity/phone-roll-call.spec.ts` | [ ] |
| SP-12 | Row average and absence count columns | 2-1b | `parity/row-average.spec.ts` | [ ] |
| SP-13 | Ctrl+F search | 2-1b | `parity/search.spec.ts` | [ ] |
| SP-14 | Cell comments | 2-1b | `parity/comments.spec.ts` | [ ] |
| SP-15 | «Вивантажити у Sheets» read-only (group XLSX) | 2-7a, 2-1b | `parity/export-sheets.spec.ts` | [ ] |
| SP-16 | Grade from the phone | 2-2 | `parity/phone-grading.spec.ts` | [ ] |
| SP-17 | Semester final formula | 3-1b | `parity/finals.spec.ts` | [ ] |
| SP-18 | Lock the sheet after the session | 3-1b | `parity/lock.spec.ts` | [ ] |
| SP-19 | Bring an old Sheets journal in | 3-5b (Later) | `parity/sheets-import.spec.ts` | [ ] |

Notes:

- «phase 1a» items already work in the gradebook; lane 0b-6b writes their specs against the existing grid.
- SP-15 is read-only: the per-group XLSX (J-07) opens in Google Sheets with a frozen header, a legend and real
  numbers; there is no live two-way sync.
- SP-19 is a Later lane (3-5b); in MVP-only mode it stays unticked.
- Specs use synthetic data from the MSW mocks (Vite) or the diploma seed (stand); never a real college journal.
