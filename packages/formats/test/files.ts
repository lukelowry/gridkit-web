import { pack } from '../src/messagepack.js';
import type { Case } from 'formats';

export const parseCase = (text: string): Case => JSON.parse(text);
/** The MessagePack of `value`. */
export const packed = (value: unknown) => pack(JSON.stringify(value));
export const packedFile = (name: string, value: unknown) => new File([packed(value)], name, { type: 'application/msgpack' });
