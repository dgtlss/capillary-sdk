export interface Application { name: string; version: string }
export interface Component extends Application {
  type?: "library" | "framework" | "application";
  hashes?: { alg: "SHA-256"; content: string }[];
}
export interface Inventory {
  bomFormat: "CycloneDX"; specVersion: "1.6"; version: number;
  metadata: { component: Application & { type: "application" } };
  components: Component[];
}
export function createBom(application: Application, components: Component[]): Inventory;
export function compare(before: Inventory, after: Inventory): { added: Component[]; removed: Component[] };
