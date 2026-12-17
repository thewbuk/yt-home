// Settings for a discovery run. The server reads data/discover/config.json (see config.example.json); the extension
// fills in the region and languages from the browser. Every field is optional.
export type Seed = { name: string; description: string; queries: string[]; keywords: string[]; exampleChannels?: string[] };
export type Config = { region: string; languages: string[]; gamingCap: number; seeds: Seed[] };
export const config: Config = { region: "US", languages: ["English"], gamingCap: 4, seeds: [] };
export const setConfig = (c: Partial<Config>) => { Object.assign(config, c); };
