import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { requestForm } from "@earendil-works/pi-roam/v1/web";
import { Question } from "./contract.ts";
import { InputForm } from "./input-form.tsx";
import { messages } from "./messages.ts";
export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	requestForm(self, Question, InputForm, { keepDraft: true });
});
