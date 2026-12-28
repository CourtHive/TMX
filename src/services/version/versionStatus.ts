export type FactoryMismatch = { level: 'patch' | 'minor' | 'major'; client: string; server: string };

let mismatch: FactoryMismatch | undefined;
/** The factory version the server last reported, whether or not it matches the client's. */
let serverFactoryVersion: string | undefined;
let deployedVersion: string | undefined;
let cachedUpdate = false;
const changes = new EventTarget();

export const getFactoryMismatch = () => mismatch;
export const getServerFactoryVersion = () => serverFactoryVersion;
export const setServerFactoryVersion = (version?: string) => {
  serverFactoryVersion = version;
};
export const getUpdateVersion = () => deployedVersion;
export const hasUpdate = () => cachedUpdate || !!deployedVersion;

export function onVersionChange(render: () => void): void {
  changes.addEventListener('change', render);
}

function changed(): void {
  changes.dispatchEvent(new Event('change'));
}

export function setFactoryMismatch(next?: FactoryMismatch): void {
  if (mismatch?.client === next?.client && mismatch?.server === next?.server) return;
  mismatch = next;
  changed();
}

export function setUpdateVersion(version?: string): void {
  if (version === deployedVersion) return;
  deployedVersion = version;
  changed();
}

export function markUpdateCached(): void {
  cachedUpdate = true;
  changed();
}

// TMX release manifests and the factory version endpoint report numeric package versions.
export function releaseParts(version: string | undefined): number[] | undefined {
  const match = typeof version === 'string' && /^(\d+)\.(\d+)\.(\d+)(?:[-+][\w.+-]+)?$/.exec(version);
  return match ? match.slice(1, 4).map(Number) : undefined;
}
