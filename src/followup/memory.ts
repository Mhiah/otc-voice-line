// Where check-backs are remembered: one encrypted file on our own server.
//
// Not Twilio Conversation Memory. Its docs say it is "not intended for use with sensitive
// information about individuals", and a phone number next to an illness is exactly that.
// https://www.twilio.com/docs/conversations/memory
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CheckBack } from './plan.ts';

export interface Memory {
  load(): CheckBack[];
  save(list: readonly CheckBack[]): void;
}

const IV = 12;
const TAG = 16;

export class EncryptedFile implements Memory {
  private readonly path: string;
  private readonly key: Buffer;

  constructor(path: string, secret: string) {
    if (secret.length < 32) throw new Error('CHECK_BACK_KEY must be at least 32 characters.');
    this.path = path;
    this.key = createHash('sha256').update(secret).digest();
  }

  /** Stops with an error if the file was changed or the key is wrong, and never writes over it. */
  load(): CheckBack[] {
    if (!existsSync(this.path)) return [];
    const data = readFileSync(this.path);
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, data.subarray(0, IV), { authTagLength: TAG });
      decipher.setAuthTag(data.subarray(IV, IV + TAG));
      const text = Buffer.concat([decipher.update(data.subarray(IV + TAG)), decipher.final()]).toString('utf8');
      return JSON.parse(text) as CheckBack[];
    } catch {
      throw new Error('The check-back file cannot be read. Is CHECK_BACK_KEY the one it was saved with?');
    }
  }

  save(list: readonly CheckBack[]): void {
    const iv = randomBytes(IV);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv, { authTagLength: TAG });
    const body = Buffer.concat([cipher.update(JSON.stringify(list), 'utf8'), cipher.final()]);
    mkdirSync(dirname(this.path), { recursive: true });
    // Written beside the old file and then swapped, so a crash cannot leave half a file.
    const next = `${this.path}.next`;
    writeFileSync(next, Buffer.concat([iv, cipher.getAuthTag(), body]), { mode: 0o600 });
    renameSync(next, this.path);
  }
}
