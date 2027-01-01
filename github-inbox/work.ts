// What starting work on an inbox item says: the name of the chat it starts and the first message to that chat's
// agent, written from the item and where its repository is cloned on This device (or that it isn't yet). Pure.

import type { InboxItem, InboxReason } from "./contract.ts";

/** The longest a chat's name is here: the repository, the number and as much of the title as fits. */
const NAME_MAX = 90;

/** The words for why the item needs the reader, as the first message says them. */
const REASON_WORDS: Record<InboxReason, string> = {
	"review-requested": "review requested from you",
	assigned: "assigned to you",
	"changes-requested": "changes requested on your pull request",
	failing: "checks failing on your pull request",
};

/** `issue` or `pull request`. */
function nounOf(item: InboxItem): string {
	return item.type === "pr" ? "pull request" : "issue";
}

/** The repository's own name (the part after the owner). */
function repoNameOf(item: InboxItem): string {
	return item.repo.split("/").at(-1) ?? item.repo;
}

/** The `gh` command that reads the item and its comments. */
function viewCommand(item: InboxItem): string {
	return `gh ${item.type === "pr" ? "pr" : "issue"} view ${item.number} --repo ${item.repo} --comments`;
}

/** The name of the chat started for `item`: the repository, its number and the start of the title. */
export function sessionNameFor(item: InboxItem): string {
	const title = item.title.replace(/\s+/g, " ").trim();
	const full = `${repoNameOf(item)} #${item.number} — ${title}`;
	if (full.length <= NAME_MAX) return full;
	return `${full.slice(0, NAME_MAX - 1).trimEnd()}…`;
}

/**
 * The first message of the chat started for `item`, from the person: what the item is and why it's here, where the
 * repository is cloned (`folder`; `undefined`: no local clone found), and what the agent is asked to do — analyse it
 * in the context of the repository, then work out next steps and check them with the person before changing anything.
 */
export function promptFor(item: InboxItem, folder: string | undefined): string {
	const noun = nounOf(item);
	const why = item.reasons.map((reason) => REASON_WORDS[reason]).join(", ");
	const about = [
		why,
		item.author === "" ? undefined : `opened by ${item.author}`,
		item.draft === true ? "a draft" : undefined,
	]
		.filter((part): part is string => part !== undefined)
		.join("; ");
	const lines = [
		`Let's work on ${item.repo}#${item.number} — ${item.title}`,
		"",
		item.url,
		`It's an open ${noun} in ${item.repo}: ${about}.`,
		"",
	];
	if (folder === undefined) {
		lines.push(
			`There's no local clone of ${item.repo} here yet. Clone it first (\`gh repo clone ${item.repo} ~/Code/${repoNameOf(item)}\`), then work in the clone.`,
		);
	} else {
		lines.push(`The repository is cloned here: \`${folder}\`.`);
	}
	lines.push(
		"",
		`Analyse it in the context of the repository: read the ${noun} and its comments (\`${viewCommand(item)}\`), read the code it touches and the related files, and work out what's actually going on. Then tell me what you found and lay out the next steps you'd take — check the plan with me before changing anything.`,
	);
	return lines.join("\n");
}
