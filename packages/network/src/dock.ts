/** How much of the workspace the dock takes, in pixels from its right or its bottom. */
export interface Dock { readonly right: number; readonly bottom: number }
export const undocked: Dock = { right: 0, bottom: 0 };
