# Sheets parity specs

Each file here proves one habit from `docs/diploma/SHEETS-PARITY.md`: a teacher who used the college's Google
Sheets journal can do the same thing in the gradebook. File name = the `Spec` column of the checklist
(`kp-average.spec.ts` for SP-09).

Rules:

- One spec per checklist item; the first line of the `test.describe` title starts with the id: `SP-09 КП average`.
- Run on the `desktop` and `phone-390` projects (playwright.config.ts ignores `parity/**` on the other phones and the
  tablet).
  A habit that is desktop-only by design (keyboard paste) says so in the test and skips the phone project with
  `test.skip(isPhone, 'reason')`.
- Data comes from the MSW mocks (`VITE_USE_MOCKS=1`, `web/src/mocks`) with synthetic names only. Roles through
  `e2e/support/mock-auth.ts`. No real college journal, no network.
- Assert what the teacher sees (values, focus, toasts), not implementation details.
- The lane that delivers the item writes the spec and runs it on its own port:
  `PW_PORT=<lane port> npx playwright test e2e/parity/<file> --project=desktop --project=phone-390`.
- Helpers for the demo gradebook (ids, opening the grid, the frozen clock) live in `e2e/parity/support.ts`.
- Integration runs the whole folder every wave (`npx playwright test e2e/parity`) and ticks the item in the
  checklist when it is green on the merged branch.
