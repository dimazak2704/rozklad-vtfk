import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { CoefficientsEditor, type CoefficientsSelection } from '@/components/rating/CoefficientsEditor';
import { ExtraTypesEditor } from '@/components/rating/ExtraTypesEditor';
import { FormulaEditor } from '@/components/rating/FormulaEditor';
import { PageHeader, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui';

type RatingTab = 'formula' | 'coefficients' | 'extra';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * «Рейтинг» (R-01): how the college counts the scholarship rating. «Формула» edits the scheme beside a live sample;
 * «Коефіцієнти» sets the discipline weights of one semester, specialty and course; «Додаткові бали» is the
 * catalogue of achievements students claim extra points for (R-03). The tab and the cohort live in the
 * address, so a link opens the same view. Both tabs stay mounted: switching does not lose unsaved edits.
 */
export default function RatingPage() {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const tab: RatingTab = tabParam === 'coefficients' || tabParam === 'extra' ? tabParam : 'formula';
  // the cohort's queries start only once the tab is opened; after that it stays mounted with its edits
  const [coefficientsOpened, setCoefficientsOpened] = useState(tab === 'coefficients');
  if (tab === 'coefficients' && !coefficientsOpened) setCoefficientsOpened(true);
  const [extraOpened, setExtraOpened] = useState(tab === 'extra');
  if (tab === 'extra' && !extraOpened) setExtraOpened(true);
  const uuid = (name: string) => {
    const value = params.get(name);
    return value && UUID.test(value) ? value : null;
  };
  const courseParam = Number(params.get('course'));
  const selection: CoefficientsSelection = {
    semesterId: uuid('semester'),
    specialtyId: uuid('specialty'),
    course: Number.isInteger(courseParam) && courseParam >= 1 && courseParam <= 4 ? courseParam : null,
  };

  const update = (patch: Record<string, string | null>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(patch)) {
          if (value === null) next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );

  return (
    <div className="flex min-w-0 max-w-6xl flex-col gap-4">
      <PageHeader title="Рейтинг" />
      <Tabs value={tab} onValueChange={(value) => update({ tab: value === 'coefficients' || value === 'extra' ? value : null })}>
        <TabsList aria-label="Розділи рейтингу">
          <TabsTrigger value="formula">Формула</TabsTrigger>
          <TabsTrigger value="coefficients">Коефіцієнти</TabsTrigger>
          <TabsTrigger value="extra">Додаткові бали</TabsTrigger>
        </TabsList>
        <TabsContent value="formula" forceMount className="pt-6 data-[state=inactive]:hidden">
          <FormulaEditor />
        </TabsContent>
        <TabsContent value="coefficients" forceMount className="pt-6 data-[state=inactive]:hidden">
          {coefficientsOpened ? (
            <CoefficientsEditor
              selection={selection}
              onSelect={(next) =>
                update({ semester: next.semesterId, specialty: next.specialtyId, course: next.course === null ? null : String(next.course) })
              }
            />
          ) : null}
        </TabsContent>
        <TabsContent value="extra" forceMount className="pt-6 data-[state=inactive]:hidden">
          {extraOpened ? <ExtraTypesEditor /> : null}
        </TabsContent>
      </Tabs>
    </div>
  );
}
