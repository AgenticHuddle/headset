import { saveFile } from "./attachments.ts";
import type { HubLink } from "./hubLink.ts";
import type { HuddleMessage } from "./protocol.ts";

/** Larger files are not saved for the monitor: their one frame could hold up the connection on a slow link. */
export const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
/** The types the monitor can show (monitor: Attachments.kt). */
const TEXT_FILE = /\.(txt|md|json|csv|log|diff|patch|ya?ml|xml)$/i;
const FETCH_TIMEOUT_MS = 120_000;

/**
 * Saves the small text files this session sends and receives to `<dir>/<msg_id>/<name>`, where the monitor app
 * reads them. Without a [dir] it does nothing. Failures are logged and never get in the way of messaging.
 */
export class PreviewCache {
  constructor(
    private readonly dir: string | undefined,
    private readonly log: (line: string) => void,
  ) {}

  save(id: string, name: string, base64: string, size: number): void {
    if (!this.dir || !previewable(name, size)) return;
    try {
      saveFile(this.dir, id, name, base64);
    } catch (error) {
      this.log(`no preview of the file on ${id}: ${error}`);
    }
  }

  /** Fetches the file of a received [message] from the hub and saves it. */
  async fetch(message: HuddleMessage, link: Pick<HubLink, "request">): Promise<void> {
    const { id, file } = message;
    if (!this.dir || !file || !previewable(file.name, file.size)) return;
    try {
      const reply = await link.request({ type: "fetch", id }, FETCH_TIMEOUT_MS);
      if (reply.type === "file") this.save(id, reply.name, reply.data, file.size);
      else this.log(`no preview of the file on ${id}: ${reply.type === "error" ? reply.code : reply.type}`);
    } catch (error) {
      this.log(`no preview of the file on ${id}: ${error}`);
    }
  }
}

function previewable(name: string, size: number): boolean {
  return TEXT_FILE.test(name) && size <= MAX_PREVIEW_BYTES;
}
