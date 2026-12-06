"use client";

import { ErrorScreen } from "@/components/brand/error-screen";

export default function ConsoleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <ErrorScreen error={error} reset={reset} fullScreen={false} />;
}
