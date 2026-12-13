/**
 * Mapping-driven committer for the participant import pipeline.
 *
 * Consumes the canonical `{ headers, rows }` shape produced by `parseDelimited`
 * (or by the Google Sheet normalizer) plus an explicit column-index → `TargetField`
 * mapping, builds CODES-shaped INDIVIDUAL participants, and dispatches them via
 * `mutationRequest`.
 *
 * The flow is **parse first, merge after** — every input row is parsed to a
 * participant draft independently, then drafts that share an email address are
 * merged per-field via `mergeParticipantDrafts`. This is critical for handling
 * registration forms where a person submits multiple times: a later submission
 * with placeholder text in some columns (e.g. "TBD" in a combined "City / State"
 * column) cannot erase fields that an earlier, fuller submission successfully
 * parsed. Merging raw cell strings before parsing — the previous approach —
 * would silently drop the parsed state in that scenario.
 *
 * The dispatched mutation request batches:
 *   1. `ADD_PARTICIPANTS` — creates the new participants in one call
 *   2. one `ADD_EVENT_ENTRIES` per mapped event-entry column — enters the
 *      participants whose corresponding row had a non-empty cell in that
 *      column. Fires with `enforceCategory: false, enforceGender: false`
 *      so a category/gender mismatch surfaces in the result context as a
 *      warning rather than aborting the whole import.
 *   3. any `additionalMethods` provided by the caller (the Google Sheet
 *      flow chains a `ADD_TOURNAMENT_EXTENSION` write to record the sheet ID)
 *
 * Validation is best-effort (Decision E from the import-enhancement plan): when a
 * field can't be parsed, the field is dropped, the row still imports, and the
 * caller receives a `warnings` array describing what was skipped and why.
 */

import { ADD_EVENT_ENTRIES, ADD_PARTICIPANTS, MODIFY_PARTICIPANT } from 'constants/mutationConstants';
import { resolveImportedParticipantId } from './resolveImportedParticipantId';
import { TargetField, TargetFieldKind } from './participantFieldModel';
import { mutationRequest } from 'services/mutation/mutationRequest';
import { mergeParticipantDrafts } from './mergeParticipantDrafts';
import { resolveParticipantRole } from './resolveParticipantRole';
import { tournamentEngine } from 'services/factory/engine';
import { tmxToast } from 'services/notifications/tmxToast';
import { fixtures, tools, type Participant } from 'competition-factory';
import { parseRatingCell } from './parseRatingCell';
import { applyUtrProfile } from './utrProfile';
import type { ExecutionResult } from 'types/services';
import { hashCode } from 'functions/hashCode';
import { t } from 'i18n';

export type ImportRowWarning = {
  rowIndex: number;
  field: TargetFieldKind;
  originalValue: string;
  reason: string;
};

/** Identifier-like target kinds the user can pick for grouping duplicate rows. */
export type DedupeKey = 'email' | 'phone' | 'mobilePhone' | 'tennisId' | 'ustaId' | 'itfId' | 'participantId';

export type CommitImportArgs = {
  headers: string[];
  rows: string[][];
  mapping: Record<number, TargetField>;
  additionalMethods?: any[];
  /** Default `entryStatus` applied to every event-entry column in this import. */
  entryStatus?: string;
  /** Default `entryStage` applied to every event-entry column in this import. */
  entryStage?: string;
  /**
   * Identifier kind used to group rows that represent the same person.
   * `null` disables grouping entirely — every parsed row becomes its own participant.
   * Defaults to `'email'` to preserve historical behavior.
   */
  dedupeKey?: DedupeKey | null;
  /**
   * When true, drafts whose `participantId` already exists in the tournament
   * are dispatched as `MODIFY_PARTICIPANT` instead of being skipped, so the
   * existing record is updated per-field with new data. Default `false` —
   * the safe behavior is to leave existing participants alone on re-import.
   */
  updateExisting?: boolean;
  callback?: (result: any) => void;
};

export type EventEntryDispatch = {
  eventId: string;
  participantIds: string[];
};

