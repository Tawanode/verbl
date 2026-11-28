import type { FoundationRepository } from "../application/repositories";
import { CommerceError } from "../domain/commerce";
import { database } from "../infrastructure/db/connection.mts";
import { withRepositories } from "../infrastructure/db/repository";
import { httpError, json, validateIds } from "./http";

export function readFoundation(
  params: { storeId?: string; cartId?: string },
  read: (repo: FoundationRepository) => unknown,
) {
  try {
    validateIds(params);
    const data = withRepositories(database(), (repo) =>
      params.storeId && !repo.hasStore(params.storeId) ? undefined : read(repo),
    );
    if (data === undefined) throw new CommerceError(404, "NOT_FOUND", "Resource not found.");
    return json(data);
  } catch (error) {
    return httpError(error);
  }
}
