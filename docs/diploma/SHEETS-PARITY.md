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
| SP-09 | КП average formula | 1-1b | `parity/kp-average.spec.ts` | [x] 1 |
| SP-10 | Several teachers see changes live | 1-1b | `parity/live-refresh.spec.ts` | [x] 1 |
| SP-11 | Attendance from the phone | 1-2b | `parity/phone-roll-call.spec.ts` | [x] 1 |
| SP-12 | Row average and absence count columns | 2-1b | `parity/row-average.spec.ts` | [x] 2 |
| SP-13 | Ctrl+F search | 2-1b | `parity/search.spec.ts` | [x] 2 |
| SP-14 | Cell comments | 2-1b | `parity/comments.spec.ts` | [x] 2 |
| SP-15 | «Вивантажити у Sheets» read-only (group XLSX) | 2-7a, 2-1b | `parity/export-sheets.spec.ts` | [x] 2 |
| SP-16 | Grade from the phone | 2-2 | `parity/phone-grading.spec.ts` | [x] 2 |
| SP-17 | Semester final formula | 3-1b | `parity/finals.spec.ts` | [x] 3 |
| SP-18 | Lock the sheet after the session | 3-1b | `parity/lock.spec.ts` | [x] 3 |
| SP-19 | Bring an old Sheets journal in | 3-5b (Later) | `parity/sheets-import.spec.ts` | [x] 3 |
| SP-20 | The active cell is obvious (frame, row and column lit), double-click edits, the sheet's grade scale guides typing | 1f-2 | `parity/active-cell.spec.ts` | [x] 1f |
| SP-21 | A cell comment reads like a note: corner mark, shown on hover, focus or long press, with author and time | 1f-2 | `parity/cell-notes.spec.ts` | [x] 1f |
| SP-22 | Fill a whole column with a colour; the legend says what the colour means | 1f-2 | `parity/column-colour.spec.ts` | [x] 1f |
| SP-23 | The topic of a pair lives in its column header (tooltip, details, edit) | 1f-2 | `parity/pair-topic.spec.ts` | [x] 1f |
| SP-24 | Look at the group's other sheets, read only | 1f-2 | `parity/group-sheets.spec.ts` | [x] 1f |

Notes:

- «phase 1a» items already work in the gradebook; lane 0b-6b writes their specs against the existing grid.
- SP-15 is read-only: the per-group XLSX (J-07) opens in Google Sheets with a frozen header, a legend and real
  numbers; there is no live two-way sync.
- SP-19 is a Later lane (3-5b); in MVP-only mode it stays unticked.
- Integration 3 (2026-12-13): SP-17…SP-19 green on `desktop` and `phone-390`. SP-02's out-of-scale case types 13:
  «55» or «99» on a scale where the digit fits is read as a typo and the editor offers 5 or 9 instead (3-1b).
- SP-20…SP-24 come from the owner's feedback of 2026-11-20 (`OWNER-FEEDBACK-2026-11-20.md`, wave 1f). SP-02's
  out-of-scale case now stops in the editor (the sheet's scale is known to the client) instead of a server refusal.
  SP-14 (editing comments, 2-1b) stays separate from SP-21 (reading them as notes).
- Specs use synthetic data from the MSW mocks (Vite) or the diploma seed (stand); never a real college journal.
