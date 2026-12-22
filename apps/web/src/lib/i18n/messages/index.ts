import { app, common, enums } from "./common";
import { auth, nav, shell } from "./shell";
import { comms } from "./comms";
import { dash } from "./dash";
import { platform } from "./platform";
import { school } from "./school";
import { classroom } from "./classroom";
import { family } from "./family";

export const messages = { app, common, enums, nav, shell, auth, comms, dash, platform, school, classroom, family } as const;
export type Messages = typeof messages;
