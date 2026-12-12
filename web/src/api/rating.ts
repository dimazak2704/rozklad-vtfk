/**
 * Rating configuration (diploma R-01, lanes 1-7a backend and 1-7b web): the college's rating formula as a
 * versioned record (`GET/PUT /api/admin/rating/scheme`) and the discipline coefficients of one semester, specialty
 * and course (`GET/PUT /api/admin/rating/coefficients?semesterId&specialtyId&course`, a version per row). Both are
 * ADMIN only.
 *
 * Mirrors core `rating/internal/RatingDtos` and `rating/RatingScheme`. Errors: a formula that breaks an invariant
 * is 400 with field errors under `scheme.` (`scheme.academicMax`, `scheme.limits.specialPercent`, …); a stale
 * write is 409 `stale-data` with code `RATING_SCHEME_CHANGED` or `RATING_COEFFICIENT_CHANGED`.
 *
 * Extra points and the forecast (R-03, S-08; lanes 3-2a backend and 3-2b web), mirroring core
 * `rating/internal/extra/ExtraDtos` and `rating/internal/forecast/ForecastDtos`:
 * - ADMIN `GET/PUT /api/admin/rating/extra-types` — the achievement catalogue (one `version` for the whole list);
 * - STUDENT `/api/student/me/rating` (forecast labelled «прогноз»), `…/simulate` (what-if, 60 a minute),
 *   `…/extra-types`, `…/claims` (multipart submit with an optional photo or PDF ≤ 5 MB), `…/claims/{id}/evidence`;
 * - curator (TEACHER curating the group, or ADMIN) `/api/me/curator/claims` with approve/reject by `If-Match`.
 * BigDecimal amounts arrive as JSON numbers and are only shown, never summed here: the server does the maths.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { DisciplineRef, GradeScale, GroupRef, IsoDate, IsoInstant, Nullable, StudentFunding, Uuid } from './types';

// ───────────────────────── Types ─────────────────────────

/** How a discipline with «на» counts: as 0 with its coefficient (college practice) or left out. */
export type NotCertifiedPolicy = 'ZERO' | 'EXCLUDE';
/** How a credit counts: «зар»/«нз» left out (DEC-13) or «зар» as 5 and «нз» as 0. */
export type CreditPolicy = 'EXCLUDE' | 'AS_MAX';
/** What the limits are counted from: every eligible-funding student (44 → 17 and 4) or the admitted ones. */
export type LimitBase = 'ELIGIBLE' | 'ADMITTED';
/** How a share becomes a whole number of places: 40 % of 44 = 17,6 places. */
export type LimitRounding = 'FLOOR' | 'HALF_UP' | 'CEIL';
/** What orders equal totals after the total: the academic part, then extra points counting those above the cap. */
export type TieBreak = 'ACADEMIC' | 'EXTRA_RAW';

export interface RatingAdmission {
  /** Fundings that take part (regional order by default). */
  fundings: StudentFunding[];
  excludeNotCertified: boolean;
  /** A five-point grade of 2 or less, or «нз», keeps the student out. */
  excludeUnsatisfactory: boolean;
  /** A discipline without a result keeps the student out. */
  excludeMissing: boolean;
}

export interface RatingLimits {
  scholarshipPercent: number;
  specialPercent: number;
  /** The special places are part of the scholarship places (4 of 17). */
  specialInsideScholarship: boolean;
  rounding: LimitRounding;
  base: LimitBase;
}

/** The formula (core `RatingScheme`). Amounts are BigDecimals on the server, JSON numbers here. */
export interface RatingScheme {
  academicMax: number;
  extraCap: number;
  totalCap: number;
  notCertified: NotCertifiedPolicy;
  credit: CreditPolicy;
  admission: RatingAdmission;
  limits: RatingLimits;
  tieBreak: TieBreak[];
  /** Decimals shown in lists and documents (0–4); scores are compared unrounded. */
  decimals: number;
}

/** Grades `from..to` (inclusive) count as `value` of five. */
export interface ConversionBand {
  from: number;
  to: number;
  value: number;
}

/** The journal's 12/100 → 5 table (core `journal.RatingConversion`); edited in the journal settings, read only here. */
export interface RatingConversion {
  twelve: ConversionBand[];
  hundred: ConversionBand[];
}

/** GET/PUT /api/admin/rating/scheme. */
export interface RatingSchemeDto {
  scheme: RatingScheme;
  conversion: RatingConversion;
  /** The scale every grade is on when it enters the formula (5). */
  fivePointMax: number;
  version: number;
  updatedAt: Nullable<IsoInstant>;
  updatedBy: Nullable<string>;
}

