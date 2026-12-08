import type { ExtensionUIContext } from "@earendil-works/pi-coding-agent";

/**
 * Wraps a UI so dialogs close when the caller aborts.
 * Ported from the local permissions extension; kept here so packages need no
 * cross-package dependency for this behaviour.
 */
export function abortableUi(ui: ExtensionUIContext, signal: AbortSignal): ExtensionUIContext {
  return {
    ...ui,
    select: (title, items, options) => ui.select(title, items, { ...options, signal }),
    input: (title, initial, options) => ui.input(title, initial, { ...options, signal }),
    custom: (async (factory: any, options?: any): Promise<any> => {
      if (signal.aborted) return undefined;
      let cancel: (() => void) | undefined;
      try {
        return await ui.custom(
          (tui, theme, keys, done) => {
            cancel = () => done(undefined);
            signal.addEventListener("abort", cancel, { once: true });
            if (signal.aborted) {
              cancel();
              return { render: () => [], invalidate: () => {} };
            }
            return factory(tui, theme, keys, done);
          },
          options,
        );
      } finally {
        if (cancel) signal.removeEventListener("abort", cancel);
      }
    }) as ExtensionUIContext["custom"],
  } as ExtensionUIContext;
}
