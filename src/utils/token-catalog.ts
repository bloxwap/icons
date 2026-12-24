import { cache } from "@defillama/sdk";

export type CoinGeckoCatalog = {
  schemaVersion: 2;
  generatedAt: number;
  coins: Record<string, {
    name: string;
    symbol: string;
    logoURI?: string;
    platforms: Record<string, string | null>;
  }>;
};

const CATALOG_KEY = "tokenlist/coingecko-catalog-v2.json";

export async function getCGTokenCatelog(): Promise<CoinGeckoCatalog> {
  const catalog = await cache.readCache(CATALOG_KEY, { readFromR2Cache: true });
  if (
    !catalog ||
    typeof catalog !== "object" ||
    catalog.schemaVersion !== 2 ||
    !catalog.coins ||
    typeof catalog.coins !== "object" ||
    Array.isArray(catalog.coins)
  ) {
    throw new Error("Expected CoinGecko catalog schema 2");
  }
  return catalog;
}
