import { randomUUID } from "node:crypto";
import { link, open, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

// Publish a complete portable output without replacing another writer's file.
export async function writePortableOutput(destination, content) {
  const staging = join(dirname(destination), `.epoch-output-${randomUUID()}.partial`);
  const file = await open(staging, "wx", 0o600);
  try {
    try {
      await file.writeFile(content, "utf8");
      await file.sync();
    } finally {
      await file.close();
    }
    try {
      await link(staging, destination);
    } catch (error) {
      if (error.code === "EEXIST") throw error;
      throw new Error(`Cannot publish ${destination}. Choose a new file on a volume supporting hard links. ${error.message}`, { cause: error });
    }
  } finally {
    await unlink(staging);
  }
}
