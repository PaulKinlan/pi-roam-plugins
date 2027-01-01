import {
	checkValue,
	contribute,
	defineFacet,
	obj,
	type PluginName,
	str,
	WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { Http, ServerRuntime, thingServer } from "@earendil-works/pi-roam/v1/server";
import { SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { invoke } from "./client.ts";
import { AppId, AppKind } from "./contract.ts";
import { apps } from "./plugin.ts";

const PATH = apps.route("frame");
const snapshot = apps.thingValue(AppKind, "snapshot", {
	version: 1,
	schema: obj({ app: str(), html: str(), args: str(), result: str(), summary: str(), title: str() }),
	empty: { app: "", html: "", args: "", result: "", summary: "", title: "" },
});
export default defineFacet((host) => {
	let runtime: (() => ServerRuntime) | undefined;
	function directory() {
		const rows = runtime?.().plugins.rows();
		const row = rows?.byName("paul.mcp-apps" as PluginName);
		const location = row && rows?.location(row.plugin, row.root);
		if (!location) throw new Error("MCP Apps installation missing");
		return location.dir;
	}
	thingServer(host, AppKind, {
		values: [snapshot],
		making: async ({ thing, input }, ctx) => {
			await snapshot.start(thing, await invoke(directory(), input.app, input.args, undefined, ctx.abortSignal), ctx);
		},
		implement: ({ thing, workspace, self }) => {
			const data = snapshot.at(self, thing).value;
			let busy = false;
			return {
				summary: () => self.derive([data], ([value]) => value.summary),
				source: async () => data.value.html,
				frame: async (_, ctx) => {
					const principal = ctx.principal;
					if (principal?.kind !== "person" || !principal.signIn) throw new Error("Sign in required");
					const path = `${PATH}/${encodeURIComponent(workspace)}/${encodeURIComponent(thing)}`;
					const { url } = await (await ctx.get(SignIns, {})).urlToken({ signIn: principal.signIn, path }, ctx);
					const { title, args, result } = data.value;
					return { url, args, result, title };
				},
				call: async ({ name, args }, ctx) => {
					if (busy) throw new Error("Busy");
					busy = true;
					try {
						return (await invoke(directory(), data.value.app, args, name, ctx.abortSignal)).result;
					} finally {
						busy = false;
					}
				},
			};
		},
	});
	contribute(host, apps.id("frames"), (self) => {
		const installed = self.registry(ServerRuntime);
		runtime = () => installed.value;
		self.contribute(Http, {
			csp: { "frame-src": ["'self'"] },
			routes: {
				[`GET ${PATH}/:workspace/:app`]: {
					handler: async (req, ctx) => {
						const { workspace, app } = req.params;
						if (checkValue(WorkspaceId, workspace) !== undefined || checkValue(AppId, app) !== undefined)
							return { kind: "error", status: 400 };
						try {
							const ref = await ctx.get(AppKind.contract, {
								workspace: workspace as WorkspaceId,
								thing: app as AppId,
							});
							try {
								if (!ref.source) return { kind: "error", status: 403 };
								const body = await ref.source({}, ctx);
								return {
									kind: "html",
									body,
									headers: {
										"Cache-Control": "no-store",
										"Referrer-Policy": "no-referrer",
										"Content-Security-Policy": `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'; sandbox allow-scripts; frame-ancestors 'self' ${req.framer ?? ""}`,
									},
								};
							} finally {
								ref.release();
							}
						} catch {
							return { kind: "error", status: 403 };
						}
					},
				},
			},
		});
	});
});