export type CommitImportResult = {
  success: boolean;
  addedCount: number;
  warnings: ImportRowWarning[];
  mergeCount: number;
  eventEntries: EventEntryDispatch[];
  /** Count of TEAM participants generated in the second-pass team-key flow.
   *  Zero when no `teamKey` column was mapped, or when every group of
   *  individuals already had a corresponding team participant. */
  teamsAdded: number;
  /** The individuals were saved, but the team step must be retried. */
  partial?: true;
  teamError?: unknown;
  raw?: any;
};

const FEMALE_PREFIXES = new Set(['F', 'W', 'G']);
const MALE_PREFIXES = new Set(['M', 'B']);
const VALID_SEX_VALUES = new Set(['MALE', 'FEMALE']);
const TRUTHY_WHEELCHAIR_VALUES = new Set(['true', 'yes', 'y', '1', 'wheelchair']);

const IDENTITY_COLLISION = 'ambiguous participant identity';
const INVALID_RETIRED_ID = 'invalid retired participant mapping';
const REASON_UNKNOWN_COUNTRY = 'unknown country code';

// `headers` stays on `CommitImportArgs` — callers pass it and it is reserved for the preview /
// debug surfaces described there — but is not destructured here, because nothing reads it yet.
export function commitParticipantImport({
  rows,
  mapping,
  additionalMethods = [],
  entryStatus = 'DIRECT_ACCEPTANCE',
  entryStage = 'MAIN',
  dedupeKey = 'email',
  updateExisting = false,
  callback,
}: CommitImportArgs): void {
  const { participants, updates, mergeCount, rowParticipantIds, warnings } = previewParticipantImport({
    rows,
    mapping,
    dedupeKey,
    updateExisting,
  });

  const eventEntries = buildEventEntryDispatch(rows, mapping, rowParticipantIds);
  const invalidIdentity = warnings.find(({ reason }) => reason === INVALID_RETIRED_ID || reason === IDENTITY_COLLISION);
  if (invalidIdentity) {
    const message =
      invalidIdentity.reason === IDENTITY_COLLISION
        ? t('toasts.importIdentityCollision', { row: invalidIdentity.rowIndex + 1 })
        : t('participantMerge.invalidImport');
    tmxToast({ message, intent: 'is-danger' });
    callback?.({ success: false, addedCount: 0, warnings, mergeCount, eventEntries: [], teamsAdded: 0 });
    return;
  }

  const hasTeamRows = Object.entries(mapping).some(
    ([index, field]) =>
      field.kind === 'teamKey' && rows.some((row, i) => rowParticipantIds.has(i) && row[Number(index)]?.trim()),
  );
  if (!participants.length && !updates.length && !eventEntries.length) {
    if (hasTeamRows) {
      dispatchTeamGeneration((team) => finish({ success: true }, team));
      return;
    }
    tmxToast({ message: t('toasts.noNewParticipants'), intent: 'is-primary' });
    callback?.({ success: false, addedCount: 0, warnings, mergeCount, eventEntries: [], teamsAdded: 0 });
    return;
  }

  const methods: any[] = [];
  if (participants.length) methods.push({ method: ADD_PARTICIPANTS, params: { participants } });
  for (const participant of updates) {
    methods.push({ method: MODIFY_PARTICIPANT, params: { participant } });
  }
  for (const dispatch of eventEntries) {
    methods.push({
      method: ADD_EVENT_ENTRIES,
      params: {
        eventId: dispatch.eventId,
        participantIds: dispatch.participantIds,
        entryStatus,
        entryStage,
        enforceCategory: false,
        enforceGender: false,
      },
    });
  }
  methods.push(...additionalMethods);

  mutationRequest({
    methods,
    callback: (result) => {
      if (result?.success && hasTeamRows) {
        dispatchTeamGeneration((team) => finish(result, team));
      } else {
        finish(result);
      }
    },
  });

  function finish(personResult: ExecutionResult, team?: TeamImportResult): void {
    const addedCount = personResult?.success ? (personResult.results?.[0]?.addedCount ?? participants.length) : 0;
    const teamsAdded = team?.teamsAdded ?? 0;
    const partial = team?.success === false;
    if (partial) {
      tmxToast({ message: t('toasts.importTeamSaveFailed'), intent: 'is-danger' });
    } else if (personResult?.success) {
      const personMessage = buildSuccessMessage(addedCount, updates.length, eventEntries);
      const teamMessage = teamsAdded ? t('toasts.addedTeamParticipants', { count: teamsAdded }) : '';
      tmxToast({
        message: [personMessage, teamMessage].filter(Boolean).join('. ') || t('toasts.noNewParticipants'),
        intent: 'is-success',
      });
    } else {
      console.error('participant import failed', personResult);
    }
    callback?.({
      success: !!personResult?.success && !partial,
      ...(partial && { partial: true, teamError: team.error }),
      addedCount,
      warnings,
      mergeCount,
      eventEntries,
      teamsAdded,
      raw: personResult,
    } satisfies CommitImportResult);
  }
}

