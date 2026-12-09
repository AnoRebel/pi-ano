/**
 * Attaches the optional composer features (frame, selection) to whichever editor is mounted, and
 * re-attaches when the editor is swapped. Call `sync` after image tokens so selection is the
 * outermost patch: select-all then Backspace clears the prompt before atomic token delete runs.
 */
import { decorateComposer, type ComposerSource } from "./composer.js";
import { ComposerSelectionController, type ComposerSelectionEditor, type ComposerSelectionOptions } from "./composer-selection.js";
import { findEditor } from "./image-tokens.js";

export interface EditorFeatureOptions {
  composer?: () => ComposerSource;
  selection?: ComposerSelectionOptions;
}

export interface EditorFeatures {
  sync(root: unknown): void;
  dispose(): void;
}

const selectable = (editor: unknown): editor is ComposerSelectionEditor => {
  const value = editor as Record<string, unknown>;
  return typeof value.handleMouse === "function" && typeof value.render === "function" && typeof value.isShowingAutocomplete === "function";
};

export function createEditorFeatures(options: EditorFeatureOptions): EditorFeatures {
  let editor: unknown;
  let undo: Array<() => void> = [];
  const detach = (): void => {
    for (const restore of undo.reverse()) restore();
    undo = [];
    editor = undefined;
  };
  return {
    sync(root) {
      const found = findEditor(root);
      if (found === editor) return;
      detach();
      if (!found) return;
      editor = found;
      if (options.composer) undo.push(decorateComposer(found as never, options.composer));
      if (options.selection && selectable(found)) {
        const selection = new ComposerSelectionController();
        selection.attach(found, options.selection);
        undo.push(() => selection.dispose());
      }
    },
    dispose: detach,
  };
}
