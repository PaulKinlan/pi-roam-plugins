import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { downloadModel, resolveListing } from "../marketplace.ts";

const cdn = "https://cdn.thingiverse.com/assets/gear.stl";
const download = "https://www.thingiverse.com/download:234";
const maker = "https://makerworld.com/en/models/123-gear";
const profile = "https://makerworld.bblmw.com/makerworld/model/Blue%20Gear.3MF";

function network(t: TestContext, respond: (url: string) => Response) {
	const calls: string[] = [];
	t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
		calls.push(url);
		assert.equal(init.credentials, "omit");
		assert.equal(init.redirect, "manual");
		assert.equal(init.headers, undefined);
		assert.ok(init.signal);
		return respond(url);
	});
	return calls;
}

it("uses only canonical Thingiverse API paths, keeping public model files and credit", async (t) => {
	const endpoint = "https://api.thingiverse.com/things/42";
	const calls = network(t, (url) =>
		Response.json(
			url === endpoint
				? { name: "Gear", creator: { name: "Ada" }, license: "CC BY" }
				: [
						{
							name: "gear.stl",
							download_url: "https://api.thingiverse.com/files/234/download",
							public_url: download,
						},
						{ name: "gear.obj", download_url: cdn.replace("stl", "obj") },
						{ name: "duplicate.obj", download_url: cdn.replace("stl", "obj") },
						{ name: "private.stl", public_url: cdn, isPrivate: true },
						{ name: "huge.stl", public_url: cdn, size: 40_000_000 },
						{ name: "tool.gcode.3mf", public_url: "https://www.thingiverse.com/download:2" },
						{ name: "bad.stl", public_url: "https://127.0.0.1/model.stl" },
					],
		),
	);
	const result = await resolveListing("https://thingiverse.com/thing:42/files?token=secret#files");
	assert.deepEqual(calls, [endpoint, `${endpoint}/files`]);
	assert.equal(result.title, "Gear");
	assert.equal(result.creator, "Ada");
	assert.equal(result.license, "CC BY");
	assert.deepEqual(result.files, [
		{ name: "gear.stl", url: download },
		{ name: "gear.obj", url: cdn.replace("stl", "obj") },
	]);
});

it("uses public MakerWorld metadata without harvesting other page links", async (t) => {
	const data = {
		"@type": "3DModel",
		name: "Blue gear",
		author: { name: "Mia" },
		license: "CC0",
		encoding: [{ contentUrl: profile }, { contentUrl: `${cdn}?token=secret` }],
	};
	const calls = network(
		t,
		() =>
			new Response(`<a href="${cdn}">Other</a><script type="application/ld+json">${JSON.stringify(data)}</script>`),
	);
	const result = await resolveListing(`${maker}?from=share#profileId-123`);
	assert.deepEqual(calls, [maker]);
	assert.equal(result.title, "Blue gear");
	assert.equal(result.creator, "Mia");
	assert.equal(result.license, "CC0");
	assert.deepEqual(result.files, [{ name: "Blue Gear.3MF", url: profile }]);
});

it("keeps credit but offers manual import on a restricted model", async (t) => {
	const design = { title: "Closed", designCreator: "Alice", isPaid: true, files: [{ url: profile }] };
	network(
		t,
		() =>
			new Response(
				`<meta name="author" content="Alice"><script id="__NEXT_DATA__">${JSON.stringify({ props: { pageProps: { design } } })}</script>`,
			),
	);
	const result = await resolveListing(maker);
	assert.equal(result.title, "Closed");
	assert.equal(result.creator, "Alice");
	assert.deepEqual(result.files, []);
	assert.match(result.note, /manually/);
});

it("falls back on unavailable APIs, blocked pages, bad JSON, oversized metadata and redirects", async (t) => {
	const responses = [
		new Response(null, { status: 403 }),
		new Response("<script type='application/ld+json'>{</script>"),
		new Response("<meta property='og:title' content='Oversized'>", { headers: { "content-length": "3000000" } }),
		Response.redirect("https://localhost/"),
	];
	const calls = network(t, () => {
		const response = responses.shift();
		if (!response) throw new Error("unreachable");
		return response;
	});
	for (let i = 0; i < 5; i++) {
		const result = await resolveListing(maker);
		assert.equal(result.title, "");
		assert.deepEqual(result.files, []);
		assert.match(result.note, /manually/);
	}
	assert.deepEqual(calls, Array(5).fill(maker));
});

