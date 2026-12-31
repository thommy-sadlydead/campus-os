import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

// The website also runs inside the Campus OS app for iPhone, iPad and Mac
// (ios/, a Capacitor shell around this same site; the Mac app is the same
// app built with Mac Catalyst; see ios/README.md). These are the native
// features it can use there. On the web isNativeApp() is false and none of
// the plugins below are called. Client-side only.

export function isNativeApp(): boolean {
  return typeof window !== "undefined" && Capacitor.isNativePlatform();
}

/**
 * Which device the app is on, for wording ("Saved on this Mac"). Capacitor
 * says "ios" on all three. The iPad's web view also says "Macintosh" in
 * its user agent, so a Mac is told apart by having no touch screen.
 */
export function nativeDevice(): "iPhone" | "iPad" | "Mac" {
  if (typeof navigator === "undefined") return "iPhone";
  if (/iPhone|iPod/.test(navigator.userAgent)) return "iPhone";
  if (/Macintosh/.test(navigator.userAgent)) return navigator.maxTouchPoints > 0 ? "iPad" : "Mac";
  return /iPad/.test(navigator.userAgent) ? "iPad" : "iPhone";
}

/** A recording waiting in the app to be added to a class (ios/App/App/SharedInbox.swift). */
export interface InboxItem {
  id: string;
  title: string;
  fileName: string;
  contentType: string;
  size: number;
  /** ISO time the audio was recorded, when the file says. */
  recordedAt?: string;
  durationSeconds?: number;
  addedAt: string;
  /** "share" came from Voice Memos or another app; "recorder" was recorded in Campus OS. */
  source: "share" | "recorder";
}

interface SharedInboxPlugin {
  list(): Promise<{ items: InboxItem[] }>;
  readChunk(options: { id: string; offset: number }): Promise<{ data: string; bytes: number; done: boolean }>;
  remove(options: { id: string }): Promise<void>;
}

export type NativeRecorderState = "idle" | "recording" | "paused" | "error";

export interface NativeRecorderStatus {
  state: NativeRecorderState;
  elapsedSeconds: number;
  /** Paused by a call, another app or iOS, not by the student. */
  interrupted?: boolean;
  /** App 1.2+: brought back after Campus OS closed mid-recording. */
  recovered?: boolean;
  title?: string;
  message?: string;
}

interface NativeRecorderPlugin {
  start(options: { title: string }): Promise<NativeRecorderStatus>;
  pause(): Promise<NativeRecorderStatus>;
  resume(): Promise<NativeRecorderStatus>;
  stop(): Promise<{ id: string; durationSeconds: number; size: number }>;
  discard(): Promise<void>;
  status(): Promise<NativeRecorderStatus>;
  addListener(event: "level", listener: (data: { level: number }) => void): Promise<PluginListenerHandle>;
  addListener(event: "stateChange", listener: (data: NativeRecorderStatus) => void): Promise<PluginListenerHandle>;
}

interface AuthSessionPlugin {
  start(options: { url: string; callbackScheme?: string }): Promise<{ url: string }>;
}

export interface NativeStoreProduct {
  id: string;
  displayName: string;
  /** Localized by the App Store, like "$9.99". */
  displayPrice: string;
}

/** Apple in-app purchase (ios/App/App/NativeStorePlugin.swift). Each transaction is a JWS for the server to verify. */
interface NativeStorePlugin {
  products(options: { productIds: string[] }): Promise<{ products: NativeStoreProduct[] }>;
  purchase(options: { productId: string; accountToken: string }): Promise<
    { status: "purchased"; jws: string } | { status: "pending" } | { status: "cancelled" }
  >;
  restore(): Promise<{ transactions: string[] }>;
  /** Apple's offer-code sheet; resolves after it closes with the current subscriptions (none on iOS 15). App 1.1+. */
  redeemCode(): Promise<{ transactions: string[] }>;
  addListener(event: "transaction", listener: (data: { jws: string }) => void): Promise<PluginListenerHandle>;
}

/** A tap of the Taptic Engine (ios/App/App/HapticsPlugin.swift). App 1.3+. */
interface HapticsPlugin {
  impact(options: { style: "light" | "medium" | "heavy" }): Promise<void>;
}

/**
 * Apple's age range for the person using this iPhone or iPad
 * (ios/App/App/AgeRangePlugin.swift; not in any released app build yet).
 * `ageRange` is false where the law doesn't ask for it, on older systems and
 * on the Mac. `shared: false` means they said no.
 */
interface AgeRangePlugin {
  requirements(): Promise<{ supported: boolean; ageRange: boolean; parentConsent: boolean }>;
  requestRange(): Promise<{ shared: boolean; lower?: number; upper?: number }>;
}

export const SharedInbox = registerPlugin<SharedInboxPlugin>("SharedInbox");
export const NativeRecorder = registerPlugin<NativeRecorderPlugin>("NativeRecorder");
export const AuthSession = registerPlugin<AuthSessionPlugin>("AuthSession");
export const NativeStore = registerPlugin<NativeStorePlugin>("NativeStore");
export const AgeRangeNative = registerPlugin<AgeRangePlugin>("AgeRange");
const NativeHaptics = registerPlugin<HapticsPlugin>("Haptics");

/**
 * A small physical tap for checking something off and starting or stopping
 * a recording: the Taptic Engine in the app (once a build has the plugin),
 * the vibration API on Android browsers, nothing elsewhere.
 */
export function haptic(style: "light" | "medium" | "heavy" = "light"): void {
  if (typeof window === "undefined") return;
  if (isNativeApp() && Capacitor.isPluginAvailable("Haptics")) {
    NativeHaptics.impact({ style }).catch(() => {});
    return;
  }
  navigator.vibrate?.(style === "heavy" ? 20 : 10);
}

/** True in an app build that has this native plugin (an older build might not). */
export function hasNativePlugin(name: "SharedInbox" | "NativeRecorder" | "AuthSession" | "NativeStore" | "AgeRange"): boolean {
  return isNativeApp() && Capacitor.isPluginAvailable(name);
}

/**
 * True when the app build's plugin has this method. Builds don't update
 * with the website, so a method added in a later build (like
 * NativeStore.redeemCode) has to be checked before it's offered.
 */
export function hasNativeMethod(plugin: "NativeStore", method: string): boolean {
  if (!hasNativePlugin(plugin)) return false;
  const headers = (window as { Capacitor?: { PluginHeaders?: { name: string; methods?: { name: string }[] }[] } })
    .Capacitor?.PluginHeaders;
  return headers?.find((h) => h.name === plugin)?.methods?.some((m) => m.name === method) ?? false;
}

/** The error code a plugin rejected with, such as "cancelled" or "denied". */
export function nativeErrorCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : undefined;
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Reads a recording out of the app's inbox as a File, a couple of
 * megabytes at a time, so it can go through the same upload as a file
 * picked on the website (saveLectureAudio).
 */
export async function readInboxFile(item: InboxItem, onProgress?: (fraction: number) => void): Promise<File> {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (;;) {
    const chunk = await SharedInbox.readChunk({ id: item.id, offset });
    parts.push(base64ToBytes(chunk.data));
    offset += chunk.bytes;
    onProgress?.(item.size > 0 ? Math.min(1, offset / item.size) : 1);
    if (chunk.done || chunk.bytes === 0) break;
  }
  const extension = item.fileName.split(".").pop() || "m4a";
  const name = item.title.replace(/[^\w-]+/g, "-").slice(0, 60) || "recording";
  return new File(parts, `${name}.${extension}`, { type: item.contentType || "audio/mp4" });
}