type TeamImportResult = { success: true; teamsAdded: number } | { success: false; teamsAdded: 0; error: unknown };

function dispatchTeamGeneration(onComplete: (result: TeamImportResult) => void): void {
  const result = tournamentEngine.createTeamsFromParticipantAttributes({
    accessor: 'person.biographicalInformation.teamAttributes.teamName',
    addParticipants: false,
  });
  if (!('newParticipants' in result)) {
    onComplete({ success: false, teamsAdded: 0, error: result.error ?? result });
    return;
  }
  const newParticipants = result.newParticipants ?? [];
  if (!newParticipants.length) {
    onComplete({ success: true, teamsAdded: 0 });
    return;
  }
  mutationRequest({
    methods: [{ method: ADD_PARTICIPANTS, params: { participants: newParticipants } }],
    callback: (teamResult) =>
      onComplete(
        teamResult?.success
          ? { success: true, teamsAdded: newParticipants.length }
          : { success: false, teamsAdded: 0, error: teamResult?.error },
      ),
  });
}

function buildEventEntryDispatch(
  rows: string[][],
  mapping: Record<number, TargetField>,
  rowParticipantIds: Map<number, string>,
): EventEntryDispatch[] {
  const grouped = new Map<string, string[]>();
  for (const [key, field] of Object.entries(mapping)) {
    if (field?.kind !== 'eventEntry' || !field.eventId) continue;
    const colIdx = Number(key);
    for (let r = 0; r < rows.length; r++) {
      const cell = rows[r]?.[colIdx];
      if (cell == null || String(cell).trim() === '') continue;
      const participantId = rowParticipantIds.get(r);
      if (!participantId) continue;
      const list = grouped.get(field.eventId) ?? [];
      if (!list.includes(participantId)) list.push(participantId);
      grouped.set(field.eventId, list);
    }
  }
  return Array.from(grouped.entries()).map(([eventId, participantIds]) => ({ eventId, participantIds }));
}

function buildSuccessMessage(addedCount: number, updatedCount: number, eventEntries: EventEntryDispatch[]): string {
  const parts: string[] = [];
  if (addedCount > 0) parts.push(t('toasts.addedParticipants', { count: addedCount }));
  if (updatedCount > 0) parts.push(t('toasts.updatedParticipants', { count: updatedCount }));
  if (eventEntries.length) {
    const entriesTotal = eventEntries.reduce((sum, e) => sum + e.participantIds.length, 0);
    parts.push(t('toasts.addedEventEntries', { entries: entriesTotal, events: eventEntries.length }));
  }
  return parts.join('. ');
}

type ResolvedDrafts = {
  participants: any[];
  updates: any[];
  mergeCount: number;
  rowParticipantIds: Map<number, string>;
  resolved: { participant: any; status: string }[];
};

