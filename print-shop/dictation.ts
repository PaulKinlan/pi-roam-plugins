// Voice input for the prompt boxes: the browser's speech recognition (Chrome's SpeechRecognition / webkitSpeechRecognition)
// appends what it hears to the text. Nothing here runs without the browser's own API: `supported` tells a caller.

import { useEffect, useRef, useState } from "react";

/** One final phrase the browser's dictation heard. */
type SpeechResult = {
	readonly length: number;
	readonly [index: number]: { readonly 0: { readonly transcript: string }; readonly isFinal: boolean };
};
type SpeechEvent = { readonly resultIndex: number; readonly results: SpeechResult };
type SpeechEngine = {
	continuous: boolean;
	interimResults: boolean;
	lang: string;
	onresult: ((event: SpeechEvent) => void) | null;
	onend: (() => void) | null;
	onerror: (() => void) | null;
	start(): void;
	stop(): void;
};

/** The browser's speech recognition, or undefined where there is none. */
function engineOf(): SpeechEngine | undefined {
	if (typeof window === "undefined") return undefined;
	const scope = window as unknown as {
		SpeechRecognition?: new () => SpeechEngine;
		webkitSpeechRecognition?: new () => SpeechEngine;
	};
	const Ctor = scope.SpeechRecognition ?? scope.webkitSpeechRecognition;
	if (Ctor === undefined) return undefined;
	const engine = new Ctor();
	engine.continuous = true;
	engine.interimResults = false;
	engine.lang = navigator.language || "en-US";
	return engine;
}

/** A prompt box's dictation: what it hears goes to `append` (a phrase at a time); `toggle` starts or stops it. */
export function useDictation(append: (heard: string) => void): {
	readonly listening: boolean;
	readonly supported: boolean;
	readonly toggle: () => void;
} {
	const [listening, setListening] = useState(false);
	const [supported] = useState(() => engineOf() !== undefined);
	const engine = useRef<SpeechEngine | undefined>(undefined);
	const say = useRef(append);
	useEffect(() => {
		say.current = append;
	});
	useEffect(
		() => () => {
			engine.current?.stop();
		},
		[],
	);
	const toggle = () => {
		if (listening) {
			engine.current?.stop();
			return;
		}
		const made = engineOf();
		if (made === undefined) return;
		engine.current = made;
		made.onresult = (event) => {
			let heard = "";
			for (let i = event.resultIndex; i < event.results.length; i += 1) {
				if (event.results[i].isFinal) heard += event.results[i][0].transcript;
			}
			if (heard.trim() !== "") say.current(heard.trim());
		};
		made.onend = () => setListening(false);
		made.onerror = () => setListening(false);
		setListening(true);
		try {
			made.start();
		} catch {
			setListening(false);
		}
	};
	return { listening, supported, toggle };
}
