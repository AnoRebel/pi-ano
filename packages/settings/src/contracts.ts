import type { DisplayPatch, DisplayProvenance, SidebarPanelSetting, SidebarStatus } from "@anorebel/pi-ano-shared";
import type { SettingsRow, SettingsTab } from "@anorebel/pi-ano-shared";
import { SETTINGS_TABS } from "@anorebel/pi-ano-shared";

export const HUB_TABS = SETTINGS_TABS;
export type HubTab = SettingsTab;
export type EditableTab = 'general' | 'appearance' | 'helpers';
export type HelperId = 'recap' | 'heads-up' | 'next';
export type HelperFlags = Record<HelperId, boolean>;
export interface GeneralValues { quietStartup: boolean | 'header'; collapseChangelog: boolean }
export type AppearanceValues = Required<DisplayPatch>;
export interface HubSnapshot { general: GeneralValues; appearance: AppearanceValues | null; helpers: HelperFlags | null }
export type HubDefaults = HubSnapshot;
export type HubEdit = { tab:'general'; patch:Partial<GeneralValues> } | { tab:'appearance'; patch:DisplayPatch } | { tab:'helpers'; patch:Partial<HelperFlags> };
export interface AppearanceSnapshot {
  values: AppearanceValues;
  stored: DisplayPatch;
  provenance: DisplayProvenance;
  panels: readonly SidebarPanelSetting[];
  sidebar: SidebarStatus;
  available: boolean;
}
export interface AppearancePreview {
  isCurrent(): boolean;
  update(patch: DisplayPatch): void;
  save(): Promise<AppearanceSnapshot>;
  discard(): void;
}
export interface AtelierSettingsOwner { isCurrent(): boolean; read(): AppearanceSnapshot; defaults(): AppearanceValues; beginPreview(): AppearancePreview }
export interface HelperSettingsOwner { isCurrent(): boolean; read(): HelperFlags; apply(flags: HelperFlags): void }
export const ATELIER_SETTINGS_EVENT = 'local-settings-hub:atelier:v1';
export const HELPER_SETTINGS_EVENT = 'local-settings-hub:helpers:v1';
export interface OwnerQuery<T> { version:1; sessionId:string; result?:T }
export type RowValue = string | boolean;
export type HubRow = SettingsRow;
/** The subset of Pi's theme the hub renders with. */
export interface ThemeLike {
  readonly name?: string;
  fg(color: string, text: string): string;
  bold(text: string): string;
}
