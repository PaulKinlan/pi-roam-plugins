import { LayersIcon } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { type FilesHold, useImageUrl } from "./file-access.tsx";
import styles from "./shop.module.css";

/** Wait until a row approaches the viewport before requesting a signed render. */
export function RenderThumb({ files, path, sheet = false }: { files: FilesHold; path?: string; sheet?: boolean }) {
	const frame = useRef<HTMLSpanElement>(null);
	const [visible, setVisible] = useState(false);
	useEffect(() => {
		const node = frame.current;
		if (!node || !path || visible) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
			},
			{ rootMargin: "120px" },
		);
		observer.observe(node);
		return () => observer.disconnect();
	}, [path, visible]);
	const image = useImageUrl(files, visible ? path : undefined);
	return (
		<span ref={frame} className={styles.renderThumb} aria-hidden="true" data-sheet={sheet}>
			{image.kind === "ready" ? <img src={image.value} alt="" decoding="async" /> : <LayersIcon />}
		</span>
	);
}
