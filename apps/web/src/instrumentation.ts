import type { Instrumentation } from "next";

/** Any error thrown while rendering a page, a server action or an API route is reported once here. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { report } = await import("./lib/monitor");
  const digest = (err as { digest?: string }).digest;
  report(`${context.routeType} ${context.routePath}`, err, { method: request.method, digest });
};
