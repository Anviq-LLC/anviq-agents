import { callAutoLanguagePreference } from "@anviq/core";
import { createStoredPreference } from "../preferences/stored-preference";

export const callAutoLanguage = createStoredPreference(callAutoLanguagePreference);
