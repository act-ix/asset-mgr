/** Minimal typings for @marsaud/smb2 (no upstream types). Callback-style
 *  client used by the logging-destination probe (P8-04) and the log export
 *  job (P8-08, D§18). */
declare module '@marsaud/smb2' {
  interface Smb2Options {
    share: string; // \\\\host\\share
    domain: string;
    username: string;
    password: string;
    autoCloseTimeout?: number;
  }

  type Cb<T = void> = (err: Error | null, result?: T) => void;

  class SMB2 {
    constructor(options: Smb2Options);
    writeFile(path: string, data: string | Buffer, cb: Cb): void;
    readFile(path: string, cb: Cb<Buffer>): void;
    unlink(path: string, cb: Cb): void;
    mkdir(path: string, cb: Cb): void;
    exists(path: string, cb: Cb<boolean>): void;
    disconnect(): void;
  }

  export = SMB2;
}
