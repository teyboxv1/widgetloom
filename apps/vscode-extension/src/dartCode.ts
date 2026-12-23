import * as vscode from "vscode";

export interface DartDebugSession {
  id: string;
  name: string;
  /** VM Service URI for clients (DDS), as published by Dart-Code. */
  vmServiceUri: string;
  /** Flutter device id from the launch configuration, when Dart-Code filled it in. */
  deviceId?: string;
}

/**
 * Tracks apps started by Dart-Code (the Dart/Flutter extension). Dart-Code's
 * debug adapter sends a `dart.debuggerUris` custom event with the app's VM
 * Service URI; we read it through VS Code's public debug API only.
 */
export class DartCodeSessions implements vscode.Disposable {
  private readonly sessions = new Map<string, DartDebugSession>();
  private readonly added = new vscode.EventEmitter<DartDebugSession>();
  private readonly removed = new vscode.EventEmitter<DartDebugSession>();
  private readonly subscriptions: vscode.Disposable[];
  readonly onDidAdd = this.added.event;
  readonly onDidRemove = this.removed.event;

  constructor() {
    this.subscriptions = [
      vscode.debug.onDidReceiveDebugSessionCustomEvent((e) => {
        if (e.event !== "dart.debuggerUris") return;
        const body = (e.body ?? {}) as { clientVmServiceUri?: string; vmServiceUri?: string };
        const uri = body.clientVmServiceUri || body.vmServiceUri;
        if (!uri) return;
        const deviceId = (e.session.configuration as { deviceId?: unknown }).deviceId;
        const session: DartDebugSession = {
          id: e.session.id,
          name: e.session.name,
          vmServiceUri: uri,
          deviceId: typeof deviceId === "string" ? deviceId : undefined,
        };
        this.sessions.set(session.id, session);
        this.added.fire(session);
      }),
      vscode.debug.onDidTerminateDebugSession((s) => {
        const session = this.sessions.get(s.id);
        if (!session) return;
        this.sessions.delete(s.id);
        this.removed.fire(session);
      }),
    ];
  }

  get all(): DartDebugSession[] {
    return [...this.sessions.values()];
  }

  dispose(): void {
    for (const s of this.subscriptions) s.dispose();
    this.added.dispose();
    this.removed.dispose();
  }
}