it("rejects unapproved schemes, credentials, ports, hosts, paths and formats before fetching", async (t) => {
	const calls = network(t, () => new Response("unexpected"));
	for (const url of [
		"not a url",
		"http://cdn.thingiverse.com/f.stl",
		"https://127.1/a.stl",
		"https://[::1]/a.stl",
		"https://user:pass@cdn.thingiverse.com/file.stl",
		"https://makerworld.com@evil.example/en/models/12",
		"https://cdn.thingiverse.com.evil.example/a.stl",
		"https://www.thingiverse.com:8000/thing:42",
		`${maker}%2Fadmin`,
		`${cdn}?access_token=secret`,
		`${cdn}.zip`,
		`${cdn}.gcode.3mf`,
		`${cdn}%2Fbad.stl`,
		`${cdn}.exe`,
		"https://www.thingiverse.com/redirect?url=https://localhost",
	]) {
		assert.deepEqual((await resolveListing(url)).files, []);
		await assert.rejects(downloadModel(url), /supported/);
	}
	assert.deepEqual(calls, []);
});

it("accepts direct CDN files, with at most one checked Thingiverse redirect", async (t) => {
	const calls = network(t, (url) => (url === download ? Response.redirect(cdn) : new Response("solid gear")));
	assert.deepEqual((await resolveListing(cdn)).files, [{ name: "gear.stl", url: cdn }]);
	for (const url of [download, profile])
		assert.equal(new TextDecoder().decode(await downloadModel(url)), "solid gear");
	assert.deepEqual(calls, [download, cdn, profile]);
});

it("never follows a redirect to an unapproved destination, even via the CDN", async (t) => {
	const unsafe = "https://169.254.169.254/private.stl";
	const calls = network(t, (url) => Response.redirect(url === download ? cdn : unsafe));
	await assert.rejects(downloadModel(download));
	await assert.rejects(downloadModel("https://www.thingiverse.com/download:999"));
	assert.deepEqual(calls, [download, cdn, "https://www.thingiverse.com/download:999"]);
});

it("rejects error pages, empty bodies and both declared and streamed files over 32 MiB", async (t) => {
	const block = new Uint8Array(1024 * 1024);
	let cancelled = false;
	const responses = [
		new Response("Forbidden", { status: 403 }),
		new Response("<html>Login"),
		new Response(""),
		new Response("small", { headers: { "content-length": "33554433" } }),
		new Response(
			new ReadableStream({
				pull(controller) {
					controller.enqueue(block);
				},
				cancel() {
					cancelled = true;
				},
			}),
		),
	];
	network(t, () => responses.shift() ?? new Response("unexpected"));
	for (let i = 0; i < 5; i++) await assert.rejects(downloadModel(cdn), /manually/);
	assert.equal(cancelled, true);
});

it("reads public page metadata when the Thingiverse API requires authentication", async (t) => {
	const calls = network(t, (url) =>
		url.startsWith("https://api.")
			? new Response(null, { status: 401 })
			: new Response(
					`<script type="application/ld+json">{"@graph":[{"@type":"CreativeWork","name":"Gear","creator":{"name":"Eve"},"license":"CC BY-SA","distribution":{"contentUrl":"${cdn}"}}]}</script>`,
				),
	);
	const result = await resolveListing("https://www.thingiverse.com/thing:123");
	assert.equal(calls.length, 3);
	assert.equal(result.creator, "Eve");
	assert.deepEqual(result.files, [{ name: "gear.stl", url: cdn }]);
});

it("requires a model filename for extensionless Thingiverse responses", async (t) => {
	const calls = network(
		t,
		(url) =>
			new Response("solid gear", {
				headers: {
					"content-disposition": url.includes("/files/1/")
						? 'attachment; filename="gear.STL"'
						: 'attachment; filename="gear.gcode.3mf"',
				},
			}),
	);
	assert.equal(
		new TextDecoder().decode(await downloadModel("https://api.thingiverse.com/files/1/download")),
		"solid gear",
	);
	await assert.rejects(downloadModel("https://api.thingiverse.com/files/2/download"));
	await assert.rejects(downloadModel("https://api.thingiverse.com/files/1/download?access_token=secret"));
	assert.equal(calls.length, 2);
});
