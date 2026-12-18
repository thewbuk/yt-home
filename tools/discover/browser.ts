// The engine for the extension. tools/discover/build.ts turns this into extension/engine.js, a plain script for sw.js.
import { discover, Abort } from "./engine";
import { mergeAccount } from "./account";
import { topicsView, cleanTopics } from "./profile";
import { cleanEvents, visibleFeed } from "./events";
import { askWithKey, checkKey, KEYED } from "./ask";
import { setConfig } from "./config";
import { setTransport } from "./innertube";
(globalThis as any).YTH_ENGINE = { discover, Abort, mergeAccount, cleanEvents, visibleFeed, askWithKey, checkKey, KEYED, setConfig, setTransport, topicsView, cleanTopics };
