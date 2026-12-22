/**
 * @file src/middleware/validateRequest.ts
 * @description Back-compat shim. The single validation implementation lives in ./validate.ts.
 */
export { validate, validateBody, validateQuery, validateParams, validateRequest, formatZodErrors } from "./validate";
export { default } from "./validate";
