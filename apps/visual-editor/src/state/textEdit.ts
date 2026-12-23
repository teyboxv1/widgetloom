import { create } from "zustand";
import { useEditor, wantedId } from "../store";
import { refuseNotShowing } from "./painted";

interface TextEditState {
  /** The Text, or the button, whose words are typed over on the canvas. */
  id?: string;
  close(): void;
}

export const useTextEdit = create<TextEditState>((set) => ({ close: () => set({ id: undefined }) }));

/** Whether the words of [id] are what a double-click or Enter on it is about. Text from the code counts: it says why it can't be typed over. */
export function hasWords(id: string | undefined): boolean {
  const record = id ? useEditor.getState().records[id] : undefined;
  return !!record?.editable && record.supportedOperations.includes("setText");
}

/** Opens the field over the words of [id] on the canvas, and selects the widget if it isn't yet. */
export function editText(id: string): void {
  if (!hasWords(id) || refuseNotShowing(id)) return;
  const { busy, preview, select, several } = useEditor.getState();
  if (busy || preview) {
    useEditor.setState({ status: { tone: "info", text: busy ? "The last change is still being written. Try again in a moment." : "Apply or discard the code under review first." } });
    return;
  }
  if (several || wantedId(useEditor.getState()) !== id) select(id);
  useTextEdit.setState({ id });
}