/** Shared read-only preparation for import preview and commit, including retired-ID resolution. */
export function previewParticipantImport({
  rows,
  mapping,
  dedupeKey = 'email',
  updateExisting = false,
}: Pick<CommitImportArgs, 'rows' | 'mapping' | 'dedupeKey' | 'updateExisting'>) {
  const validNationalityCodes = new Set<string>(fixtures.countries.flatMap((f: any) => [f.ioc, f.iso]).filter(Boolean));
  const existing = new Map((tournamentEngine.q.participants() ?? []).map((p) => [p.participantId, p] as const));
  const warnings: ImportRowWarning[] = [];
  return {
    ...parseGroupAndResolve({ rows, mapping, validNationalityCodes, dedupeKey, updateExisting, existing, warnings }),
    warnings,
  };
}

/**
 * Parse → group → merge → resolve-against-existing pipeline. Extracted from
 * `commitParticipantImport` to keep that function under the cognitive-complexity
 * threshold; this helper owns every per-row decision and returns ready-to-dispatch
 * lists for the mutation request builder.
 */
function parseGroupAndResolve({
  rows,
  mapping,
  validNationalityCodes,
  dedupeKey,
  updateExisting,
  existing,
  warnings,
}: {
  rows: string[][];
  mapping: Record<number, TargetField>;
  validNationalityCodes: Set<string>;
  dedupeKey: DedupeKey | null;
  updateExisting: boolean;
  existing: ReadonlyMap<string, Participant>;
  warnings: ImportRowWarning[];
}): ResolvedDrafts {
  // Phase 1 — parse every input row into a participant draft independently.
  const rowDrafts: ImportDraft[] = [];
  for (let r = 0; r < rows.length; r++) {
    const built = buildParticipantFromRow(rows[r], mapping, validNationalityCodes, r, warnings);
    if (!built) continue;
    rowDrafts.push({ ...built, rowIdx: r, groupKey: computeDedupeGroupKey(built, dedupeKey, r) });
  }

  // Phase 2 — group drafts by the chosen identifier (or unique sentinel when
  // dedupeKey is null) and merge each group per-field.
  const groups = new Map<string, typeof rowDrafts>();
  const groupOrder: string[] = [];
  for (const item of rowDrafts) {
    if (!groups.has(item.groupKey)) {
      groups.set(item.groupKey, []);
      groupOrder.push(item.groupKey);
    }
    groups.get(item.groupKey)!.push(item);
  }

  const resolved: ResolvedDrafts['resolved'] = [];
  const participants: any[] = [];
  const updates: any[] = [];
  const rowParticipantIds = new Map<number, string>();
  let mergeCount = 0;
  const claimedIds = new Set<string>();

  for (const key of groupOrder) {
    const group = groups.get(key)!;
    const mergedDraft = group.length === 1 ? group[0].draft : mergeParticipantDrafts(group.map((g) => g.draft));
    if (!mergedDraft) continue;
    if (group.length > 1) mergeCount += group.length - 1;

    const identity = resolveGroupIdentity(group, mergedDraft, existing, dedupeKey);
    const { importedParticipantId, finalParticipantId } = identity;
    if (identity.error || !finalParticipantId || claimedIds.has(finalParticipantId)) {
      warnings.push({
        rowIndex: group[0].rowIdx,
        field: 'participantId',
        originalValue: importedParticipantId,
        reason: identity.error ?? IDENTITY_COLLISION,
      });
      resolved.push({ participant: mergedDraft, status: 'invalid' });
      continue;
    }
    claimedIds.add(finalParticipantId);
    mergedDraft.participantId = finalParticipantId;

    for (const item of group) rowParticipantIds.set(item.rowIdx, finalParticipantId);

    const status =
      finalParticipantId !== importedParticipantId
        ? 'redirected'
        : existing.has(finalParticipantId)
          ? updateExisting
            ? 'update'
            : 'unchanged'
          : 'new';
    resolved.push({ participant: mergedDraft, status });
    const participant = tools.definedAttributes(mergedDraft);
    if (!existing.has(finalParticipantId)) participants.push(participant);
    else if (updateExisting) updates.push(participant);
  }

  return { participants, updates, mergeCount, rowParticipantIds, resolved };
}

