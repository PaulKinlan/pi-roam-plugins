// Operator-controlled. Every entry is a trusted executable, with public, repeatable read-only tools only.
// No URL, filesystem path, process arguments or credentials come from an agent or browser.
export const catalog = [
	{
		id: "budget",
		title: "Budget allocator",
		module: "@modelcontextprotocol/server-budget-allocator/dist/index.js",
		tool: "get-budget-data",
		allowed: ["get-budget-data"],
		description: "Interactive budget allocator with simulated benchmark data (USD). No arguments.",
	},
	{
		id: "clock",
		title: "Server time",
		module: "@modelcontextprotocol/server-basic-vanillajs/dist/index.js",
		tool: "get-time",
		allowed: ["get-time"],
		description: "Show the official MCP Apps interactive server clock. No arguments.",
	},
];
export function approved(id: string) {
	const entry = catalog.find((item) => item.id === id);
	if (!entry) throw new Error("Unknown app");
	return entry;
}
export function parameters(raw: string) {
	const args: unknown = JSON.parse(raw);
	if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("Arguments must be a JSON object");
	return args as Record<string, unknown>;
}
