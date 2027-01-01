import { Button } from "@earendil-works/elanor-react";
import { agentTool, defineFacet, type SessionId, Translations } from "@earendil-works/pi-roam/v1";
import {
	CodeIcon,
	type ThingViewProps,
	thingPage,
	useAction,
	useLinks,
	useMessages,
	useThing,
} from "@earendil-works/pi-roam/v1/web";
import { type ToolCall, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { type AppId, AppKind, AppView, messages } from "./contract.ts";
import styles from "./frame.module.css";
import { type Draft, Review } from "./send.tsx";
import { AppBridge, PostMessageTransport } from "./viewer/bridge.js";

const READ = [] as const;
type Access = NonNullable<ThingViewProps<typeof AppKind, typeof READ>["held"]["can"]["interact"]>;
function appOf(call: ToolCall) {
	try {
		const id = call.subject === undefined ? JSON.parse(call.output)?.id : call.subject?.id;
		return typeof id === "string" && id.length > 0 && id.length <= 128 ? (id as AppId) : undefined;
	} catch {
		return undefined;
	}
}
export function Result({ call }: { call: ToolCall }) {
	const app = appOf(call);
	const links = useLinks();
	const held = useThing(AppKind, call.session, app, READ);
	const { t } = useMessages(messages);
	if (held.kind === "loading") return null;
	return app && held.kind === "ready" && held.held.can.interact ? (
		<Frame
			key={app}
			session={call.session}
			access={held.held.can.interact}
			href={links.href({ kind: "thing", workspace: call.session, thing: app })}
		/>
	) : (
		<span>{t("unavailable")}</span>
	);
}
function View({ held }: ThingViewProps<typeof AppKind, typeof READ>) {
	return held.can.interact ? <Frame access={held.can.interact} /> : null;
}
export function Frame({ access, session, href }: { access: Access; session?: SessionId; href?: string }) {
	const { t } = useMessages(messages);
	const [draft, review] = useState<Draft>();
	const frame = useRef<HTMLIFrameElement>(null);
	const [height, size] = useState(240);
	const [expanded, expand] = useState(false);
	const [retry, reload] = useState(0);
	const [phase, set] = useState<"loading" | "ready" | "unavailable">("loading");
	const [title, name] = useState("");
	const run = useEffectEvent(useAction(access).overlap);
	useEffect(() => {
		const el = frame.current;
		if (el?.dataset.attempt !== String(retry)) return;

		let disposed = false;
		let pending: Draft | undefined;
		let bridge: AppBridge | undefined;
		set("loading");
		const fail = () => {
			if (!disposed) {
				disposed = true;
				pending?.finish(false);
				clearTimeout(timer);
				set("unavailable");
				void bridge?.close().catch(() => {});
				el.removeAttribute("src");
			}
		};
		let timer: ReturnType<typeof setTimeout> | undefined;
		async function open(target: HTMLIFrameElement) {
			const response = await run((ctx) => access.frame({}, ctx));
			if (disposed) return;
			if (response.kind !== "done" || !target.contentWindow) return fail();
			const data = response.value;
			name(data.title);
			const host = new AppBridge(
				null,
				{ name: "pi-roam", version: "0.1.0" },
				{ serverTools: {}, ...(session ? { message: { text: {} } } : {}) },
				{
					hostContext: {
						displayMode: "inline",
						availableDisplayModes: ["inline"],
						locale: navigator.language,
						theme: matchMedia("(prefers-color-scheme:dark)").matches ? "dark" : "light",
					},
				},
			);
			bridge = host;
			if (session)
				host.onmessage = async ({ content }) => {
					if (disposed || pending || content.length !== 1 || content[0]?.type !== "text") return { isError: true };
					const text = content[0].text.trim();
					if (!text || text.length > 4000) return { isError: true };
					return new Promise((resolve) => {
						const draft: Draft = {
							text: `[MCP App: ${data.title}]\n${text}`,
							finish: (sent) => {
								if (pending !== draft) return;
								pending = undefined;
								review(undefined);
								resolve({ isError: !sent });
							},
						};
						pending = draft;
						review(draft);
					});
				};
			host.onsizechange = ({ height }) => {
				if (!disposed && height && Number.isFinite(height)) size(Math.min(640, Math.max(140, Math.ceil(height))));
			};
			host.oncalltool = async (params) => {
				if (disposed) throw new Error("Closed");
				const reply = await run((ctx) =>
					access.call({ name: params.name, args: JSON.stringify(params.arguments ?? {}) }, ctx),
				);
				if (reply.kind !== "done") throw new Error("Tool unavailable");
				return JSON.parse(reply.value);
			};
			host.oninitialized = () => {
				void (async () => {
					await host.sendToolInput({ arguments: JSON.parse(data.args) });
					await host.sendToolResult(JSON.parse(data.result));
					if (!disposed) {
						clearTimeout(timer);
						set("ready");
					}
				})().catch(fail);
			};
			await host.connect(new PostMessageTransport(target.contentWindow, target.contentWindow));
			if (!disposed) target.src = data.url;
		}
		// Do not issue expiring sign-in URLs for offscreen transcript history.
		const observer = new IntersectionObserver(
			(entries) => {
				if (!disposed && entries.some((e) => e.isIntersecting)) {
					observer.disconnect();
					timer = setTimeout(fail, 15000);
					void open(el).catch(fail);
				}
			},
			{ rootMargin: "240px" },
		);
		observer.observe(el);
		return () => {
			observer.disconnect();
			disposed = true;
			pending?.finish(false);
			clearTimeout(timer);
			void bridge?.close().catch(() => {});
			el.removeAttribute("src");
		};
	}, [access, retry, session]);
	return (
		<div className={styles.card}>
			<div className={styles.toolbar}>
				<strong>{title || t("title")}</strong>
				{href && <a href={href}>{t("open")}</a>}
				{phase !== "ready" && <span>{t(phase)}</span>}
				<Button density="compact" onClick={() => reload((n) => n + 1)}>
					{t("retry")}
				</Button>
				<Button density="compact" aria-expanded={expanded} onClick={() => expand(!expanded)}>
					{t(expanded ? "collapse" : "expand")}
				</Button>
			</div>
			{session && draft && <Review draft={draft} session={session} />}
			<iframe
				key={retry}
				data-attempt={retry}
				data-phase={phase}
				ref={frame}
				title={title || t("title")}
				sandbox="allow-scripts"
				referrerPolicy="no-referrer"
				style={{
					border: 0,
					width: "100%",
					height: expanded ? "75dvh" : height,
					display: phase === "unavailable" ? "none" : "block",
				}}
			/>
		</div>
	);
}
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, AppKind, {
		title: messages.message("title"),
		icon: CodeIcon,
		views: [{ id: AppView, area: "main", title: messages.message("title"), component: View, read: READ }],
	});
	toolCard(self, agentTool(AppKind.name, "show"), {
		describe: () => ({ kind: "read", verb: messages.message("shown") }),
		hasResult: (call) => call.status === "done" && appOf(call) !== undefined,
		result: Result,
	});
});