/** PUT /api/admin/rating/scheme: the whole formula with the version it was read at. */
export interface RatingSchemeUpdate {
  scheme: RatingScheme;
  version: number;
}

export interface SemesterView {
  id: Uuid;
  name: string;
}

export interface SpecialtyView {
  id: Uuid;
  code: string;
  letters: string;
  name: string;
}

/** One discipline of a cohort. */
export interface RatingCoefficientRow {
  discipline: DisciplineRef;
  /** The stored coefficient, otherwise the default. */
  coefficient: number;
  stored: boolean;
  /** Row version; `null` when not stored (send it back as is). */
  version: Nullable<number>;
  /** The coefficient in `previous`; `null` when it had none. */
  previousCoefficient: Nullable<number>;
  /** The cohort has a gradebook of it this semester. */
  inGradebooks: boolean;
  updatedAt: Nullable<IsoInstant>;
  updatedBy: Nullable<string>;
}

/** GET/PUT /api/admin/rating/coefficients: every discipline of the cohort's gradebooks plus every stored one, by name. */
export interface RatingCoefficientsDto {
  semester: SemesterView;
  specialty: SpecialtyView;
  course: number;
  /** The specialty's groups of that course. */
  groups: GroupRef[];
  /** The latest earlier semester with coefficients for this specialty and course; `null` without one. */
  previous: Nullable<SemesterView>;
  /** What a discipline without a row weighs (1). */
  defaultCoefficient: number;
  rows: RatingCoefficientRow[];
}

/** One change: `coefficient: null` removes the row, so the discipline weighs the default again. */
export interface RatingCoefficientChange {
  disciplineId: Uuid;
  coefficient: Nullable<number>;
  version: Nullable<number>;
}

/** PUT /api/admin/rating/coefficients: only the listed disciplines change, all or none. */
export interface RatingCoefficientsUpdate {
  rows: RatingCoefficientChange[];
}

export interface CoefficientsFilter {
  semesterId: Uuid;
  specialtyId: Uuid;
  course: number;
}

export {
  COEFFICIENT_MAX,
  COEFFICIENT_MIN,
  COEFFICIENT_SCALE,
  RATING_COEFFICIENT_CHANGED,
  RATING_SCHEME_CHANGED,
} from '@/components/rating/constants';

// ───────────────────────── Extra points: catalogue ─────────────────────────

/** One achievement type: what a claim is for and how many points it brings. */
export interface ExtraTypeDto {
  id: Uuid;
  name: string;
  description: Nullable<string>;
  /** 0.01..100, two decimals. */
  points: number;
  /** A claim of this type needs a photo or PDF. */
  evidenceRequired: boolean;
  active: boolean;
  position: number;
}

/** GET/PUT /api/admin/rating/extra-types: active types first by position, then the inactive ones. */
export interface ExtraTypesDto {
  version: number;
  /** Days after a semester's last day while claims for it are accepted (0..180). */
  claimWindowDays: number;
  types: ExtraTypeDto[];
  updatedAt: Nullable<IsoInstant>;
  updatedBy: Nullable<string>;
}

/** A type in the PUT: without `id` it is new; a stored type missing from the list becomes inactive. */
export interface ExtraTypeChange {
  id?: Uuid;
  name: string;
  description?: Nullable<string>;
  points: number;
  evidenceRequired: boolean;
  active: boolean;
}

/** PUT /api/admin/rating/extra-types: the list in its new order with the version it was read at. */
export interface ExtraTypesUpdate {
  version: number;
  claimWindowDays: number;
  types: ExtraTypeChange[];
}

/** GET /api/student/me/rating/extra-types: active types for the claim wizard. */
export interface StudentExtraTypesDto {
  claimWindowDays: number;
  types: ExtraTypeDto[];
}

export const EXTRA_TYPES_LIMITS = {
  types: 100,
  name: 200,
  description: 500,
  pointsMin: 0.01,
  pointsMax: 100,
  windowMin: 0,
  windowMax: 180,
} as const;
export const RATING_EXTRA_TYPES_CHANGED = 'RATING_EXTRA_TYPES_CHANGED';

// ───────────────────────── Extra points: claims ─────────────────────────

export type ClaimStatus = 'SUBMITTED' | 'APPROVED' | 'REJECTED';

