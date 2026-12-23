import type { FillFacts, FillOption, FlexPlace } from "@widgetloom/protocol";

type Axis = "width" | "height";

/**
 * What the running layout says about filling one axis. `flexUnlimited`: the
 * Row or Column itself has no limit there. `mixed`: the widget is built in
 * several places that disagree.
 */
export type FillVerdict = "size" | "expand" | "flexUnlimited" | "unlimited" | "mixed" | "unknown";

/** [facts]: every widget on screen the same constructor call built. */
export function fillVerdict(facts: readonly (FillFacts | null)[], axis: Axis): FillVerdict {
  if (facts.length === 0 || facts.some((f) => !f)) return "unknown";
  const each = facts.map((f): FillVerdict => {
    if (f![axis]) return "size";
    if (f!.flexAxis !== axis) return "unlimited";
    return f!.flexBounded ? "expand" : "flexUnlimited";
  });
  return each.every((v) => v === each[0]) ? each[0] : "mixed";
}

const noEdge = (axis: Axis) => `has no ${axis} limit here: it scrolls, or is as big as what is in it. So there is no edge to fill to.`;

/** The reason Fill can't be written at all, whatever the source looks like. */
export function fillRefusal(verdict: FillVerdict, axis: Axis, widgetType: string, copies: number): string | undefined {
  switch (verdict) {
    case "flexUnlimited":
      return `The Row or Column around this ${widgetType} ${noEdge(axis)}`;
    case "unlimited":
      return `The place this ${widgetType} is in ${noEdge(axis)}`;
    case "mixed":
      return `This ${widgetType} is on screen in ${copies} places, and it can only fill the ${axis} in some of them.`;
    default:
      return undefined;
  }
}

/** What Fill does for a widget, known before it is asked for. The engine refuses the same cases. */
export function fillOption(
  facts: readonly (FillFacts | null)[],
  place: FlexPlace | undefined,
  axis: Axis,
  widgetType: string,
): FillOption {
  const verdict = fillVerdict(facts, axis);
  const none = (reason: string): FillOption => ({ how: "none", reason });
  const refused = fillRefusal(verdict, axis, widgetType, facts.length);
  if (refused) return none(refused);
  if (verdict === "size") return { how: "size" };
  const onAxis = place && (!place.axis || place.axis === axis) && place.inside === undefined;
  if (!onAxis) {
    if (verdict === "unknown") return { how: "size" };
    return none(`The Row or Column around this ${widgetType} is written in another part of the code, so Expanded can't be added here.`);
  }
  if (!place.axis) return none("The direction of this Flex is decided while the app runs, so Fill can't be written for it.");
  if (place.through) {
    return none(`The ${place.through} around this ${widgetType} is what the ${place.parent} sizes. Wrap the ${place.through} in Expanded to fill the ${axis}.`);
  }
  if (verdict === "unknown") return none(`The app didn't say how much room this ${place.parent} has, so Fill could break its layout. Press Refresh and try again.`);
  return { how: "expand" };
}
