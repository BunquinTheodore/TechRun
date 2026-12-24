// Settings every function starts from. Imported first by index.ts, before any function is defined.
import { setGlobalOptions } from "firebase-functions/v2";
import { MAX_INSTANCES } from "./config";

setGlobalOptions({ maxInstances: MAX_INSTANCES });
