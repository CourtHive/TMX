import { globalState } from 'competition-factory';

type NoticeObserver = (payload: any) => void;

const observers = new Map<string, Set<NoticeObserver>>();

/**
 * Observe a factory notice topic. TMX holds ONE factory subscription per topic and fans each notice out to every
 * observer of it here.
 *
 * The factory keeps one handler per topic and replaces it on every `setSubscriptions` (syncGlobalState), so two
 * modules subscribing directly take the topic from each other: the developer tools' logging and `initialState`'s
 * MODIFY_MATCHUP handler did, silently, and a cache kept current from notices would lose them whenever the other one
 * subscribed. Every TMX subscription goes through here.
 */
export function onFactoryNotice(topic: string, observer: NoticeObserver): () => void {
  let topicObservers = observers.get(topic);
  if (!topicObservers) {
    topicObservers = new Set();
    observers.set(topic, topicObservers);
    route(topic);
  }
  topicObservers.add(observer);
  return () => topicObservers.delete(observer);
}

function route(topic: string): void {
  globalState.setSubscriptions({ subscriptions: { [topic]: (payload: any) => deliver(topic, payload) } });
}

function deliver(topic: string, payload: any): void {
  for (const observer of observers.get(topic) ?? []) {
    try {
      observer(payload);
    } catch (err) {
      // one observer's failure must not cost the others the notice
      console.error('[factoryNotices] observer threw', topic, err);
    }
  }
}
