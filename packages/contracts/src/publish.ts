import * as Schema from "effect/Schema";

/** The Publish kit is one small JSON file in the server's home: profile, faces, signs, formats. */
export const PUBLISH_KIT_MAX_BYTES = 1_000_000;

export const PublishKitReadResult = Schema.Struct({
  /** Null when no kit has been saved yet. */
  contents: Schema.NullOr(Schema.String),
  /** Where the kit lives on the server, for display. */
  path: Schema.String,
});
export type PublishKitReadResult = typeof PublishKitReadResult.Type;

export const PublishKitWriteInput = Schema.Struct({
  contents: Schema.String.check(Schema.isMaxLength(PUBLISH_KIT_MAX_BYTES)),
  /** Guarded save: null creates only when missing; a string must match the current file. */
  expectedContents: Schema.NullOr(Schema.String),
  /** Keep the current file beside the kit as linkedin-kit.invalid-<time>.json before replacing it. */
  keepInvalid: Schema.optional(Schema.Boolean),
});
export type PublishKitWriteInput = typeof PublishKitWriteInput.Type;

export const PublishKitWriteResult = Schema.Struct({
  /** The file name the replaced, unreadable kit was kept under. */
  invalidCopy: Schema.optional(Schema.String),
});
export type PublishKitWriteResult = typeof PublishKitWriteResult.Type;

export const PublishKitFailure = Schema.Literals([
  "changed",
  "too_large",
  "invalid_json",
  "operation_failed",
]);
export type PublishKitFailure = typeof PublishKitFailure.Type;

export class PublishKitError extends Schema.TaggedError<PublishKitError>()("PublishKitError", {
  failure: PublishKitFailure,
  message: Schema.String,
}) {}
