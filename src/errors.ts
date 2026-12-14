/** An error that carries the exit code it maps to (SPEC §4.9). */
export class LayoutsweepError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.exitCode = exitCode;
  }
}

/** Bad arguments or options: exit 2. */
export class UsageError extends LayoutsweepError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 2, options);
  }
}

/** A browser isn't installed, or a page failed to load: exit 3. */
export class EnvironmentError extends LayoutsweepError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 3, options);
  }
}

/** A bug in layoutsweep, or the demo didn't reproduce: exit 4. */
export class InternalError extends LayoutsweepError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, 4, options);
  }
}
