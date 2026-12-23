import {
  getServerByName,
  type Connection,
  type ConnectionContext,
  type WSMessage,
} from "partyserver";
import { YServer } from "y-partyserver";
import * as Y from "yjs";

interface Env {
  Editor: DurableObjectNamespace<Editor>;
}

// A SQLite value in a Durable Object is limited to 2MB, so split the document
const CHUNK_SIZE = 1024 * 1024;

const INITIAL_TEXT = "Hello world\n";

// Limits that keep a spammer from using up the Cloudflare quota
const MAX_CONNECTIONS = 50;
const MAX_CONNECTIONS_PER_IP = 10;
const MAX_MESSAGE_SIZE = 256 * 1024;
const MAX_DOCUMENT_SIZE = 1024 * 1024; // the document is reset above this
const RESET_AFTER_MS = 60 * 60 * 1000; // reset once nobody is online this long

// Each IP has a budget that refills over time. A message costs 1, plus 1 per KB
const BUDGET_MAX = 2000;
const BUDGET_PER_SECOND = 20;

// Close codes from 4000 tell the client not to reconnect, see src/App.tsx
const CLOSE_FULL = 4000;
const CLOSE_SPAM = 4001;
const CLOSE_TOO_LARGE = 4002;

// Holds the shared document and all WebSocket connections
export class Editor extends YServer<Env> {
  // Let the object sleep while clients stay connected
  static options = { hibernate: true };

  private budgets = new Map<string, { left: number; updatedAt: number }>();

  getConnectionTags(_connection: Connection, { request }: ConnectionContext) {
    return [`ip:${request.headers.get("CF-Connecting-IP") ?? "unknown"}`];
  }

  onConnect(connection: Connection, ctx: ConnectionContext) {
    const ip = getIpTag(connection);
    if (
      count(this.getConnections()) > MAX_CONNECTIONS ||
      count(this.getConnections(ip)) > MAX_CONNECTIONS_PER_IP
    ) {
      connection.close(CLOSE_FULL, "Too many connections");
      return;
    }
    return super.onConnect(connection, ctx);
  }

  onMessage(connection: Connection, message: WSMessage) {
    // Messages can still arrive after we closed the connection
    if (connection.readyState !== WebSocket.OPEN) return;

    const size = typeof message === "string" ? message.length : message.byteLength;
    if (size > MAX_MESSAGE_SIZE) {
      connection.close(CLOSE_TOO_LARGE, "Message too large");
      return;
    }
    if (!this.spend(getIpTag(connection), 1 + Math.floor(size / 1024))) {
      connection.close(CLOSE_SPAM, "Too many messages");
      return;
    }
    return super.onMessage(connection, message);
  }

  async onClose(
    connection: Connection,
    code: number,
    reason: string,
    wasClean: boolean
  ) {
    await super.onClose(connection, code, reason, wasClean);

    const others = [...this.getConnections()].filter(
      ({ id }) => id !== connection.id
    );
    if (others.length === 0) {
      await this.ctx.storage.setAlarm(Date.now() + RESET_AFTER_MS);
    }
  }

  async onAlarm() {
    if (count(this.getConnections()) === 0) {
      this.resetDocument();
      await this.onSave();
    }
  }

  // Returns false when the IP has no budget left
  private spend(ip: string, cost: number) {
    const now = Date.now();
    const budget = this.budgets.get(ip) ?? { left: BUDGET_MAX, updatedAt: now };
    const refill = ((now - budget.updatedAt) / 1000) * BUDGET_PER_SECOND;
    const left = Math.min(BUDGET_MAX, budget.left + refill) - cost;

    this.budgets.set(ip, { left: Math.max(left, 0), updatedAt: now });
    return left >= 0;
  }

  // Deletes the content instead of starting a new Y.Doc, otherwise clients that
  // come back later would bring the old content with them
  private resetDocument() {
    if (this.isInitial()) return;

    this.document.transact((transaction) => {
      // A custom client can add content under other names too
      for (const type of this.document.share.values()) {
        getItems(type).forEach((item) => item.delete(transaction));
      }
      this.document.getText("quill").insert(0, INITIAL_TEXT);
    });
  }

  private isInitial() {
    const text = this.document.getText("quill");
    const items = [...this.document.share.values()].flatMap(getItems);
    return (
      items.filter((item) => !item.deleted).length === 1 &&
      JSON.stringify(text.toDelta()) === JSON.stringify([{ insert: INITIAL_TEXT }])
    );
  }

  async onLoad() {
    this.ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS document (id INTEGER PRIMARY KEY, data BLOB NOT NULL)"
    );
    const chunks = this.ctx.storage.sql
      .exec<{ data: ArrayBuffer }>("SELECT data FROM document ORDER BY id")
      .toArray();

    if (chunks.length > 0) {
      const bytes = await new Blob(chunks.map(({ data }) => data)).arrayBuffer();
      Y.applyUpdate(this.document, new Uint8Array(bytes));
      return;
    }

    this.document.getText("quill").insert(0, INITIAL_TEXT);
    // Save right away: inserting it again after a restart would duplicate the
    // text for clients that are still connected
    await this.onSave();
  }

  // Called by YServer (debounced) after the document changes
  async onSave() {
    let data = Y.encodeStateAsUpdate(this.document);
    if (data.length > MAX_DOCUMENT_SIZE) {
      this.resetDocument();
      data = Y.encodeStateAsUpdate(this.document);
    }
    const { sql } = this.ctx.storage;

    this.ctx.storage.transactionSync(() => {
      sql.exec("DELETE FROM document");
      for (let i = 0; i * CHUNK_SIZE < data.length; i++) {
        sql.exec(
          "INSERT INTO document (id, data) VALUES (?, ?)",
          i,
          data.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE)
        );
      }
    });
  }
}

const count = (items: Iterable<unknown>) => [...items].length;

// All items of a Yjs type, whatever kind of type it is
function getItems(type: Pick<Y.AbstractType<unknown>, "_map" | "_start">) {
  const items = [...type._map.values()];
  for (let item = type._start; item; item = item.right) items.push(item);
  return items;
}

const getIpTag = (connection: Connection) =>
  connection.tags.find((tag) => tag.startsWith("ip:")) ?? "ip:unknown";

// Static files are served by Workers Assets, only /api/* gets here
export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/api/editor") {
      return new Response("Not found", { status: 404 });
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }

    const editor = await getServerByName(env.Editor, "default");
    return editor.fetch(request);
  },
} satisfies ExportedHandler<Env>;
