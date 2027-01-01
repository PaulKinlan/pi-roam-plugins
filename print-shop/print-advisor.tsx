import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { messages } from "./messages.ts";
import type { ModelInfo } from "./model-view.tsx";
import styles from "./shop.module.css";

export function PrintAdvisor({ info, review }: { info: ModelInfo; review?: (message: string) => void }) {
	const { t } = useMessages(messages);
	const best = info.orientations[0];
	const possible = (best.dual || best.single) && best.contact >= 1;
	const recommendation = !possible ? t("noBase") : best.face === "−Z" ? t("keepBase") : t("tryBase", best.face);
	return (
		<details className={styles.advisor} data-shop-advisor="">
			<summary>{t("printHelp")}</summary>
			<p>{recommendation}</p>
			<table>
				<caption>{t("compareFaces")}</caption>
				<thead>
					<tr>
						<th>{t("bedFace")}</th>
						<th>{t("contact")}</th>
						<th>{t("steep")}</th>
						<th>H2C</th>
					</tr>
				</thead>
				<tbody>
					{info.orientations.map((o) => (
						<tr key={o.face}>
							<th scope="row">{o.face}</th>
							<td>{o.contact.toFixed(1)}</td>
							<td>{o.overhang.toFixed(1)}</td>
							<td>
								{o.dual && o.single
									? t("bothModes")
									: o.dual
										? t("dualMode")
										: o.single
											? t("singleMode")
											: t("noFit")}
							</td>
						</tr>
					))}
				</tbody>
			</table>
			<p className={styles.hint}>{t("geometryCaveat")}</p>
			{review && (
				<button
					type="button"
					className={styles.reviewPrint}
					onClick={() => review(t("reviewPrompt", recommendation))}
				>
					{t("reviewPrint")}
				</button>
			)}
		</details>
	);
}
