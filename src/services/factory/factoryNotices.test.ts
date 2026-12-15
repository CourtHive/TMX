import { mocksEngine, tournamentEngine, globalState } from 'competition-factory';
import { onFactoryNotice } from './factoryNotices';
import { describe, expect, it } from 'vitest';

describe('onFactoryNotice: one factory subscription per topic, fanned out', () => {
  it('every observer of a topic receives its notices, and one that unsubscribes stops', () => {
    mocksEngine.generateTournamentRecord({ setState: true });
    const first: string[] = [];
    const second: string[] = [];
    const stopFirst = onFactoryNotice('modifyTournamentDetail', () => first.push('notice'));
    onFactoryNotice('modifyTournamentDetail', () => second.push('notice'));

    tournamentEngine.executionQueue([{ method: 'setTournamentName', params: { tournamentName: 'One' } }]);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(1);

    stopFirst();
    tournamentEngine.executionQueue([{ method: 'setTournamentName', params: { tournamentName: 'Two' } }]);
    expect(first).toHaveLength(1);
    expect(second).toHaveLength(2);
  });

  it('an observer that throws does not cost the others the notice', () => {
    mocksEngine.generateTournamentRecord({ setState: true });
    const received: string[] = [];
    onFactoryNotice('modifyTournamentDetail', () => {
      throw new Error('observer failed');
    });
    onFactoryNotice('modifyTournamentDetail', () => received.push('notice'));
    tournamentEngine.executionQueue([{ method: 'setTournamentName', params: { tournamentName: 'Three' } }]);
    expect(received).toHaveLength(1);
  });

  it('the factory holds one handler per topic: subscribing directly would replace the routed one', () => {
    const received: string[] = [];
    onFactoryNotice('modifyTournamentDetail', () => received.push('routed'));
    mocksEngine.generateTournamentRecord({ setState: true });
    globalState.setSubscriptions({ subscriptions: { modifyTournamentDetail: () => undefined } });
    tournamentEngine.executionQueue([{ method: 'setTournamentName', params: { tournamentName: 'Four' } }]);
    // why every TMX subscription goes through onFactoryNotice
    expect(received).toHaveLength(0);
  });
});
