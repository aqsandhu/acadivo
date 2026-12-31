import { app, common, enums } from "./common";
import { auth, nav, shell } from "./shell";
import { comms } from "./comms";
import { dash } from "./dash";
import { platform } from "./platform";
import { school } from "./school";
import { classroom } from "./classroom";
import { family } from "./family";
import { ai } from "./ai";
import { library, canteen } from "./p2b";
import { live, ptm } from "./p2a";
import { transport, alumni } from "./p2c";
import { data } from "./data";
import { setup } from "./setup";
import { cash } from "./cash";
import { platformCash } from "./platformCash";

export const messages = { app, common, enums, nav, shell, auth, comms, dash, platform, school, classroom, family, ai, library, canteen, live, ptm, transport, alumni, data, setup, cash, platformCash } as const;
export type Messages = typeof messages;
