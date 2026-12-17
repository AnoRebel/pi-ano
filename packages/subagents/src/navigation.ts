// Adapted from pi-subagents (MIT, GaganSD): https://github.com/GaganSD/coding-agent-toolkit/tree/main/pi-subagents
import { CustomEditor } from "@earendil-works/pi-coding-agent";
import { getKeybindings } from "@earendil-works/pi-tui";

/** Own only the plain Pi editor; never wrap or replace another extension\u0027s editor. */
export class BoundaryEditor extends CustomEditor {
  /** Down at the last line, or Left in an empty editor (where Left moves nothing), hands focus to the roster. */
  onDownBoundary?: () => void;
  override handleInput(data: string): void {
    if (this.onDownBoundary && getKeybindings().matches(data, "tui.editor.cursorLeft") && this.focused
      && !this.isShowingAutocomplete() && this.getText() === "") { this.onDownBoundary(); return; }
    const canLeave = getKeybindings().matches(data, "tui.editor.cursorDown")
      && this.focused && !this.isShowingAutocomplete();
    const before = canLeave ? this.getCursor() : undefined;
    const text = canLeave ? this.getText() : undefined;
    super.handleInput(data);
    if (before && this.focused && !this.isShowingAutocomplete()) {
      const after = this.getCursor();
      if (after.line === before.line && after.col === before.col && this.getText() === text) this.onDownBoundary?.();
    }
  }
}