type ImportDraft = { rowIdx: number; draft: Participant; mappedId?: string; groupKey: string };

function resolveGroupIdentity(
  group: ImportDraft[],
  merged: Participant,
  existing: ReadonlyMap<string, Participant>,
  dedupeKey: DedupeKey | null,
): { importedParticipantId: string; finalParticipantId?: string; error?: string } {
  // Historical single rows used the mapped ID. Historical merged rows used the display name.
  // Check both against the original roster, including retired-ID redirects, before assigning a new ID.
  const nameId = importId(merged.participantName!);
  const mappedIds = new Set(group.flatMap((row) => (row.mappedId ? [importId(row.mappedId)] : [])));
  const preferred = mappedIds.size === 1 ? [...mappedIds][0] : nameId;
  const matched = new Map<string, string>();
  let preferredResolved: string | undefined;
  for (const source of new Set([preferred, ...mappedIds, nameId])) {
    const id = resolveImportedParticipantId(source);
    if (!id) return { importedParticipantId: source, error: INVALID_RETIRED_ID };
    if (source === preferred) preferredResolved = id;
    if ((existing.has(id) || source !== id) && !matched.has(id)) matched.set(id, source);
  }
  if (matched.size > 1) return { importedParticipantId: preferred, error: IDENTITY_COLLISION };
  const [match] = matched;
  const finalParticipantId = match?.[0] ?? preferredResolved;
  const importedParticipantId = match?.[1] ?? preferred;
  const previous = finalParticipantId && existing.get(finalParticipantId);
  if (
    previous &&
    importedParticipantId === finalParticipantId &&
    conflictingIdentity(previous, merged, dedupeKey, importedParticipantId === nameId)
  ) {
    return { importedParticipantId, error: IDENTITY_COLLISION };
  }
  return { importedParticipantId, finalParticipantId };
}

function conflictingIdentity(
  previous: Participant,
  incoming: Participant,
  dedupeKey: DedupeKey | null,
  nameMatch: boolean,
) {
  // The old IDs are short hashes. An existing name hash is weak evidence by itself.
  // For a mapped ID, allow corrected contact details or a name change, but flag contradictions in both.
  const evidenceKey = dedupeKey && dedupeKey !== 'participantId' ? dedupeKey : 'email';
  const before = readDedupeValue(previous, evidenceKey)?.trim().toLowerCase();
  const after = readDedupeValue(incoming, evidenceKey)?.trim().toLowerCase();
  const differentKey = !!before && !!after && before !== after;
  const differentName = (['standardGivenName', 'standardFamilyName'] as const).some((field) => {
    const oldName = previous.person?.[field]?.trim().toLowerCase();
    const newName = incoming.person?.[field]?.trim().toLowerCase();
    return !!oldName && !!newName && oldName !== newName;
  });
  return nameMatch ? differentKey || differentName : differentKey && differentName;
}

function importId(source: string): string {
  return `XXX-${hashCode(source)}`;
}

/**
 * Resolves the duplicate-detection group key for a parsed draft.
 *
 * Returns a normalized (lowercased + trimmed) string for the chosen identifier
 * field, or a per-row unique sentinel when grouping is disabled (`dedupeKey: null`)
 * or the draft has no value for the chosen field. The sentinel ensures rows
 * without an identifier always end up in their own group instead of being merged
 * together under a shared empty key.
 */
function computeDedupeGroupKey(
  { draft, mappedId }: Pick<ImportDraft, 'draft' | 'mappedId'>,
  dedupeKey: DedupeKey | null,
  rowIdx: number,
): string {
  if (dedupeKey == null) return `__no_merge_${rowIdx}__`;
  if (dedupeKey === 'participantId') return mappedId ? 'mapped:' + mappedId : `__no_id_${rowIdx}__`;
  const raw = readDedupeValue(draft, dedupeKey);
  if (!raw) return `__no_${dedupeKey}_${rowIdx}__`;
  return String(raw).trim().toLowerCase();
}

