/**
 * UTR match export functionality.
 * Formats completed matches for UTR (Universal Tennis Rating) submission.
 */
import { UTR_ORGANISATION_ID } from 'services/import/utrProfile';
import type { Participant, Address } from 'competition-factory';
import { tournamentEngine } from 'services/factory/engine';
import { matchUpTypes, tools } from 'competition-factory';
import { downloadText } from './download';

import { DRAW_NAME, DRAW_TYPE, UTR } from 'constants/tmxConstants';

const { SINGLES, DOUBLES } = matchUpTypes;

function dateFormatUTR(date?: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(date ?? '');
  return parts ? `${parts[2]}/${parts[3]}/${parts[1]}` : '';
}

// Older TMX records also carry addresses and college directly on the participant.
type UtrPlayer = Participant & { addresses?: (Address & { nationalityCode?: string })[]; college?: string };
function playerFields(player?: UtrPlayer) {
  const person = player?.person;
  const legacyAddress = player?.addresses?.[0];
  const address = person?.addresses?.[0] ?? legacyAddress;
  return {
    name: player?.participantName,
    thirdPartyId: player?.participantId,
    utrId: person?.personOtherIds?.find((id) => id.organisationId === UTR_ORGANISATION_ID)?.personId,
    gender: person?.sex?.slice(0, 1),
    dob: person?.birthDate,
    city: address?.city,
    state: address?.state,
    country: address?.countryCode ?? legacyAddress?.nationalityCode ?? person?.nationalityCode,
    college: player?.college,
  };
}

function playerColumns(label: string, key: string) {
  return {
    [label + ' Name']: [key + '.name'],
    [label + ' Third Party ID']: [key + '.thirdPartyId'],
    [label + ' UTR ID']: [key + '.utrId'],
    [label + ' Gender']: [key + '.gender'],
    [label + ' DOB']: [key + '.dob'],
    [label + ' City']: [key + '.city'],
    [label + ' State']: [key + '.state'],
    [label + ' Country']: [key + '.country'],
    [label + ' College']: [key + '.college'],
  };
}

export function downloadUTRmatches(): void {
  const { tournamentInfo } = tournamentEngine.getTournamentInfo();
  if (!tournamentInfo) return;
  // A team dual's own result is not a rated match; only its singles and doubles lines are.
  const { completedMatchUps = [] } = tournamentEngine.tournamentMatchUps({
    matchUpFilters: { matchUpTypes: [SINGLES, DOUBLES] },
    context: {
      tournamentSanctionBody: tournamentInfo.parentOrganisation?.organisationName,
      tournamentStartDate: dateFormatUTR(tournamentInfo.startDate),
      tournamentEndDate: dateFormatUTR(tournamentInfo.endDate),
      tournamentEventSource: 'CourtHive',
      tournamentEventCategory: 'Junior',
      tournamentEventType: 'Tournament',
      ...tournamentInfo,
      idType: UTR,
    },
  });

  const matchUpsWinnersLosers = completedMatchUps.map((matchUp) => {
    const { winningSide, sides, score } = matchUp;
    const winner = sides?.find((side) => side.sideNumber === winningSide)?.participant;
    const loser = sides?.find((side) => side.sideNumber !== winningSide)?.participant;
    const winners = matchUp.matchUpType === SINGLES ? [winner] : (winner?.individualParticipants ?? []);
    const losers = matchUp.matchUpType === SINGLES ? [loser] : (loser?.individualParticipants ?? []);
    return {
      ...matchUp,
      winnerScore: winningSide === 2 ? score?.scoreStringSide2 : score?.scoreStringSide1,
      winner1: playerFields(winners[0]),
      winner2: playerFields(winners[1]),
      loser1: playerFields(losers[0]),
      loser2: playerFields(losers[1]),
    };
  });

  const config = {
    columnAccessors: [''],
    columnTransform: {
      Date: ['tournamentEndDate'],
      ...playerColumns('Winner 1', 'winner1'),
      ...playerColumns('Winner 2', 'winner2'),
      ...playerColumns('Loser 1', 'loser1'),
      ...playerColumns('Loser 2', 'loser2'),
      Score: ['winnerScore'],
      'Id Type': ['idType'],
      'Draw Name': [DRAW_NAME],
      'Draw Gender': ['gender'],
      'Draw Team Type': ['eventType'],
      'Draw Bracket Type': [''],
      'Draw Bracket Value': [''],
      'Draw Type': [DRAW_TYPE],
      'Tournament Name': ['tournamentName'],
      'Tournament URL': [''],
      'Tournament Start Date': ['tournamentStartDate'],
      'Tournament End Date': ['tournamentEndDate'],
      'Tournament City': [''],
      'Tournament State': [''],
      'Tournament Country': [''],
      'Tournament Country Code': [''],
      'Tournament Host': [''],
      'Tournament Location Type': [''],
      'Tournament Surface': [''],
      'Tournament Event Type': ['tournamentEventType'],
      'Tournament Event Category': ['tournamentEventCategory'],
      'Tournament Import Source': ['tournamentEventSource'],
      'Tournament Sanction Body': ['tournamentSanctionBody'],
      'Match ID': ['matchUpId'],
      'Tournament Event Grade': [''],
    },
  };

  // an array in and no header-only or transformed-JSON flag: JSON2CSV returns the CSV text
  const csv = tools.JSON2CSV(matchUpsWinnersLosers, config) as string;
  downloadText(`UTR-${tournamentInfo.tournamentId}.csv`, csv);
}
