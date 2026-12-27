/**
 * Feature flags — beta toggles persisted to localStorage.
 *
 * Standard features (Google Sheets import, tournament chat, unified entries
 * table, schedule2) are no longer flagged. The remaining flags are in-flight
 * beta features.
 */
export interface FeatureFlags {
  formatWizard: boolean;
  schedulePlan: boolean;
  /** The Desk mode in Schedule: Queue, On court and Completed for today. */
  scheduleDesk: boolean;
  /** Linked Tournaments panel in the tournament settings tab. */
  linkedTournaments: boolean;
  usePublishState: boolean;
  /** Demo-mode lockdown simulator (avatar menu). Off by default. */
  demoMode: boolean;
}

const defaults: FeatureFlags = {
  formatWizard: false,
  schedulePlan: false,
  scheduleDesk: false,
  linkedTournaments: false,
  usePublishState: false,
  demoMode: false,
};

let current: FeatureFlags = { ...defaults };

export const featureFlags = {
  get: (): Readonly<FeatureFlags> => current,
  set: (partial: Partial<FeatureFlags>) => {
    current = { ...current, ...partial };
  },
  reset: () => {
    current = { ...defaults };
  },
} as const;