function readDedupeValue(
  draft: Participant | undefined,
  dedupeKey: Exclude<DedupeKey, 'participantId'>,
): string | undefined {
  if (!draft) return undefined;
  switch (dedupeKey) {
    case 'email':
      return draft.person?.contacts?.[0]?.emailAddress;
    case 'phone':
      return draft.person?.contacts?.[0]?.telephone;
    case 'mobilePhone':
      return draft.person?.contacts?.[0]?.mobileTelephone;
    case 'tennisId':
      return draft.person?.tennisId;
    case 'ustaId':
      return findOtherId(draft, 'USTA');
    case 'itfId':
      return findOtherId(draft, 'ITF');
  }
}

function findOtherId(draft: Participant, organisationName: string): string | undefined {
  const ids = draft.person?.personOtherIds;
  if (!Array.isArray(ids)) return undefined;
  const match = ids.find((id) => id?.uniqueOrganisationName === organisationName);
  return match?.personId;
}

type ParsedRow = {
  collected: Partial<Record<TargetFieldKind, string>>;
  ratingItems: Array<{ scaleName: string; value: number }>;
};

function buildParticipantFromRow(
  row: string[],
  mapping: Record<number, TargetField>,
  validNationalityCodes: Set<string>,
  rowIndex: number,
  warnings: ImportRowWarning[],
): Pick<ImportDraft, 'draft' | 'mappedId'> | undefined {
  const { collected, ratingItems } = parseRowCells(row, mapping, rowIndex, warnings);

  const participant: any = {
    participantType: 'INDIVIDUAL',
    participantRole: 'COMPETITOR',
    person: {},
  };

  if (!applyNames(participant, collected)) return undefined;

  applyDemographics(participant, collected, validNationalityCodes, rowIndex, warnings);
  applyAddress(participant, collected, validNationalityCodes, rowIndex, warnings);
  applyContact(participant, collected);
  applyIdentifiers(participant, collected);
  applyMisc(participant, collected, validNationalityCodes, rowIndex, warnings);
  applyRatings(participant, ratingItems);
  applyTeamAffiliation(participant, collected);
  applyParticipantRole(participant, collected, rowIndex, warnings);

  participant.participantId = importId(collected.participantId || participant.participantName);
  return { draft: participant, mappedId: collected.participantId };
}

function parseRowCells(
  row: string[],
  mapping: Record<number, TargetField>,
  rowIndex: number,
  warnings: ImportRowWarning[],
): ParsedRow {
  const collected: Partial<Record<TargetFieldKind, string>> = {};
  const ratingItems: Array<{ scaleName: string; value: number }> = [];

  for (const [key, field] of Object.entries(mapping)) {
    if (!field || field.kind === 'ignore' || field.kind === 'eventEntry') continue;
    const cell = row[Number(key)];
    if (cell == null) continue;
    const raw = String(cell).trim();
    if (!raw) continue;

    if (field.kind === 'rating') {
      const parsed = parseRatingCell(raw, { defaultScaleName: field.ratingScaleName });
      if (parsed) ratingItems.push(parsed);
      else warnings.push({ rowIndex, field: 'rating', originalValue: raw, reason: 'unrecognized rating format' });
      continue;
    }

    if (field.kind === 'split') {
      applySplit(collected, field, raw);
      continue;
    }

    collected[field.kind] = raw;
  }

  return { collected, ratingItems };
}

function applyNames(participant: any, collected: Partial<Record<TargetFieldKind, string>>): boolean {
  const { firstName, lastName, fullName, otherName } = collected;
  const hasFullName = !!(firstName && lastName);
  if (!hasFullName && !fullName && !otherName) return false;

  if (firstName) participant.person.standardGivenName = firstName;
  if (lastName) participant.person.standardFamilyName = lastName;
  if (otherName) participant.participantOtherName = otherName;
  participant.participantName = hasFullName ? `${firstName} ${lastName}` : fullName || otherName;
  return true;
}

