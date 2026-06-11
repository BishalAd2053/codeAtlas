export interface Logger {
  info(msg: string): void;
  error(msg: string): void;
}

export function createLogger(scope: string): Logger {
  return {
    info(msg: string): void {
      console.log(`[${scope}] ${msg}`);
    },
    error(msg: string): void {
      console.error(`[${scope}] ERROR ${msg}`);
    },
  };
}