export interface ClaimEvidenceDto {
  contentType: string;
  fileName: string;
  sizeBytes: number;
}

/** A claim. `student` is filled only in the curator's queue. */
export interface ClaimDto {
  id: Uuid;
  status: ClaimStatus;
  type: { id: Uuid; name: string };
  /** Frozen when the claim was submitted. */
  points: number;
  title: string;
  achievedOn: IsoDate;
  semester: { id: Uuid; name: string };
  group: GroupRef;
  student: Nullable<{ id: Uuid; fullName: string; shortName: string }>;
  evidence: Nullable<ClaimEvidenceDto>;
  decisionNote: Nullable<string>;
  decidedBy: Nullable<string>;
  decidedAt: Nullable<IsoInstant>;
  createdAt: IsoInstant;
  version: number;
}

export interface MyClaimsDto {
  items: ClaimDto[];
}

/** GET /api/me/curator/claims: up to 200 newest first; `pending` = waiting among `items`. */
export interface ClaimQueueDto {
  items: ClaimDto[];
  pending: number;
}

/** The claim wizard's fields; `evidence` goes as the multipart part of the same name. */
export interface ClaimSubmission {
  typeId: Uuid;
  title: string;
  achievedOn: IsoDate;
  evidence: File | null;
}

export const CLAIM_LIMITS = {
  title: 300,
  note: 500,
  /** Core `RatingExtraEvidence.MAX_BYTES`. */
  evidenceBytes: 5 * 1024 * 1024,
} as const;
/** What core accepts (sniffed from the bytes there; checked by the declared type here first). */
export const EVIDENCE_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;

export const RATING_CLAIM_CHANGED = 'RATING_CLAIM_CHANGED';
export const RATING_CLAIM_ALREADY_DECIDED = 'RATING_CLAIM_ALREADY_DECIDED';
export const RATING_SIMULATION_LIMIT = 'RATING_SIMULATION_LIMIT';
export const RATING_NO_SEMESTER = 'RATING_NO_SEMESTER';

// ───────────────────────── Forecast and what-if ─────────────────────────

export type RatingExclusion = 'FUNDING' | 'NOT_CERTIFIED' | 'UNSATISFACTORY' | 'MISSING' | 'NO_GRADES';
export type ForecastSource = 'CONTROL_PERIODS' | 'AVERAGE' | 'NONE' | 'SIMULATED';
export type ForecastKind = 'GRADE' | 'NOT_CERTIFIED' | 'CREDITED' | 'NOT_CREDITED' | 'MISSING';
export type ForecastNote =
  | 'GRADE'
  | 'CONVERTED'
  | 'NOT_CERTIFIED_ZERO'
  | 'NOT_CERTIFIED_EXCLUDED'
  | 'CREDITED_MAX'
  | 'NOT_CREDITED_ZERO'
  | 'CREDIT_EXCLUDED'
  | 'MISSING';

/** One discipline of the forecast. */
export interface DisciplineForecast {
  gradebookId: Uuid;
  discipline: DisciplineRef;
  scale: GradeScale;
  scaleMin: number;
  scaleMax: number;
  source: ForecastSource;
  /** The unrounded basis in the gradebook's scale; `null` without one. */
  value: Nullable<number>;
  kind: ForecastKind;
  /** The predicted (or simulated) whole grade; only for `kind` GRADE. */
  grade: Nullable<number>;
  /** What counts on the five-point scale; `null` when left out. */
  fivePoint: Nullable<number>;
  coefficient: number;
  weighted: Nullable<number>;
  note: ForecastNote;
}

/** GET /api/student/me/rating: the student's own forecast. Numbers are unrounded. */
export interface ForecastDto {
  semester: { id: Uuid; name: string; startsOn: IsoDate; endsOn: IsoDate };
  /** Always «прогноз». */
  label: string;
  asOf: IsoDate;
  scheme: { academicMax: number; extraCap: number; totalCap: number; decimals: number };
  score: {
    /** Five-point weighted average; `null` when nothing counts. */
    average: Nullable<number>;
    academic: number;
    extraRaw: number;
    extraApplied: number;
    total: number;
    admitted: boolean;
    exclusions: RatingExclusion[];
  };
  /** `null` when no funding is recorded (then the forecast does not judge it). */
  funding: Nullable<StudentFunding>;
  fundingEligible: Nullable<boolean>;
  extras: { approved: number; pending: number; pendingCount: number };
  disciplines: DisciplineForecast[];
}

