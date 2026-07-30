import fs from "fs";
import crypto from "crypto";

export function hashFile(absPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha1");
    const stream = fs.createReadStream(absPath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
    stream.on("error", reject);
  });
}

export function hashBuffer(buf: Buffer): string {
  return crypto.createHash("sha1").update(buf).digest("hex");
}
