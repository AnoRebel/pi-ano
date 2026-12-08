import type { SettingsOwnerRegistry, SettingsTab } from "@anorebel/pi-ano-shared";
export {
  createOwnerRegistry,
  registerOwner,
  OWNER_REGISTER_EVENT,
  SETTINGS_OWNER_VERSION,
} from "@anorebel/pi-ano-shared";

export type {
  OwnerRegisterRequest,
  OwnerRegistration,
  RegisteredOwner,
  SettingsOwner,
  SettingsOwnerRegistry,
  SettingsRow,
  SettingsTab,
} from "@anorebel/pi-ano-shared";

// Backwards-compatible aliases used by the hub view.
export type { SettingsRow as HubRow, SettingsTab as HubTab } from "@anorebel/pi-ano-shared";

export const NATIVE_HUB_TABS: readonly SettingsTab[] = ["general", "models", "tools"];

/** Native tabs plus only the owner tabs that are actually registered. */
export function availableHubTabs(registry: SettingsOwnerRegistry, sessionId: string): SettingsTab[] {
  const ownerTabs = registry.list(sessionId).flatMap((owner) => [...owner.tabs]);
  return [...new Set([...NATIVE_HUB_TABS, ...ownerTabs])];
}
