/**
 * @file src/utils/asyncHandler.ts
 * @description Wraps async route handlers so rejected promises reach the global error handler.
 * Generic over the request type so controllers may declare `(req: AuthRequest, res)`.
 */
import { Request, Response, NextFunction, RequestHandler } from "express";

export function asyncHandler<Req = Request>(
  fn: (req: Req, res: Response, next: NextFunction) => unknown | Promise<unknown>
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req as unknown as Req, res, next)).catch(next);
  };
}

export default asyncHandler;
