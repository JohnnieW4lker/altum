/** Errors whose message is safe to show to agents/users verbatim. */
export class UserError extends Error {}

export class CorruptFileError extends Error {
  constructor(public file: string) {
    super(`Corrupt JSON file: ${file}`);
  }
}
