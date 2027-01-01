// The SDLC dashboard app: the Home tile's destination and a page of its own. It finds the pipelines at Global and
// embeds each pipeline's board (its own view) through ThingPart, inside a quiet dashboard shell.

import { PI_WORKSPACE } from "@earendil-works/pi-roam/v1";
import {
	type AppProps,
	ErrorLine,
	ThingPart,
	useMessages,
	useThings,
	useWorkspace,
} from "@earendil-works/pi-roam/v1/web";
import { PipelineKind, PipelineView } from "./contract.ts";
import { messages } from "./messages.ts";
import styles from "./sdlc.module.css";

/** The SDLC dashboard: each SDLC pipeline's board, live. */
export function SdlcDashboardApp(_props: AppProps) {
	const { t } = useMessages(messages);
	const pi = useWorkspace(PI_WORKSPACE, ["info"]);
	const piId = pi.kind === "ready" ? pi.held.data.info.workspace : undefined;
	const listed = useThings(piId ?? PI_WORKSPACE, { kind: PipelineKind });
	return (
		<div className={styles.app} data-sdlc-app="">
			{piId === undefined ? null : listed.kind === "failed" ? (
				<ErrorLine text={listed.error} />
			) : listed.kind === "ready" ? (
				listed.rows.length === 0 ? (
					<div className={styles.appEmpty} data-sdlc-app-empty="">
						{t("appEmpty")}
					</div>
				) : (
					<div className={styles.appStack}>
						{listed.rows.map((row) => (
							<div className={styles.appGroup} key={row.thing}>
								{listed.rows.length > 1 ? <h2 className={styles.appGroupTitle}>{row.name}</h2> : null}
								<ThingPart part={PipelineView} thing={row.thing} workspace={piId} />
							</div>
						))}
					</div>
				)
			) : null}
		</div>
	);
}
