// Server only. Public listing metadata is untrusted, not permission to fetch arbitrary links.
type ModelFile = { name: string; url: string };
type Listing = { title: string; creator: string; license: string; files: ModelFile[]; note: string };
const manual =
	"No public model file found. Check the license, download from the marketplace and import the file manually.";
const reminder = "Check the creator’s license before importing.";
const modelLimit = 32 * 1024 * 1024;
const metadataLimit = 2 * 1024 * 1024;

function https(value: string) {
	if (typeof value !== "string" || value.length > 2048 || /[\\\p{Cc}]/u.test(value)) return;
	const url = URL.parse(value);
	if (!url || url.protocol !== "https:" || url.port || url.username || url.password) return;
	url.hash = "";
	if (url.href.length > 2048) return;
	return url;
}

function modelName(name: string) {
	return (
		name.length <= 240 &&
		!/[\\/:\p{Cc}\p{Cf}]/u.test(name) &&
		/^.+\.(stl|3mf|obj)$/i.test(name) &&
		!/\.gcode\.3mf$/i.test(name)
	);
}

// Never forward a signed query, user token, or a link to a general-purpose storage host.
function directFile(url: URL): ModelFile | undefined {
	if (url.search || !["cdn.thingiverse.com", "makerworld.bblmw.com", "public-cdn.bambulab.com"].includes(url.hostname))
		return;
	try {
		const name = decodeURIComponent(url.pathname.slice(url.pathname.lastIndexOf("/") + 1));
		if (modelName(name)) return { name, url: url.href };
	} catch {
		/* Bad percent encoding. */
	}
	return;
}

function thingDownload(url: URL) {
	return (
		!url.search &&
		((url.hostname === "www.thingiverse.com" && /^\/download:\d{1,16}$/.test(url.pathname)) ||
			(url.hostname === "api.thingiverse.com" && /^\/files\/\d{1,16}\/download$/.test(url.pathname)))
	);
}

async function request(url: URL, signal: AbortSignal) {
	return fetch(url.href, { credentials: "omit", redirect: "manual", signal });
}

// Count decoded bytes as well as checking Content-Length (chunked or compressed responses).
async function bytes(response: Response, limit: number) {
	const body = response.body;
	if (response.status !== 200 || !body || Number(response.headers.get("content-length")) > limit) {
		await body?.cancel();
		throw new Error("File unavailable or too large.");
	}
	const reader = body.getReader();
	let result = new Uint8Array(0);
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		if (size + value.length > limit) {
			await reader.cancel();
			throw new Error("File too large.");
		}
		if (size + value.length > result.length) {
			const next = new Uint8Array(Math.min(limit, Math.max(result.length * 2, size + value.length)));
			next.set(result);
			result = next;
		}
		result.set(value, size);
		size += value.length;
	}
	return result.length === size ? result : result.slice(0, size);
}

async function metadata(url: URL, signal: AbortSignal) {
	try {
		return new TextDecoder().decode(await bytes(await request(url, signal), metadataLimit));
	} catch {
		return "";
	}
}

function json(value: string): unknown {
	try {
		return JSON.parse(value);
	} catch {
		return undefined;
	}
}
function record(value: unknown): Record<string, unknown> {
	return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}
function text(value: unknown) {
	return typeof value === "string"
		? value
				.replace(/[\p{Cc}\p{Cf}]/gu, " ")
				.trim()
				.slice(0, 256)
		: "";
}
function label(value: unknown) {
	if (Array.isArray(value)) value = value[0];
	const item = record(value);
	return text(item.name ?? item.displayName ?? item.username ?? item.handle ?? item.url ?? value);
}

function restricted(item: Record<string, unknown>) {
	return (
		item.isPrivate ||
		item.is_private ||
		item.isPaid ||
		item.is_paid ||
		item.isAccessibleForFree === false ||
		item.downloadable === false ||
		item.isDownloadable === false ||
		item.isPublic === false ||
		item.is_public === false ||
		item.is_downloadable === false ||
		item.requiresLogin
	);
}

function addFiles(result: Listing, entries: unknown, thing = false) {
	for (const entry of Array.isArray(entries) ? entries.slice(0, 100) : [entries]) {
		if (result.files.length >= 50) break;
		const file = record(entry);
		if (
			restricted(file) ||
			((typeof file.size === "number" || typeof file.size === "string") && Number(file.size) > modelLimit)
		)
			continue;
		const name = text(file.fileName ?? file.name);
		if (/\.gcode(?:\.3mf)?$/i.test(name)) continue;
		for (const link of [file.contentUrl, file.downloadUrl, file.public_url, file.download_url, file.url]) {
			if (typeof link !== "string") continue;
			const url = https(link);
			if (!url) continue;
			const model =
				directFile(url) ?? (thing && thingDownload(url) && modelName(name) ? { name, url: url.href } : undefined);
			if (!model) continue;
			if (!result.files.some((row) => row.url === model.url)) result.files.push(model);
			break;
		}
	}
}