export interface GradeChange {
  gradebookId: Uuid;
  grade: number;
}

/** POST /api/student/me/rating/simulate. */
export interface SimulationRequest {
  semesterId?: Uuid;
  /** At most 60, gradebooks of the forecast only. */
  grades: GradeChange[];
  /** 0..1000 instead of the approved points; omitted: the approved. */
  extraPoints?: number;
  /** 0..totalCap: the score for «найкоротший шлях»; omitted: no path. */
  target?: number;
}

export interface PathStep {
  gradebookId: Uuid;
  discipline: DisciplineRef;
  scale: GradeScale;
  fromGrade: number;
  toGrade: number;
}

export interface PathDto {
  target: number;
  /** Raising grades can reach the target. */
  reachable: boolean;
  /** Admitted after the steps. */
  admitted: boolean;
  /** Exclusions raising grades cannot fix. */
  blockers: RatingExclusion[];
  /** The score after the steps. */
  total: number;
  steps: PathStep[];
}

export interface SimulationDto {
  forecast: ForecastDto;
  path: Nullable<PathDto>;
}

export const SIMULATION_LIMITS = { grades: 60, extraPointsMax: 1000 } as const;

// ───────────────────────── Keys ─────────────────────────

export const ratingKeys = {
  all: ['rating'] as const,
  scheme: () => ['rating', 'scheme'] as const,
  coefficients: (filter: CoefficientsFilter) => ['rating', 'coefficients', filter.semesterId, filter.specialtyId, filter.course] as const,
  extraTypes: () => ['rating', 'extra-types'] as const,
  /** Everything of the signed-in student: the forecast, simulations, own claims, active types. */
  mine: () => ['rating', 'me'] as const,
  forecast: (semesterId: Uuid | null) => ['rating', 'me', 'forecast', semesterId ?? 'active'] as const,
  simulation: (request: SimulationRequest) => ['rating', 'me', 'simulate', request] as const,
  myClaims: () => ['rating', 'me', 'claims'] as const,
  myExtraTypes: () => ['rating', 'me', 'extra-types'] as const,
  /** The curator's queue (all statuses share the prefix, so a decision refreshes every tab). */
  queue: () => ['rating', 'queue'] as const,
  queueOf: (status: ClaimStatus | null) => ['rating', 'queue', status ?? 'all'] as const,
};

// ───────────────────────── Hooks ─────────────────────────

export function useRatingScheme() {
  return useQuery({
    queryKey: ratingKeys.scheme(),
    queryFn: ({ signal }) => api.get<RatingSchemeDto>('/admin/rating/scheme', undefined, { signal }),
  });
}

/** Saves the whole formula. Errors stay with the caller (field errors and the 409 sentence on the form). */
export function useSaveRatingScheme() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RatingSchemeUpdate) => api.put<RatingSchemeDto>('/admin/rating/scheme', body),
    onSuccess: (saved) => queryClient.setQueryData(ratingKeys.scheme(), saved),
  });
}

export function useRatingCoefficients(filter: CoefficientsFilter | null) {
  return useQuery({
    queryKey: filter ? ratingKeys.coefficients(filter) : ['rating', 'coefficients', 'none'],
    queryFn: ({ signal }) => {
      if (!filter) throw new Error('Оберіть семестр, спеціальність і курс.');
      return api.get<RatingCoefficientsDto>(
        '/admin/rating/coefficients',
        { semesterId: filter.semesterId, specialtyId: filter.specialtyId, course: filter.course },
        { signal },
      );
    },
    enabled: filter !== null,
  });
}

export function useSaveRatingCoefficients() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ filter, body }: { filter: CoefficientsFilter; body: RatingCoefficientsUpdate }) =>
      api.put<RatingCoefficientsDto>('/admin/rating/coefficients', body, {
        query: { semesterId: filter.semesterId, specialtyId: filter.specialtyId, course: filter.course },
      }),
    onSuccess: (saved, { filter }) => queryClient.setQueryData(ratingKeys.coefficients(filter), saved),
  });
}

// ───────────────────────── Extra points: hooks ─────────────────────────

const STUDENT_RATING = '/student/me/rating';
const CURATOR_CLAIMS = '/me/curator/claims';

/** Addresses for `lib/files.ts` (Bearer fetch into a blob): the student's own file and the curator's. */
export const evidencePaths = {
  mine: (claimId: Uuid) => `${STUDENT_RATING}/claims/${claimId}/evidence`,
  review: (claimId: Uuid) => `${CURATOR_CLAIMS}/${claimId}/evidence`,
};