function applyDemographics(
  participant: any,
  collected: Partial<Record<TargetFieldKind, string>>,
  validNationalityCodes: Set<string>,
  rowIndex: number,
  warnings: ImportRowWarning[],
): void {
  if (collected.sex) {
    const normalized = normalizeSex(collected.sex);
    if (normalized) participant.person.sex = normalized;
    else warnings.push({ rowIndex, field: 'sex', originalValue: collected.sex, reason: 'unrecognized value' });
  }

  if (collected.birthDate) {
    if (tools.dateTime.dateValidation.test(collected.birthDate)) {
      const date = tools.dateTime.extractDate(collected.birthDate);
      if (date) participant.person.birthDate = date;
      else
        warnings.push({
          rowIndex,
          field: 'birthDate',
          originalValue: collected.birthDate,
          reason: 'unparseable date',
        });
    } else {
      warnings.push({
        rowIndex,
        field: 'birthDate',
        originalValue: collected.birthDate,
        reason: 'invalid date format',
      });
    }
  }

  if (collected.nationalityCode) {
    const normalized = collected.nationalityCode.toUpperCase();
    if (validNationalityCodes.has(normalized)) {
      participant.person.nationalityCode = normalized;
    } else {
      warnings.push({
        rowIndex,
        field: 'nationalityCode',
        originalValue: collected.nationalityCode,
        reason: REASON_UNKNOWN_COUNTRY,
      });
    }
  }
}

function applyAddress(
  participant: any,
  collected: Partial<Record<TargetFieldKind, string>>,
  validNationalityCodes: Set<string>,
  rowIndex: number,
  warnings: ImportRowWarning[],
): void {
  const address: any = {};
  if (collected.city) address.city = collected.city;
  if (collected.state) address.state = collected.state;
  if (collected.postalCode) address.postalCode = collected.postalCode;
  if (collected.addressLine1) address.addressLine1 = collected.addressLine1;
  if (collected.countryCode) {
    const normalized = collected.countryCode.toUpperCase();
    if (validNationalityCodes.has(normalized)) {
      address.countryCode = normalized;
    } else {
      warnings.push({
        rowIndex,
        field: 'countryCode',
        originalValue: collected.countryCode,
        reason: REASON_UNKNOWN_COUNTRY,
      });
    }
  }
  if (Object.keys(address).length) participant.person.addresses = [address];
}

function applyContact(participant: any, collected: Partial<Record<TargetFieldKind, string>>): void {
  const contact: any = {};
  if (collected.email) contact.emailAddress = collected.email;
  if (collected.phone) contact.telephone = collected.phone;
  if (collected.mobilePhone) contact.mobileTelephone = collected.mobilePhone;
  if (Object.keys(contact).length) participant.person.contacts = [contact];
}

function applyIdentifiers(participant: any, collected: Partial<Record<TargetFieldKind, string>>): void {
  if (collected.tennisId) participant.person.tennisId = collected.tennisId;
  if (collected.ustaId) {
    if (!participant.person.personOtherIds) participant.person.personOtherIds = [];
    participant.person.personOtherIds.push({ uniqueOrganisationName: 'USTA', personId: collected.ustaId });
  }
  if (collected.itfId) {
    if (!participant.person.personOtherIds) participant.person.personOtherIds = [];
    participant.person.personOtherIds.push({ uniqueOrganisationName: 'ITF', personId: collected.itfId });
  }
  if (collected.utrProfile) applyUtrProfile(participant, collected.utrProfile);
}

function applyMisc(
  participant: any,
  collected: Partial<Record<TargetFieldKind, string>>,
  validNationalityCodes: Set<string>,
  rowIndex: number,
  warnings: ImportRowWarning[],
): void {
  if (collected.wheelchair && TRUTHY_WHEELCHAIR_VALUES.has(collected.wheelchair.toLowerCase())) {
    participant.person.wheelchair = true;
  }
  if (collected.notes) participant.notes = collected.notes;
  if (collected.representing) {
    const normalized = collected.representing.toUpperCase();
    if (validNationalityCodes.has(normalized)) {
      participant.representing = normalized;
    } else {
      warnings.push({
        rowIndex,
        field: 'representing',
        originalValue: collected.representing,
        reason: REASON_UNKNOWN_COUNTRY,
      });
    }
  }
}