function describe(result: Listing, entry: unknown) {
	const model = record(entry);
	result.title ||= text(model.title ?? model.name);
	result.creator ||= label(model.creator ?? model.author ?? model.designer ?? model.designCreator);
	result.license ||= label(model.license ?? model.licenseName);
	if (restricted(model)) {
		result.files = [];
		return false;
	}
	addFiles(result, model.files ?? model.modelFiles);
	addFiles(result, model.associatedMedia);
	addFiles(result, model.distribution);
	addFiles(result, model.encoding);
	if (model.contentUrl) addFiles(result, model);
	return true;
}

// Only read structured metadata; never execute page scripts or follow links from descriptions.
function structuredMetadata(result: Listing, html: string) {
	const scripts = /<script\b([^>]{0,512})>/gi;
	for (let count = 0; count < 128; count++) {
		const match = scripts.exec(html);
		if (!match) break;
		const attrs = match[1];
		const next = /\bid\s*=\s*["']__NEXT_DATA__["']/i.test(attrs);
		if (!next && !/\btype\s*=\s*["']application\/ld\+json["']/i.test(attrs)) continue;
		const start = match.index + match[0].length;
		const end = html.indexOf("</script>", start);
		if (end < 0) break;
		scripts.lastIndex = end + "</script>".length;
		const data = json(html.slice(start, end));
		if (next) {
			const props = record(record(record(data).props).pageProps);
			if (!describe(result, props.design ?? props.designInfo ?? props.designDetail ?? props.model)) return;
		} else {
			const nodes = record(data)["@graph"] ?? data;
			for (const node of Array.isArray(nodes) ? nodes.slice(0, 32) : [nodes]) {
				if (
					["Product", "3DModel", "CreativeWork", "Dataset", "MediaObject"].includes(text(record(node)["@type"])) &&
					!describe(result, node)
				)
					return;
			}
		}
	}
}

function pageMetadata(result: Listing, html: string) {
	structuredMetadata(result, html);
	for (const [tag] of html.matchAll(/<meta\b[^>]{1,1024}>/gi)) {
		const key = /(?:name|property)=["']([^"']+)["']/i.exec(tag)?.[1];
		const value = text(/content="([^"]*)"/i.exec(tag)?.[1] ?? /content='([^']*)'/i.exec(tag)?.[1]);
		if (key === "og:title") result.title ||= value;
		if (key === "author") result.creator ||= value;
	}
}

export async function resolveListing(value: string): Promise<Listing> {
	const result: Listing = { title: "", creator: "", license: "", files: [], note: manual };
	const url = https(value);
	if (!url) return result;
	const direct = directFile(url);
	if (direct) return { ...result, title: direct.name, files: [direct], note: reminder };
	const signal = AbortSignal.timeout(10_000);
	const thing =
		/^(www\.)?thingiverse\.com$/.test(url.hostname) && /^\/thing:(\d{1,16})(?:\/files)?\/?$/.exec(url.pathname);
	if (thing) {
		const endpoint = `https://api.thingiverse.com/things/${thing[1]}`;
		const [info, files] = await Promise.all([
			metadata(new URL(endpoint), signal),
			metadata(new URL(`${endpoint}/files`), signal),
		]);
		const model = json(info);
		if (!describe(result, model)) return result;
		addFiles(result, json(files), true);
		if (!result.title || !result.files.length || !result.creator || !result.license)
			pageMetadata(result, await metadata(new URL(`https://www.thingiverse.com/thing:${thing[1]}`), signal));
	} else if (
		/^(www\.)?makerworld\.com$/.test(url.hostname) &&
		/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?models\/\d{1,16}(?:-(?:[\w-]|%[89a-f][0-9a-f])+)?\/?$/i.test(url.pathname)
	) {
		pageMetadata(result, await metadata(new URL(`https://makerworld.com${url.pathname}`), signal));
	}
	if (result.files.length) result.note = reminder;
	return result;
}

export async function downloadModel(value: string): Promise<Uint8Array> {
	const url = https(value);
	if (!url || !(directFile(url) || thingDownload(url))) throw new Error("Not a supported public marketplace file.");
	try {
		const signal = AbortSignal.timeout(30_000);
		let response = await request(url, signal);
		// Thingiverse public download IDs may send us to their CDN. No other redirects.
		if (thingDownload(url) && [301, 302, 303, 307, 308].includes(response.status)) {
			await response.body?.cancel();
			const target = https(response.headers.get("location") ?? "");
			if (!target || target.hostname !== "cdn.thingiverse.com" || !directFile(target))
				throw new Error("Invalid redirect.");
			response = await request(target, signal);
		} else if (thingDownload(url)) {
			const name = /filename="?([^";]+)"?/i.exec(response.headers.get("content-disposition") ?? "")?.[1];
			if (!name || !modelName(name)) {
				await response.body?.cancel();
				throw new Error("Missing model filename.");
			}
		}
		const data = await bytes(response, modelLimit);
		if (
			!data.length ||
			/html|json|xml/i.test(response.headers.get("content-type") ?? "") ||
			/^\s*</.test(new TextDecoder().decode(data.subarray(0, 512)))
		)
			throw new Error("Not a model.");
		return data;
	} catch {
		throw new Error(
			"Cannot download this public model (32 MiB maximum). Download from the marketplace and import manually.",
		);
	}
}
