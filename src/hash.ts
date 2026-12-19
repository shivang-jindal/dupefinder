import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/**
 * Hash a file with SHA-256 without loading it all into memory.
 */
export function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    let settled = false;

    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      stream.destroy();
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    stream.on("error", fail);
    stream.on("data", (chunk) => {
      hash.update(chunk as Buffer);
    });
    stream.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(hash.digest("hex"));
    });
  });
}