/**
 * Writes the `teamKey` and `jerseyNumber` columns onto the person's first
 * `biographicalInformation.teamAttributes` entry. The factory's `Person` type
 * exposes `biographicalInformation.teamAttributes[]` as the canonical home
 * for team-context-specific metadata (teamName, jerseyNumber, position,
 * captain, …). At import time we always write the single-element array shape
 * — `mergeParticipantDrafts` knows to merge field-wise into `[0]` on
 * re-imports so an earlier jersey number isn't erased by a later import that
 * only set the team key.
 *
 * The teamKey column doubles as the input to the second-pass
 * `createTeamsFromParticipantAttributes` call dispatched in
 * `commitParticipantImport`'s success callback — the factory's accessor
 * walks `person.biographicalInformation.teamAttributes.teamName` and
 * generates one TEAM participant per unique value.
 */
function applyTeamAffiliation(participant: any, collected: Partial<Record<TargetFieldKind, string>>): void {
  const teamName = collected.teamKey?.trim();
  const jerseyNumber = collected.jerseyNumber?.trim();
  if (!teamName && !jerseyNumber) return;

  if (!participant.person.biographicalInformation) participant.person.biographicalInformation = {};
  const bio = participant.person.biographicalInformation;
  if (!Array.isArray(bio.teamAttributes) || !bio.teamAttributes.length) bio.teamAttributes = [{}];
  const attribute = bio.teamAttributes[0];
  if (teamName) attribute.teamName = teamName;
  if (jerseyNumber) attribute.jerseyNumber = jerseyNumber;
}

/**
 * Writes `participant.participantRole` from the row's Role cell when present.
 * Role resolution is pure and lives in `resolveParticipantRole.ts`; this
 * helper just decides what to do with an unrecognised value (warn, and leave
 * the role unset so the per-row default of `COMPETITOR` set by
 * `buildParticipantFromRow` carries through).
 */
function applyParticipantRole(
  participant: any,
  collected: Partial<Record<TargetFieldKind, string>>,
  rowIndex: number,
  warnings: ImportRowWarning[],
): void {
  const raw = collected.participantRole?.trim();
  if (!raw) return;

  const { role, matched } = resolveParticipantRole(raw);
  if (matched) {
    participant.participantRole = role;
    return;
  }

  warnings.push({
    rowIndex,
    field: 'participantRole',
    originalValue: raw,
    reason: 'unrecognized participant role',
  });
}

function applyRatings(participant: any, ratingItems: Array<{ scaleName: string; value: number }>): void {
  if (!ratingItems.length) return;
  participant.timeItems = ratingItems.map(({ scaleName, value }) => ({
    itemType: `SCALE.RATING.SINGLES.${scaleName}`,
    itemValue: { [`${scaleName.toLowerCase()}Rating`]: value },
  }));
}

function applySplit(collected: Partial<Record<TargetFieldKind, string>>, field: TargetField, raw: string): void {
  if (!field.split) return;
  const pieces = raw.split(field.split.delimiter);
  field.split.pieces.forEach((pieceField, i) => {
    if (!pieceField || pieceField.kind === 'ignore' || pieceField.kind === 'split') return;
    const value = (pieces[i] ?? '').trim();
    if (value) collected[pieceField.kind] = value;
  });
}

function normalizeSex(sex: string): string | undefined {
  const upper = sex.toUpperCase();
  if (VALID_SEX_VALUES.has(upper)) return upper;
  if (FEMALE_PREFIXES.has(sex[0]?.toUpperCase())) return 'FEMALE';
  if (MALE_PREFIXES.has(sex[0]?.toUpperCase())) return 'MALE';
  return undefined;
}
