import { Button } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import type { PipelineSettings, RepoPolicy } from "./contract.ts";
import { sdlcPlugin } from "./plugin.ts";
import styles from "./sdlc.module.css";
import { MAX_ACTIONS, MAX_REVIEWS, validRepo } from "./workflow.ts";

export const policyMessages = sdlcPlugin.messages(
	{
		en: {
			heading: "Concurrency and repository restrictions",
			limits:
				"Zero pauses new starts, including manual starts. Running sessions continue. Only one action runs per repository at a time.",
			reviews: "Concurrent reviews (0–6)",
			actions: "Concurrent actions (0–4)",
			help: "Check the operations to block for each repository. Restrictions apply to this pipeline, including queued work. Removing a restriction can resume waiting work.",
			repo: "Repository (owner/name)",
			review: "Review and triage",
			publish: "Publish",
			work: "Start issue work",
			fix: "Fix PR",
			land: "Land PR",
			add: "Add restriction",
			remove: "Remove",
			save: "Save limits and restrictions",
			invalid: "Enter a unique owner/name and select at least one operation to block for each repository.",
		},
	},
	"policies",
);

type Props = { settings: PipelineSettings; onSave: (change: Partial<PipelineSettings>) => void; pending: boolean };
export function PolicyPanel(props: Props) {
	const { maxActions, maxReviews, repoPolicies } = props.settings;
	return <PolicyForm key={JSON.stringify([maxActions, maxReviews, repoPolicies])} {...props} />;
}
function PolicyForm({ settings, onSave, pending }: Props) {
	const { t } = useMessages(policyMessages);
	const [rules, setRules] = useState(() => (settings.repoPolicies ?? []).map((r, index) => ({ ...r, id: index })));
	const [invalid, setInvalid] = useState(false);
	function change(id: number, patch: Partial<RepoPolicy>) {
		setRules((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
		setInvalid(false);
	}
	return (
		<form
			className={styles.settings}
			data-sdlc-policy=""
			onSubmit={(e) => {
				e.preventDefault();
				const data = new FormData(e.currentTarget);
				const repoPolicies = rules.map((r) => ({ repo: r.repo.trim(), deny: r.deny }));
				if (
					repoPolicies.some((rule) => !validRepo(rule.repo) || !rule.deny.length) ||
					new Set(repoPolicies.map((r) => r.repo.toLowerCase())).size !== rules.length
				) {
					setInvalid(true);
					return;
				}
				onSave({
					maxReviews: Number(data.get("maxReviews")),
					maxActions: Number(data.get("maxActions")),
					repoPolicies,
				});
			}}
		>
			<strong>{t("heading")}</strong>
			<div className={styles.filters}>
				<label className={styles.field}>
					{t("reviews")}
					<input
						required
						type="number"
						name="maxReviews"
						min={0}
						max={6}
						defaultValue={settings.maxReviews ?? MAX_REVIEWS}
					/>
				</label>
				<label className={styles.field}>
					{t("actions")}
					<input
						required
						type="number"
						name="maxActions"
						min={0}
						max={4}
						defaultValue={settings.maxActions ?? MAX_ACTIONS}
					/>
				</label>
			</div>
			<p className={styles.prose}>{t("limits")}</p>
			<p className={styles.prose}>{t("help")}</p>
			{rules.map(({ id, repo, deny }) => (
				<div className={styles.modelRow} key={id}>
					<label className={styles.field}>
						{t("repo")}
						<input required maxLength={256} value={repo} onChange={(e) => change(id, { repo: e.target.value })} />
					</label>
					{(["review", "publish", "work", "fix", "land"] as const).map((op) => (
						<label className={styles.check} key={op}>
							<input
								type="checkbox"
								checked={deny.includes(op)}
								onChange={(e) =>
									change(id, { deny: e.target.checked ? [...deny, op] : deny.filter((x) => x !== op) })
								}
							/>
							{t(op)}
						</label>
					))}
					<Button
						hierarchy="tertiary"
						density="compact"
						type="button"
						onClick={() => {
							setRules(rules.filter((row) => row.id !== id));
							setInvalid(false);
						}}
					>
						{t("remove")}
					</Button>
				</div>
			))}
			{invalid && <p role="alert">{t("invalid")}</p>}
			<div className={styles.filters}>
				{rules.length < 200 && (
					<Button
						hierarchy="secondary"
						density="compact"
						type="button"
						onClick={() => setRules([...rules, { id: (rules.at(-1)?.id ?? -1) + 1, repo: "", deny: [] }])}
					>
						{t("add")}
					</Button>
				)}
				<Button type="submit" density="compact" pending={pending}>
					{t("save")}
				</Button>
			</div>
		</form>
	);
}
