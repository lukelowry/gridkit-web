declare module '#solver-adapter' {
  export const formats: import('solver').Formats;
  export const wasm: ((module: string, signal: AbortSignal) => Promise<import('solver').Solver | null>) | null;
}
