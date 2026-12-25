/** Per-brand settings: tone, languages, allowed actions, and whether the brand is in the pilot. */
import { readFileSync } from "node:fs";
import { z } from "zod";
import type { Db } from "./db.js";
import type { Language } from "./agent/understanding.js";

export const BrandConfig = z.object({
  /** In the pilot: the agent contacts this brand's customers on its own. */
  pilot: z.boolean(),
  tone: z.enum(["friendly", "formal"]),
  /** Languages the agent may use. The first one is the fallback. */
  languages: z.array(z.enum(["en", "hinglish", "hi", "ta"])).min(1),
  /** Anything not listed goes to the desk instead. */
  actions: z.array(z.enum(["reattempt", "address", "prepaid", "rto"])),
  /** One automatic phone call when the reminder gets no answer. */
  voice: z.boolean().default(true),
});
export type BrandConfig = z.infer<typeof BrandConfig>;

const DEFAULTS = z.record(z.string(), BrandConfig).parse(
  JSON.parse(readFileSync(new URL("../config/brands.json", import.meta.url), "utf8")),
);

export class Brands {
  private readonly configs = new Map<string, BrandConfig>(Object.entries(DEFAULTS));
  constructor(private readonly db: Db) {}

  /** Changes made in the console live in the database and win over the file. */
  async load(): Promise<this> {
    await this.db.query("CREATE TABLE IF NOT EXISTS brand_configs (brand text PRIMARY KEY, data jsonb NOT NULL)");
    const { rows } = await this.db.query<{ brand: string; data: unknown }>("SELECT * FROM brand_configs");
    for (const row of rows) this.configs.set(row.brand, BrandConfig.parse(row.data));
    return this;
  }
  get(brand: string): BrandConfig {
    return this.configs.get(brand) ?? this.configs.get("default")!;
  }
  all(): Record<string, BrandConfig> {
    return Object.fromEntries([...this.configs].filter(([name]) => name !== "default"));
  }
  async set(brand: string, config: BrandConfig): Promise<void> {
    await this.db.query(
      "INSERT INTO brand_configs VALUES ($1,$2::jsonb) ON CONFLICT (brand) DO UPDATE SET data=$2::jsonb", [brand, JSON.stringify(config)]);
    this.configs.set(brand, config);
  }
}

export const speakable = (config: BrandConfig, wanted: Language): Language =>
  config.languages.includes(wanted) ? wanted : config.languages[0]!;
