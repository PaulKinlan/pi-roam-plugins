// Small inline glyphs the icon set doesn't export to plugins: a microphone for dictation (Material-style geometry,
// drawn here as SVG in the current colour, never an emoji).

/** A microphone: a capsule over a cradle and a stem. Sized by the button's `svg` rule (1.05em). */
export function MicGlyph() {
	return (
		<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
			<path d="M12 14a3 3 0 0 0 3-3V5a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z" />
		</svg>
	);
}
