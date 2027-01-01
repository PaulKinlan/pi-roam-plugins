import { join } from "node:path";
import { McpClient, StdioTransport } from "@earendil-works/pi-roam/v1/server";
import { approved, parameters } from "./catalog.ts";

const MIME = "text/html;profile=mcp-app";

export function resourceUri(meta: Record<string, unknown> | undefined) {
	const ui = meta?.ui;
	const uri = ui && typeof ui === "object" && "resourceUri" in ui ? ui.resourceUri : meta?.["ui/resourceUri"];
	if (typeof uri !== "string" || !uri.startsWith("ui://") || uri.length > 1024) throw new Error("Missing UI resource");
	return uri;
}
let running = 0;
export async function invoke(root: string, id: string, raw: string, followUp?: string, signal?: AbortSignal) {
	const entry = approved(id);
	const args = parameters(raw);
	const tool = followUp ?? entry.tool;
	if (followUp !== undefined && !entry.allowed.includes(tool)) throw new Error("Tool not permitted");
	if (running >= 4) throw new Error("App busy");
	const client = new McpClient({
		name: "pi-roam-apps",
		version: "0.1.1",
		requestTimeoutMs: 10000,
		capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [MIME] } } },
	});
	const transport = new StdioTransport({
		command: process.execPath,
		args: [join(root, "node_modules", entry.module), "--stdio"],
		inheritEnv: false,
		maxMessageBytes: 4000000,
	});
	signal?.throwIfAborted();
	running++;
	const stop = () => {
		void client.close().catch(() => {});
	};
	signal?.addEventListener("abort", stop, { once: true });
	try {
		await client.connect(transport);
		const tools = await client.listTools({ signal });
		const found = tools.find((t) => t.name === tool);
		if (!found) throw new Error("Tool missing");
		let html = "";
		if (followUp === undefined) {
			const uri = resourceUri(found._meta);
			const read = await client.readResource(uri, { signal });
			const res = read.contents.find((item) => item.uri === uri && item.mimeType === MIME);
			if (!res) throw new Error("Not an MCP App");
			html = "text" in res ? res.text : Buffer.from(res.blob, "base64").toString("utf8");
			if (!html || Buffer.byteLength(html) > 2000000) throw new Error("Invalid app size");
		}
		const value = await client.callTool(tool, args, { signal });
		const result = JSON.stringify(value);
		if (result.length > 128000) throw new Error("Result too large");
		if (value.isError && followUp === undefined) throw new Error("App tool failed");
		const summary = value.content
			.flatMap((block) => (block.type === "text" ? [block.text] : []))
			.join("\n")
			.slice(0, 2000);
		return { html, result, summary, title: entry.title, app: id, args: raw };
	} finally {
		signal?.removeEventListener("abort", stop);
		try {
			await client.close();
		} finally {
			running--;
		}
	}
}
