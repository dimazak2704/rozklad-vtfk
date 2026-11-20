/**
 * ЗГЕНЕРОВАНІ студенти для мок-API журналу (PHASE-1-JOURNAL §11.10): справжніх списків груп у репозиторії
 * немає й не буде. Імена складено з поширених українських імен і прізвищ за індексом — це не реальні люди.
 */
import type { StudentFunding } from '@/api/types';

export interface StudentSeed {
  lastName: string;
  firstName: string;
  middleName: string;
  funding: StudentFunding;
}

// прізвища без роду (на -ко, -чук, -юк), щоб підходили і хлопцям, і дівчатам
const SURNAMES = [
  'Бондаренко', 'Ткачук', 'Кравченко', 'Олійник', 'Шевчук', 'Мельничук', 'Савченко', 'Поліщук', 'Гончаренко',
  'Лисенко', 'Марченко', 'Ковальчук', 'Руденко', 'Тимощук', 'Кушнір', 'Павлюк', 'Дячук', 'Романюк', 'Литвиненко',
  'Остапчук', 'Захарченко', 'Мартинюк', 'Гуменюк', 'Яковенко', 'Петрук',
] as const;

const MALE = ['Андрій', 'Богдан', 'Владислав', 'Дмитро', 'Максим', 'Назар', 'Олег', 'Тарас', 'Ярослав', 'Ігор', 'Віталій', 'Роман', 'Денис'] as const;
const FEMALE = ['Анна', 'Вікторія', 'Дарина', 'Ірина', 'Катерина', 'Оксана', 'Софія', 'Юлія', 'Марія', 'Олена', 'Тетяна', 'Наталія'] as const;
// по батькові: [чоловіче, жіноче]
const PATRONYMICS = [
  ['Олександрович', 'Олександрівна'],
  ['Петрович', 'Петрівна'],
  ['Іванович', 'Іванівна'],
  ['Сергійович', 'Сергіївна'],
  ['Миколайович', 'Миколаївна'],
  ['Васильович', 'Василівна'],
  ['Юрійович', 'Юріївна'],
  ['Володимирович', 'Володимирівна'],
] as const;

/** n згенерованих студентів (до 25 різних прізвищ), детерміновано. */
export function generatedStudents(count: number): StudentSeed[] {
  if (count > SURNAMES.length) throw new Error(`Згенерувати можна не більше ${SURNAMES.length} студентів`);
  return Array.from({ length: count }, (_, index) => {
    const male = index % 5 !== 1 && index % 5 !== 3; // приблизно 3 хлопці на 2 дівчат, як у технічних групах
    const firstName = male ? MALE[(index * 7) % MALE.length] : FEMALE[(index * 5) % FEMALE.length];
    const patronymic = PATRONYMICS[(index * 3) % PATRONYMICS.length] as readonly [string, string];
    return {
      lastName: SURNAMES[(index * 11) % SURNAMES.length] as string,
      firstName: firstName as string,
      middleName: male ? patronymic[0] : patronymic[1],
      funding: index % 6 === 4 ? 'CONTRACT' : 'REGIONAL_ORDER',
    };
  });
}
