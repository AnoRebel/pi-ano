import { isDeepStrictEqual } from 'node:util';
import { HUB_TABS, type HubTab, type HubSnapshot, type HubDefaults, type HubEdit } from './contracts.js';
const keys = ['quietStartup','collapseChangelog','externalEditor'];
/** Only General is drafted locally; owner tabs apply through their owner's set(). */
export function createHubState(initial:HubSnapshot, defaults:HubDefaults, tabs:readonly HubTab[] = HUB_TABS) {
  let values=structuredClone(initial), saved=structuredClone(initial);
  return {
    tab:(tabs[0] ?? 'general') as HubTab,
    tabs,
    focus:Object.fromEntries(tabs.map(tab=>[tab,''])) as Record<HubTab,string>,
    query:Object.fromEntries(tabs.map(tab=>[tab,''])) as Record<HubTab,string>,
    scroll:Object.fromEntries(tabs.map(tab=>[tab,0])) as Record<HubTab,number>,
    read:():HubSnapshot=>structuredClone(values),
    baseline:():HubSnapshot=>structuredClone(saved),
    change(edit:HubEdit) {
      if (edit.tab!=='general' || Object.keys(edit.patch).some(key=>!keys.includes(key))) throw new Error('Unsupported setting change');
      values={general:{...values.general,...structuredClone(edit.patch)}};
    },
    isDirty(tab:HubTab):boolean { return tab==='general' && !isDeepStrictEqual(values.general,saved.general); },
    dirtyTabs():'general'[] { return isDeepStrictEqual(values.general,saved.general) ? [] : ['general']; },
    undo(_tab:'general') { values=structuredClone(saved); },
    restoreDefaults(_tab:'general') { values={general:structuredClone(defaults.general)}; },
    markApplied(_tab:'general', snapshot:HubSnapshot['general']) {
      saved={general:structuredClone(snapshot)}; values={general:structuredClone(snapshot)};
    },
  };
}
export type HubState = ReturnType<typeof createHubState>;
