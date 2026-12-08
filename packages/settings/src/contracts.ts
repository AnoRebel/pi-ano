import type { SettingsRow, SettingsRowValue, SettingsTab } from "@anorebel/pi-ano-shared";
import { SETTINGS_TABS } from "@anorebel/pi-ano-shared";

export const HUB_TABS = SETTINGS_TABS;
export type HubTab = SettingsTab;
export interface GeneralValues { quietStartup: boolean | 'header'; collapseChangelog: boolean }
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
