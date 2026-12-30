/** The Page or number being connected already belongs to a different agency. */
export class ConnectionConflictError extends Error {
  override name = "ConnectionConflictError";
}
