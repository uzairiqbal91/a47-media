// Minimal logger shim for local script execution
export const logger = {
  info: (obj: any, msg?: string) => console.log(msg || '', typeof obj === 'string' ? obj : JSON.stringify(obj)),
  warn: (obj: any, msg?: string) => console.warn(msg || '', typeof obj === 'string' ? obj : JSON.stringify(obj)),
  error: (obj: any, msg?: string) => console.error(msg || '', typeof obj === 'string' ? obj : JSON.stringify(obj)),
  debug: (obj: any, msg?: string) => {},
};
