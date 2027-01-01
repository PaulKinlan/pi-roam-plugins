import { rankLabel } from "@earendil-works/pi-roam/v1/mentions";
export function suggestions(query: string, hints: { goal: string; autoresearch: string }) {
	return (["goal", "autoresearch"] as const).flatMap((label) => {
		const score = rankLabel(query, label);
		return score > 0 ? [{ key: label, label, hint: hints[label], score, insert: `/${label} ` }] : [];
	});
}
