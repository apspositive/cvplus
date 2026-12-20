declare module "ws" {
  import { EventEmitter } from "node:events";

  export default class WebSocket extends EventEmitter {
    constructor(address: string, options?: Record<string, unknown>);
    readyState: number;
    send(data: string, cb?: (error?: Error) => void): void;
    close(): void;
  }
}
