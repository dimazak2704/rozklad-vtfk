/** Що не дає застосувати розпорядження: повідомлення сервера щодо заголовка й рядків, як у параметрах програми. */
export function OrderProblems({ problems }: { problems: readonly string[] }) {
  if (problems.length === 0) return null;
  return (
    <ul aria-label="Що виправити" className="flex flex-col gap-1 text-ui font-medium text-danger">
      {problems.map((problem) => (
        <li key={problem}>{problem}</li>
      ))}
    </ul>
  );
}
