import { speechRatePreference } from "@anviq/core";
import { createStoredPreference } from "../preferences/stored-preference";

export const speechRate = createStoredPreference(speechRatePreference);