/** The admin catalogue. */
export function useExtraTypes() {
  return useQuery({
    queryKey: ratingKeys.extraTypes(),
    queryFn: ({ signal }) => api.get<ExtraTypesDto>('/admin/rating/extra-types', undefined, { signal }),
  });
}

/** Saves the whole catalogue; field errors and the 409 stay with the editor. */
export function useSaveExtraTypes() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ExtraTypesUpdate) => api.put<ExtraTypesDto>('/admin/rating/extra-types', body),
    onSuccess: (saved) => queryClient.setQueryData(ratingKeys.extraTypes(), saved),
  });
}

/** The student's forecast (active semester by default). */
export function useMyForecast(semesterId: Uuid | null = null) {
  return useQuery({
    queryKey: ratingKeys.forecast(semesterId),
    queryFn: ({ signal }) => api.get<ForecastDto>(STUDENT_RATING, semesterId ? { semesterId } : undefined, { signal }),
  });
}

/**
 * «Що, як…»: the forecast with tried values. Off (`request = null`) while nothing is tried and no target is set.
 * The previous answer stays on screen while the next one is computed, so the ring does not blink between taps.
 * The server allows 60 a minute: no retries here (a 429 is shown with its own sentence).
 */
export function useSimulation(request: SimulationRequest | null) {
  return useQuery({
    queryKey: request ? ratingKeys.simulation(request) : ['rating', 'me', 'simulate', 'off'],
    queryFn: ({ signal }) => {
      if (!request) throw new Error('Немає що рахувати.');
      return api.post<SimulationDto>(`${STUDENT_RATING}/simulate`, request, { signal });
    },
    enabled: request !== null,
    placeholderData: (previous) => previous,
    staleTime: 60_000,
    retry: false,
  });
}

export function useMyExtraTypes(enabled = true) {
  return useQuery({
    queryKey: ratingKeys.myExtraTypes(),
    queryFn: ({ signal }) => api.get<StudentExtraTypesDto>(`${STUDENT_RATING}/extra-types`, undefined, { signal }),
    enabled,
  });
}

export function useMyClaims() {
  return useQuery({
    queryKey: ratingKeys.myClaims(),
    queryFn: ({ signal }) => api.get<MyClaimsDto>(`${STUDENT_RATING}/claims`, undefined, { signal }),
  });
}

/** The multipart body core expects: `typeId`, `title`, `achievedOn`, optional part `evidence`. */
export function claimForm(submission: ClaimSubmission): FormData {
  const form = new FormData();
  form.set('typeId', submission.typeId);
  form.set('title', submission.title.trim());
  form.set('achievedOn', submission.achievedOn);
  if (submission.evidence) form.set('evidence', submission.evidence, submission.evidence.name);
  return form;
}

/** Submits a claim; the new claim goes on top of the list and the forecast's «pending» refreshes. */
export function useSubmitClaim() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (submission: ClaimSubmission) => api.upload<ClaimDto>(`${STUDENT_RATING}/claims`, claimForm(submission)),
    onSuccess: (claim) => {
      queryClient.setQueryData<MyClaimsDto>(ratingKeys.myClaims(), (current) =>
        current ? { items: [claim, ...current.items.filter((item) => item.id !== claim.id)] } : current,
      );
      void queryClient.invalidateQueries({ queryKey: ratingKeys.mine() });
    },
  });
}

/** The curator's queue; `null` = every status. */
export function useClaimQueue(status: ClaimStatus | null) {
  return useQuery({
    queryKey: ratingKeys.queueOf(status),
    queryFn: ({ signal }) => api.get<ClaimQueueDto>(CURATOR_CLAIMS, status ? { status } : undefined, { signal }),
  });
}

export interface ClaimDecision {
  claim: Pick<ClaimDto, 'id' | 'version'>;
  decision: 'approve' | 'reject';
  note: string | null;
}

/** `If-Match` with the claim's version, the way core writes its ETag. */
export const claimIfMatch = (version: number) => ({ 'If-Match': `"${version}"` });

/** Approves or rejects a claim; on success or a conflict the whole queue is read again. */
export function useDecideClaim() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ claim, decision, note }: ClaimDecision) =>
      api.post<ClaimDto>(`${CURATOR_CLAIMS}/${claim.id}/${decision}`, note ? { note } : {}, { headers: claimIfMatch(claim.version) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ratingKeys.queue() }),
  });
}
