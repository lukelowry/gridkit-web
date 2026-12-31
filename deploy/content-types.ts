/** The assets a browser refuses under another content type. */
export const contentTypes: Record<string, RegExp> = {
  '.css': /^text\/css$/,
  '.js': /^(text|application)\/javascript$/,
  '.mjs': /^(text|application)\/javascript$/,
  '.wasm': /^application\/wasm$/,
};
