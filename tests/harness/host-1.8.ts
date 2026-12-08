import type { HostProbeInput } from "../../packages/shared/src/host";

const fn = (): void => {};

export const host18: HostProbeInput = {
  mode: "tui",
  hasUI: true,
  env: { PI_CODING_AGENT_VERSION: "1.8.0" },
  ui: {
    custom: fn,
    setWidget: fn,
    setStatus: fn,
    setFooter: fn,
    setHeader: fn,
    setEditorComponent: fn,
    select: fn,
    confirm: fn,
    input: fn,
    notify: fn,
  },
  events: { on: fn, emit: fn },
};
