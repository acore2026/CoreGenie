import { reqBody } from "./index.ts";
import type { Request, Response } from "express";

export interface TypedRequest<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
> {
  raw: Request;
  body: TBody;
  query: TQuery;
  params: TParams;
}

export interface TypedHandlerSchemas<
  TBody = unknown,
  TQuery = unknown,
  TParams = unknown,
> {
  body?: {
    safeParse: (
      input: unknown
    ) =>
      | { success: true; data: TBody }
      | { success: false; error: { issues?: Array<{ message?: string }> } };
  };
  query?: {
    safeParse: (
      input: unknown
    ) =>
      | { success: true; data: TQuery }
      | { success: false; error: { issues?: Array<{ message?: string }> } };
  };
  params?: {
    safeParse: (
      input: unknown
    ) =>
      | { success: true; data: TParams }
      | { success: false; error: { issues?: Array<{ message?: string }> } };
  };
  errorFormat?: "error" | "message";
  invalidResponse?: (message: string) => unknown;
}

function firstIssueMessage(
  error: { issues?: Array<{ message?: string }> } | undefined,
  fallback: string
): string {
  return error?.issues?.[0]?.message || fallback;
}

function typedHandler<TBody = unknown, TQuery = unknown, TParams = unknown>(
  schemas: TypedHandlerSchemas<TBody, TQuery, TParams>,
  handler: (
    ctx: TypedRequest<TBody, TQuery, TParams>,
    response: Response
  ) => Promise<unknown> | unknown
) {
  const errorKey = schemas.errorFormat || "error";

  function invalid(response: Response, message: string) {
    if (schemas.invalidResponse)
      return response.status(400).json(schemas.invalidResponse(message));
    return response
      .status(400)
      .json(
        errorKey === "message"
          ? { message }
          : { success: false, error: message }
      );
  }

  return async (request: Request, response: Response) => {
    let parsedBody: TBody;
    try {
      parsedBody = reqBody(request) as TBody;
    } catch {
      return invalid(response, "Invalid request body.");
    }
    let parsedQuery: TQuery = request.query as TQuery;
    let parsedParams: TParams = (request.params || {}) as TParams;

    if (schemas.body) {
      const result = schemas.body.safeParse(parsedBody);
      if (!result.success) {
        const msg = firstIssueMessage(result.error, "Invalid request body.");
        return invalid(response, msg);
      }
      parsedBody = result.data;
    }

    if (schemas.query) {
      const result = schemas.query.safeParse(parsedQuery);
      if (!result.success) {
        const msg = firstIssueMessage(
          result.error,
          "Invalid query parameters."
        );
        return invalid(response, msg);
      }
      parsedQuery = result.data;
    }

    if (schemas.params) {
      const result = schemas.params.safeParse(parsedParams);
      if (!result.success) {
        const msg = firstIssueMessage(result.error, "Invalid path parameters.");
        return invalid(response, msg);
      }
      parsedParams = result.data;
    }

    return handler(
      {
        raw: request,
        body: parsedBody,
        query: parsedQuery,
        params: parsedParams,
      },
      response
    );
  };
}

export { typedHandler };
