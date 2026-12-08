import type { HostProbeInput } from "../../packages/shared/src/host";

const fn = (): void => {};

/** Models a limited host: custom screens exist, widgets and surface factories do not. */
export const host17: HostProbeInput = {
  mode: "tui",
  hasUI: true,
  env: { PI_CODING_AGENT_VERSION: "1.7.0" },
  ui: {
    custom: fn,
    select: fn,
    confirm: fn,
    input: fn,
    notify: fn,
  },
};
