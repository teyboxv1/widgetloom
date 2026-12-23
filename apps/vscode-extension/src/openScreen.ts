import type { ProjectScreenInfo, TabRouteReason, WidgetLayout, WidgetRecord } from "@widgetloom/protocol";

/**
 * A click in the Screens list: shows the screen in the running app when that
 * takes nothing but a tap on the tab that belongs to it, and says how to get
 * there otherwise. The app is the user's: its code and state are not touched,
 * and no button is ever pressed on a guess. The companion answers with a tap
 * position only for a destination that demonstrably belongs to the screen
 * (`tab_route.dart`), and what the app then paints decides what is said.
 */
export interface ScreenHost {
  screens: readonly ProjectScreenInfo[];
  /** The project's widget classes. */
  ownClasses: string[];
  state(): { connected: boolean; starting: boolean; components: boolean; deviceSelect: boolean; applying: boolean; drawing: boolean };
  /** Another screen was clicked since. */
  superseded(): boolean;
  tree(): { records: ReadonlyMap<string, WidgetRecord>; rects: Record<string, WidgetLayout> };
  refresh(): Promise<void>;
  tabRoute(params: { runtimeId?: string; className: string; own: string[] }): Promise<{ x: number; y: number } | { why: TabRouteReason }>;
  /** Taps the app and refreshes the tree. */
  tap(x: number, y: number): Promise<void>;
}

export interface ScreenResult {
  showing: boolean;
  text: string;
  /** The screen's widget, to select. Only when it is showing. */
  runtimeId?: string;
}

/** A tab can hold tabs of its own: one tap per level. */
const MAX_TAPS = 3;
/** Pages slide in; the tap's own refresh may have come too early. */
const SETTLE_MS = 250;
const SETTLE_TRIES = 5;

const INTERACT = "Press Shift+V to use the app";

/** How much of the widget is on screen: 0 when the app does not paint it. */
function shownPart(l: WidgetLayout | undefined): number {
  if (!l || l.painted === false) return 0;
  const area = l.box[2] * l.box[3];
  return area > 0 ? (Math.max(0, l.visible[2]) * Math.max(0, l.visible[3])) / area : 0;
}

/** The instance of [name] that shows most, and how much of it. */
function find(host: ScreenHost, name: string): { id: string; part: number } | undefined {
  const { records, rects } = host.tree();
  let best: { id: string; part: number } | undefined;
  for (const r of records.values()) {
    if (r.widgetType !== name || !r.createdByLocalProject) continue;
    const part = shownPart(rects[r.runtimeId]);
    if (!best || part > best.part) best = { id: r.runtimeId, part };
  }
  return best;
}

const an = (word: string) => `${/^[aeiou]/i.test(word) ? "an" : "a"} ${word}`;
/** `orderId` → "order id". */
const words = (name: string) => name.replace(/^_+/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

/** The way to a screen that no tab leads to, as far as the code says it. */
export function howToReach(screen: ProjectScreenInfo, screens: readonly ProjectScreenInfo[], ownClasses: readonly string[]): string {
  // The same screen may be opened from several places: one that names what to tap says more.
  const from = screen.opensFrom?.find((o) => o.tap) ?? screen.opensFrom?.[0];
  const need = screen.needs?.[0];
  if (!from) return `${screen.name} is not open in the app, and there is no tab for it that can be tapped safely from here. ${INTERACT} and go to it there.`;
  const why = need ? `${screen.name} needs ${an(words(need))}, so it can't open by itself.` : `${screen.name} opens from ${from.widget}.`;
  const onScreen = screens.some((s) => s.name === from.widget);
  const way =
    from.tap && ownClasses.includes(from.tap)
      ? `tap ${an(from.tap)}${onScreen ? ` on ${from.widget}` : ""}`
      : onScreen
        ? `open it from ${from.widget}`
        : `tap ${an(from.widget)}`;
  return `${why} ${INTERACT}, then ${way}.`;
}

function reasonText(why: TabRouteReason, screen: ProjectScreenInfo, host: ScreenHost): string {
  const { name } = screen;
  const again = `then click ${name} here again`;
  switch (why) {
    case "route": {
      const top = host.screens.find((s) => s.name !== name && s.reasons.includes("route") && (find(host, s.name)?.part ?? 0) > 0);
      return `${top?.name ?? "Another screen"} is open on top of ${name}. ${INTERACT}, go back in it, ${again}.`;
    }
    case "overlay":
      return `Something is open on top of the tabs, such as a dialog or a menu. ${INTERACT}, close it, ${again}.`;
    case "offscreen":
      return `The tab for ${name} is scrolled out of view. ${INTERACT}, scroll the tabs until you see it, ${again}.`;
    case "disabled":
      return `The app has turned off the tab for ${name} right now. ${INTERACT} and do what turns it on, ${again}.`;
    case "hidden":
      return `The app is hiding ${name} right now. ${INTERACT} and go to it there.`;
    default:
      return howToReach(screen, host.screens, host.ownClasses);
  }
}

/** Undefined when another click took over. */
export async function openScreen(screen: ProjectScreenInfo, host: ScreenHost): Promise<ScreenResult | undefined> {
  const { name } = screen;
  const no = (text: string): ScreenResult => ({ showing: false, text });
  const s = host.state();
  if (s.components) return no(`Opened the code of ${name}. To see the screen itself, choose Back to main canvas, then click it again.`);
  if (!s.connected) return no(`Opened the code of ${name}. ${s.starting ? "The app is still starting: click the screen again when it is running." : "Start your app to see the screen itself."}`);
  if (s.applying) return no(`A change is still being applied. Wait for it to finish, then click ${name} again.`);

  await host.refresh();
  for (let taps = 0; ; taps++) {
    if (host.superseded()) return undefined;
    const now = find(host, name);
    if (now && now.part > 0) return { showing: true, runtimeId: now.id, text: taps === 0 ? `${name} is already showing.` : `Now showing ${name}.` };
    if (!host.state().connected) return no(`The app stopped, so ${name} can't be shown. Start it again.`);
    if (!host.state().drawing) return no(`The app is not in front, so it can't switch screens. Bring its window to the front, then click ${name} again.`);
    if (host.state().deviceSelect) return no(`Select on device is on, so the app doesn't react to taps. Turn it off in the toolbar menu, then click ${name} again.`);
    // An edit that began meanwhile replaces the tree: positions would be from before it.
    if (host.state().applying) return no(`A change is still being applied. Wait for it to finish, then click ${name} again.`);
    if (taps === MAX_TAPS) break;

    const route = await host.tabRoute({ ...(now ? { runtimeId: now.id } : {}), className: name, own: host.ownClasses });
    if (host.superseded()) return undefined;
    if ("why" in route) {
      // A tab tapped on the way there may still be all that was needed.
      return no(reasonText(route.why, screen, host));
    }
    await host.tap(route.x, route.y);
    for (let i = 0; i < SETTLE_TRIES && !host.superseded() && (find(host, name)?.part ?? 0) < 0.99; i++) {
      await new Promise((r) => setTimeout(r, SETTLE_MS));
      await host.refresh();
    }
  }
  return no(`Tapped the tab for ${name}, but the app did not show it. ${INTERACT} and go to it there.`);
}
