/**
 * @file src/middleware/requestValidator.ts
 * @description Back-compat shim. The single validation implementation lives in ./validate.ts.
 */
export {
  validate,
  validateBody as validateBodyZod,
  validateQuery as validateQueryZod,
  validateParams as validateParamsZod,
  validateBody,
  validateQuery,
  validateParams,
  validateRequest,
} from "./validate";
