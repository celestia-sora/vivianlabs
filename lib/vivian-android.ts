// Android supplies this origin-bound WebMessageListener only in its own WebView.
// Keep this channel payload-free: no media, OAuth state, URL, or session token.
export type VivianAndroidAction = "camera" | "browser-connect" | "app-update";
type AndroidBridge = { postMessage: (action: VivianAndroidAction) => void };
type BridgeWindow = { VivianAndroid?: AndroidBridge };

export function hasVivianAndroid(): boolean {
  return typeof window !== "undefined" && typeof (window as Window & BridgeWindow).VivianAndroid?.postMessage === "function";
}

export function notifyVivianAndroid(action: VivianAndroidAction): boolean {
  if (typeof window === "undefined") return false;
  const bridge = (window as Window & BridgeWindow).VivianAndroid;
  if (typeof bridge?.postMessage !== "function") return false;
  // A present but unusable bridge must not fall through to embedded OAuth.
  bridge.postMessage(action);
  return true;
}
