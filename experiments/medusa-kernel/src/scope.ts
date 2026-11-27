/**
 * POC-only authorization adapter. It is intentionally not wired to HTTP/MCP.
 * Production membership must be loaded from the authoritative OS database.
 */
export type Subject = Readonly<{
  organization_id: string;
  workspace_id: string;
  role: "owner" | "ops" | "support";
  active: boolean;
}>;

export interface ProductService {
  createProducts(input: { title: string; status?: string }): Promise<{ id: string; title: string }>;
  retrieveProduct(id: string): Promise<{ id: string; title: string }>;
}

export class ScopedCommerceGateway {
  private readonly bindings = new Map<string, string>();

  constructor(private readonly products: ProductService) {}

  private authorize(actor: Subject, write: boolean): void {
    if (!actor.active) throw new Error("MEMBERSHIP_REVOKED");
    if (!actor.organization_id || !actor.workspace_id) throw new Error("SCOPE_MISSING");
    if (write && actor.role === "support") throw new Error("FORBIDDEN");
  }

  private key(actor: Subject, localCatalogId: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(localCatalogId)) {
      throw new Error("INVALID_LOCAL_ID");
    }
    return JSON.stringify([actor.organization_id, actor.workspace_id, localCatalogId]);
  }

  async createDraft(actor: Subject, localCatalogId: string, title: string) {
    this.authorize(actor, true);
    const key = this.key(actor, localCatalogId);
    if (this.bindings.has(key)) throw new Error("ALREADY_LINKED");
    const product = await this.products.createProducts({ title, status: "draft" });
    this.bindings.set(key, product.id);
    return { local_catalog_id: localCatalogId, title: product.title };
  }

  async readDraft(actor: Subject, localCatalogId: string) {
    this.authorize(actor, false);
    const externalId = this.bindings.get(this.key(actor, localCatalogId));
    if (!externalId) throw new Error("NOT_FOUND");
    const product = await this.products.retrieveProduct(externalId);
    return { local_catalog_id: localCatalogId, title: product.title };
  }
}
