// esbuild loads the wallet's local Lucide icon files as literal SVG text.
declare module 'lucide-static/icons/*.svg' {
  const source: string;
  export default source;
}

interface Window {
  // Each WebView installs only its own app's bridge. A standalone browser
  // page or Chromium extension runs without access to any of these bridges.
  OthNative?: {
    load(): string;
    save(sealed: string): boolean;
    copy(text: string): boolean;
    reviewTransfer(request: number, order: string): void;
    cancelTransfer(request: number): void;
    lockTransfer(): void;
    protectedVault(): boolean;
    canProtect(): boolean;
    biometric(request: number, enroll: boolean): void;
  };
  OthRelay?: {
    post(id: number, port: number, body: string): void;
    cancel(id: number): void;
  };
  webkit?: {
    messageHandlers?: {
      oth?: {
        postMessage(message: {op: 'reviewTransfer', text: string}): Promise<string>;
        postMessage(message: {op: 'cancelTransfer'}): Promise<boolean>;
        postMessage(message: {op: 'load'}): Promise<string>;
        postMessage(message: {op: 'save' | 'copy', text: string}): Promise<boolean>;
      };
      proofRelay?: {
        postMessage(message: {id: number, port: number, body: string}): Promise<{code: number, text: string}>;
        postMessage(message: {cancel: number}): Promise<boolean>;
      };
    };
  };
  othLock?: () => void;
  othVaultResult?: (id: number, text: string) => void;
  othRelayResult?: (id: number, code: number, text: string) => void;
  stopOthWork?: () => void;
  othThermal?: (state: 'nominal' | 'warm' | 'hot') => void;
}
