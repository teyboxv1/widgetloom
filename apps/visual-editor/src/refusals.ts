import type { EngineErrorCode } from "@widgetloom/protocol";

export interface RefusalHelp {
  title: string;
  /** Only where the message itself has no next step: every other refusal ends with one. */
  hint?: string;
  /** The fix is in the source: offer Jump to Source. */
  inSource?: boolean;
}

/** Plain-language title for every engine refusal. The message says why, and what to do next. */
export const refusalHelp: Record<EngineErrorCode, RefusalHelp> = {
  invalidRequest: { title: "Widgetloom made a mistake", hint: "Nothing was changed. Please report this with the Widgetloom output log." },
  invalidOperation: { title: "This value doesn't work" },
  fileNotFound: { title: "The file is gone" },
  outsideWorkspace: { title: "Not in the open folder" },
  generatedFile: { title: "This code is written by a tool" },
  staleSource: { title: "The file changed" },
  noWidgetAtLocation: { title: "Widget not found in the code" },
  unresolvedWidget: { title: "Dart doesn't know this widget" },
  unsupportedWidget: { title: "This widget can't be changed here" },
  unsupportedOperation: { title: "This can't be done here", inSource: true },
  nonLiteralValue: { title: "The value comes from your code", inSource: true },
  themeDerivedValue: { title: "The value comes from the theme", inSource: true },
  constContext: { title: "This code is marked const", inSource: true },
  syntaxErrorAtTarget: { title: "The code has a typing error", inSource: true },
  validationFailed: { title: "The change would break the code", inSource: true },
};
