import type { SettingsRow, SettingsRowValue, SettingsTab } from "@anorebel/pi-ano-shared";
import { SETTINGS_TABS } from "@anorebel/pi-ano-shared";

export const HUB_TABS = SETTINGS_TABS;
export type HubTab = SettingsTab;
/** externalEditor: Pi's Ctrl+G command in the User settings; '' means the key is absent ($VISUAL/$EDITOR). */
export interface GeneralValues { quietStartup: boolean | 'header'; collapseChangelog: boolean; externalEditor: string }
export interface HubSnapshot { general: GeneralValues }
export type HubDefaults = HubSnapshot;
export type HubEdit = { tab:'general'; patch:Partial<GeneralValues> };
export type RowValue = SettingsRowValue;
export type HubRow = SettingsRow;
/** The subset of Pi's theme the hub renders with. */
export interface ThemeLike {
  readonly name?: string;
  fg(color: string, text: string): string;
  bold(text: string): string;
}
