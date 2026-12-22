/**
 * @file src/utils/ApiResponse.ts
 * @description Standardized API response wrapper for all endpoints.
 */

import { Response } from "express";

export interface ApiResponseMeta {
  page?: number;
  limit?: number;
  total?: number;
  totalPages?: number;
}

export interface ApiResponsePayload<T = unknown> {
  success: boolean;
  message: string;
  data?: T;
  error?: { code: string; details?: any };
  meta?: ApiResponseMeta;
}

/**
 * Standardized JSON response helper class.
 */
function defaultCode(status: number): string {
  switch (status) {
    case 400: return "BAD_REQUEST";
    case 401: return "UNAUTHORIZED";
    case 403: return "FORBIDDEN";
    case 404: return "NOT_FOUND";
    case 409: return "CONFLICT";
    case 422: return "UNPROCESSABLE";
    case 429: return "RATE_LIMITED";
    default: return status >= 500 ? "INTERNAL_ERROR" : "ERROR";
  }
}

export class ApiResponse {
  static success<T>(
    res: Response,
    data: T,
    message = "Success",
    statusCode = 200,
    meta?: ApiResponseMeta
  ) {
    return res.status(statusCode).json({
      success: true,
      message,
      data,
      meta,
    });
  }

  /**
   * Error envelope: `{ success:false, message, error:{ code, details? } }`.
   * `code` defaults from the HTTP status when not given.
   */
  static error(
    res: Response,
    message = "An error occurred",
    statusCode = 500,
    details?: unknown,
    code?: string
  ) {
    const error: { code: string; details?: unknown } = { code: code ?? defaultCode(statusCode) };
    if (details !== undefined && details !== null) error.details = details;
    return res.status(statusCode).json({ success: false, message, error });
  }

  static paginated<T>(
    res: Response,
    data: T[],
    page: number,
    limit: number,
    total: number,
    message = "Success"
  ) {
    return this.success(res, data, message, 200, {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    });
  }

  static noContent(res: Response) {
    return res.status(204).send();
  }
}

/**
 * Create a success response payload.
 */
export function successResponse<T>(
  data: T,
  message = "Success",
  meta?: ApiResponseMeta
): ApiResponsePayload<T> {
  return { success: true, message, data, meta };
}

/**
 * Create an error response payload.
 */
export function errorResponse(
  message: string,
  code = "INTERNAL_ERROR",
  details?: any
): ApiResponsePayload<never> {
  return { success: false, message, error: { code, details } };
}
