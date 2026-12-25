/** A problem the player can understand. Its message is shown to them. */
export class UserError extends Error {
  readonly status: 400 | 401 | 409 | 429;
  constructor(message: string, status: 400 | 401 | 409 | 429 = 400) {
    super(message);
    this.status = status;
  }
}
